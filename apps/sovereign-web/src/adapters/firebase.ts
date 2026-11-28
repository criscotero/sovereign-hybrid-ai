/**
 * The ONLY module that talks to Firebase AI Logic. Modes come from core/policy, so PREFER_* can
 * never be constructed. Every result is labelled with the SDK-reported inferenceSource.
 */
import { initializeApp, type FirebaseApp } from "firebase/app";
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, InferenceSource, type GenerativeModel } from "firebase/ai";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { requiredMode, type AiTask, type InferenceModeName } from "../core/policy";
import type { CloudModelClient } from "../core/gateway";
import type { EngineSource } from "../core/types";
import { CLOUD_ANSWER_SCHEMA, LOCAL_EXTRACTION_RULES } from "../core/grounding";
import { LOCAL_FACTS_SCHEMA, type ModelFact } from "../core/extraction";
import type { OcrBlock } from "../core/types";

const env = import.meta.env;
let app: FirebaseApp | null = null;

export function firebaseConfigured(): boolean {
  return Boolean(env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_PROJECT_ID && env.VITE_FIREBASE_APP_ID);
}

/**
 * How this page attests itself to App Check:
 * - "debug": localhost only, VITE_APPCHECK_DEBUG=true; the SDK prints a debug token to register.
 * - "recaptcha": a reCAPTCHA Enterprise site key is configured (hosted demo, judges).
 * - "none": hosted without a site key; cloud calls will be refused while App Check is enforced.
 * A debug token is never enabled off localhost, so a hosted build cannot leak or rely on one.
 */
export type AppCheckMode = "debug" | "recaptcha" | "none";
export function appCheckMode(hostname: string = location.hostname, e: Record<string, string | undefined> = env): AppCheckMode {
  const local = hostname === "localhost" || hostname === "127.0.0.1";
  if (local && e.VITE_APPCHECK_DEBUG === "true") return "debug";
  if (e.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY) return "recaptcha";
  return "none";
}

function getApp(): FirebaseApp {
  if (app) return app;
  if (!firebaseConfigured()) throw new Error("FIREBASE_NOT_CONFIGURED");
  app = initializeApp({
    apiKey: env.VITE_FIREBASE_API_KEY, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID, appId: env.VITE_FIREBASE_APP_ID,
  });
  const mode = appCheckMode();
  if (mode === "debug") {
    // Prints a debug token in the console; register it in Firebase console → App Check. Never commit it.
    (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN: boolean }).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  }
  if (mode !== "none") {
    initializeAppCheck(app, {
      // In debug mode the provider is replaced by the debug provider, so the key may be empty.
      provider: new ReCaptchaEnterpriseProvider(env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY || "debug-only-placeholder"),
      isTokenAutoRefreshEnabled: true,
    });
  }
  return app;
}

const SDK_MODE: Record<InferenceModeName, (typeof InferenceMode)[keyof typeof InferenceMode]> = {
  only_on_device: InferenceMode.ONLY_ON_DEVICE,
  only_in_cloud: InferenceMode.ONLY_IN_CLOUD,
  prefer_on_device: InferenceMode.PREFER_ON_DEVICE,
  prefer_in_cloud: InferenceMode.PREFER_IN_CLOUD,
};

function model(task: AiTask, responseConstraint?: object): GenerativeModel {
  const mode = requiredMode(task);
  if (mode.startsWith("prefer")) throw new Error("PREFER_* modes are forbidden by design");
  const cloudModel = env.VITE_CLOUD_MODEL || "gemini-3.5-flash-lite";
  return getGenerativeModel(getAI(getApp(), { backend: new GoogleAIBackend() }), {
    mode: SDK_MODE[mode],
    onDeviceParams: {
      createOptions: { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] },
      promptOptions: responseConstraint ? { responseConstraint } : undefined,
    },
    inCloudParams: {
      model: cloudModel,
      generationConfig: responseConstraint ? { responseMimeType: "application/json", responseSchema: responseConstraint as never } : undefined,
    },
  });
}

/** Chrome's Prompt API is foreground-only and can stall when the tab is hidden: never wait forever. */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(Object.assign(new Error(`timed out after ${ms} ms`), { name: "Timeout" })), ms))]);
}

export function sourceOf(s: string | undefined): EngineSource {
  return s === InferenceSource.ON_DEVICE ? "ON_DEVICE" : s === InferenceSource.IN_CLOUD ? "IN_CLOUD" : "UNAVAILABLE";
}

// ---------- Chrome built-in model status (Prompt API) ----------
export type LocalModelState = "unsupported-browser" | "unavailable" | "downloadable" | "downloading" | "available" | "error";
declare const LanguageModel: { availability(o?: object): Promise<string> } | undefined;

export async function localModelState(): Promise<LocalModelState> {
  if (typeof LanguageModel === "undefined") return "unsupported-browser";
  try {
    const a = await LanguageModel.availability({ expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] });
    return (["unavailable", "downloadable", "downloading", "available"] as const).includes(a as never) ? (a as LocalModelState) : "error";
  } catch { return "error"; }
}

/** Must be called from a user gesture (Chrome requirement). */
export async function initializeLocalModel(onProgress: (p: number) => void): Promise<void> {
  await model("LOCAL_FACT_EXTRACTION").initializeDeviceModel(onProgress);
}

// ---------- Local extraction (ONLY_ON_DEVICE) ----------
export type LocalExtraction =
  | { kind: "extracted"; facts: ModelFact[]; latencyMs: number; documentType?: string; typeEvidence?: Array<{ quote: string; blockId: string }>; linesSent: number }
  | { kind: "unavailable"; reasonCode: string };

/** Chrome's on-device input quota is ~9k tokens: long documents are cut to their first lines (rules still cover all). */
const MAX_MODEL_CHARS = 12_000;

export async function extractOnDevice(blocks: OcrBlock[]): Promise<LocalExtraction> {
  if ((await localModelState()) !== "available") return { kind: "unavailable", reasonCode: "LOCAL_MODEL_NOT_AVAILABLE" };
  if (!firebaseConfigured()) return { kind: "unavailable", reasonCode: "FIREBASE_NOT_CONFIGURED" };
  // Short line tags (L1, L2…) instead of 36-char UUIDs: the model echoes the tag in every fact, and
  // on-device generation time is dominated by output tokens. Tags are mapped back before validation.
  const lines: string[] = []; const tagToId = new Map<string, string>(); let chars = 0;
  for (const b of blocks) {
    const tag = `L${lines.length + 1}`; const l = `[${tag}] ${b.text}`;
    if (chars + l.length > MAX_MODEL_CHARS) break;
    lines.push(l); tagToId.set(tag, b.id); chars += l.length + 1;
  }
  // Unknown tags stay unknown, so validation rejects them (UNKNOWN_BLOCK) instead of guessing.
  const toId = (raw: unknown) => { const t = String(raw ?? "").replace(/[\[\]\s]/g, "").toUpperCase(); return tagToId.get(t) ?? `unknown:${t}`; };
  const prompt = `${LOCAL_EXTRACTION_RULES}\nTEXT:\n${lines.join("\n")}`;
  const t0 = performance.now();
  try {
    const res = await withTimeout(model("LOCAL_FACT_EXTRACTION", LOCAL_FACTS_SCHEMA).generateContent(prompt), 120_000);
    if (sourceOf(res.response.inferenceSource) !== "ON_DEVICE") return { kind: "unavailable", reasonCode: "NON_LOCAL_INFERENCE_REJECTED" };
    const parsed = JSON.parse(res.response.text()) as { facts?: ModelFact[]; documentType?: string; typeEvidence?: Array<{ quote: string; blockId: string }> };
    return {
      kind: "extracted", latencyMs: Math.round(performance.now() - t0),
      facts: Array.isArray(parsed.facts) ? parsed.facts.map((f) => ({ ...f, blockId: toId(f.blockId) })) : [],
      documentType: typeof parsed.documentType === "string" ? parsed.documentType : undefined,
      typeEvidence: Array.isArray(parsed.typeEvidence) ? parsed.typeEvidence.map((e) => ({ ...e, blockId: toId(e.blockId) })) : undefined,
      linesSent: lines.length,
    };
  } catch (e) {
    return { kind: "unavailable", reasonCode: `LOCAL_MODEL_ERROR_${(e as Error).name?.toUpperCase?.() ?? "UNKNOWN"}` };
  }
}

/** Fixed synthetic probe (no vault data) — evidence for SPIKE-G01-web. */
export async function probeOnDevice(): Promise<string> {
  const state = await localModelState();
  const head = `PROBE browser=${navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] ?? "unknown"} state=${state}`;
  if (state !== "available") return `${head} result=NOT_RUN`;
  if (!firebaseConfigured()) return `${head} result=NOT_RUN reason=FIREBASE_NOT_CONFIGURED`;
  const t0 = performance.now();
  try {
    const r = await withTimeout(model("LOCAL_FACT_EXTRACTION").generateContent("Synthetic probe. Reply with exactly the word OK."), 90_000);
    return `${head} mode=ONLY_ON_DEVICE inferenceSource=${sourceOf(r.response.inferenceSource)} latencyMs=${Math.round(performance.now() - t0)} reply=${r.response.text().trim().slice(0, 20)}`;
  } catch (e) {
    return `${head} mode=ONLY_ON_DEVICE error=${(e as Error).name}: ${(e as Error).message.slice(0, 160)}`;
  }
}

/** Production CloudModelClient — sends exactly the approved canonical payload. */
export const firebaseCloudClient: CloudModelClient = {
  async generate(canonicalBody: string) {
    const r = await withTimeout(model("APPROVED_CLOUD_SYNTHESIS", CLOUD_ANSWER_SCHEMA).generateContent(canonicalBody), 60_000);
    return { text: r.response.text(), reportedSource: sourceOf(r.response.inferenceSource) };
  },
};
