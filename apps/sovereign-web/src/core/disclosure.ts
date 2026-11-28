import { canonicalJson, sha256Hex } from "@altamira/schemas/canonical";
import { redact, type Category } from "./redactor";

/**
 * Exact outbound envelope (disclosure-request.schema.json). The text sent to the cloud model is
 * `canonicalPayload` — nothing else is appended (CORE-08). Images are never included.
 */
export interface DisclosurePacket {
  readonly requestId: string;
  readonly purpose: string;
  readonly task: string;
  readonly excerpts: ReadonlyArray<{ alias: string; text: string }>;
  readonly redactionPlaceholders: readonly string[];
  readonly residualRiskNotes: readonly string[];
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
  readonly canonicalPayload: string;
  readonly payloadHash: string;
}

export function packetFrom(fields: Omit<DisclosurePacket, "canonicalPayload" | "payloadHash">): DisclosurePacket {
  const payload = { task: fields.task, excerpts: fields.excerpts.map((e) => ({ alias: e.alias, text: e.text })) };
  const canonicalPayload = canonicalJson(payload);
  return Object.freeze({ ...fields, canonicalPayload, payloadHash: sha256Hex(canonicalPayload) });
}

export function buildDisclosure(args: {
  requestId: string; purpose: string; task: string; selectedTexts: string[];
  userTerms?: Map<string, Category>; nowMs: number; ttlMs?: number;
}): { packet: DisclosurePacket; localAliases: Map<string, string> } {
  const { selectedTexts } = args;
  if (selectedTexts.length < 1 || selectedTexts.length > 20) throw new Error("1..20 excerpts");
  const results = redact(selectedTexts, args.userTerms);
  const localAliases = new Map<string, string>();
  results.forEach((r) => r.aliases.forEach((v, k) => localAliases.set(k, v)));
  const notes = ["Placeholders replace detected identifiers; this is pseudonymisation, not anonymisation."];
  if (results.some((r) => /\d/.test(r.text))) notes.push("Dates, amounts or other numbers remain and may still identify the situation.");
  const packet = packetFrom({
    requestId: args.requestId, purpose: args.purpose, task: args.task,
    excerpts: results.map((r, i) => ({ alias: `S${String(i + 1).padStart(2, "0")}`, text: r.text })),
    redactionPlaceholders: [...localAliases.keys()], residualRiskNotes: notes,
    createdAtMs: args.nowMs, expiresAtMs: args.nowMs + (args.ttlMs ?? 5 * 60_000),
  });
  return { packet, localAliases };
}
