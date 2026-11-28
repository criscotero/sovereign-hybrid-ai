/**
 * GHOST follow-up (follow-up draft): a client follow-up draft built only from selected
 * commitments. The local template quotes each commitment verbatim and writes `[missing: …]`
 * instead of inventing anything. The cloud variant goes through the normal disclosure path and its
 * output is checked locally (aliases, quotes, dates). Pure; nothing here sends anything.
 */
import { buildDisclosure, type DisclosurePacket } from "./disclosure";
import { checkGrounding, CLOUD_SYSTEM_RULES, type CheckedClaim, type ModelClaim } from "./grounding";
import type { Category } from "./redactor";
import { findDate, parseDate, type Citation, type Commitment, type Contradiction } from "./relationships";
import { DATE_PATTERNS } from "./rules";

export type Tone = "formal" | "friendly";
const DAY = 86_400_000;

/** A `[missing: …]` marker; the editor counts the ones still in the text. */
export const missing = (what: string) => `[missing: ${what}]`;
export const MISSING_RE = /\[missing:\s*([^\]]+)\]/gi;
export const missingMarkers = (text: string) => [...text.matchAll(MISSING_RE)].map((m) => m[1]!.trim());

/** One paragraph (bullet) of the draft and the evidence it rests on. */
export interface DraftPoint { n: number; text: string; citations: Citation[]; commitmentIds: string[] }
export interface LocalDraft { text: string; points: DraftPoint[] }

const fmt = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const q = (s: string) => `“${s.replace(/[.;,\s]+$/, "")}”`;

/** Selectable = still actionable; superseded and done items are never put in front of the client. */
export const selectable = (c: Commitment) => c.status !== "SUPERSEDED" && c.status !== "DONE";
export const preselected = (c: Commitment) => c.status === "OVERDUE" || c.status === "DUE_SOON" || c.status === "DISPUTED";

/**
 * Groups the selection into points: an unresolved contradiction whose two sides are both selected
 * becomes one "please confirm" point; everything else is one point per commitment, ordered by
 * urgency (overdue, disputed, due soon, open), then due date.
 */
function group(items: Commitment[], contradictions: Contradiction[]): Commitment[][] {
  const chosen = new Set(items.map((c) => c.id));
  const used = new Set<string>(); const groups: Commitment[][] = [];
  for (const x of contradictions) {
    if (x.resolution || !chosen.has(x.a.id) || !chosen.has(x.b.id)) continue;
    const pair = items.filter((c) => c.id === x.a.id || c.id === x.b.id);
    pair.forEach((c) => used.add(c.id)); groups.push(pair);
  }
  for (const c of items) if (!used.has(c.id)) groups.push([c]);
  const rank = { OVERDUE: 0, DISPUTED: 1, DUE_SOON: 2, OPEN: 3, DONE: 4, SUPERSEDED: 5 } as const;
  const key = (g: Commitment[]) => Math.min(...g.map((c) => rank[c.status]));
  const due = (g: Commitment[]) => Math.min(...g.map((c) => c.dueMs ?? Infinity));
  return groups.sort((a, b) => key(a) - key(b) || due(a) - due(b));
}

function pointText(g: Commitment[], todayMs: number): string {
  if (g.length === 2) {
    const [a, b] = g as [Commitment, Commitment];
    return `Dates don’t match: ${q(a.quote)} (${a.sourceName.replace(/^synthetic-/, "")}) and ${q(b.quote)} (${b.sourceName.replace(/^synthetic-/, "")}). Could you confirm which date applies? ${missing("confirmed date")}`;
  }
  const c = g[0]!;
  if (c.dueMs === null) return `${q(c.quote)}. ${missing("delivery date")}`;
  const days = Math.round((c.dueMs - todayMs) / DAY);
  if (c.status === "OVERDUE") return `${q(c.quote)}: this was due ${fmt(c.dueMs)}. ${missing("current status or new date")}`;
  if (c.status === "DISPUTED") return `${q(c.quote)}: another source gives a different date. ${missing("confirmed date")}`;
  if (days === 0) return `${q(c.quote)}: due today.`;
  return `${q(c.quote)}: due ${fmt(c.dueMs)}, in ${days} day${days === 1 ? "" : "s"}.`;
}

/** The local, rule-based draft (engine RULE_BASED). Every factual phrase is an exact quote. */
export function localFollowUp(args: { clientName: string; items: Commitment[]; contradictions: Contradiction[]; tone: Tone; todayMs: number }): LocalDraft {
  const { items, tone } = args;
  const points: DraftPoint[] = group(items, args.contradictions).map((g, i) => ({
    n: i + 1, text: pointText(g, args.todayMs), citations: g.map((c) => c.citation), commitmentIds: g.map((c) => c.id),
  }));
  const formal = tone === "formal";
  const text = [
    `Subject: ${formal ? "Follow-up on our commitments" : "Quick follow-up"} · ${args.clientName}`, "",
    `${formal ? "Hello" : "Hi"} ${missing("recipient name")},`, "",
    formal ? "I am writing to follow up on what we agreed. According to our records:" : "A quick check-in on where things stand:", "",
    ...(points.length ? points.map((p) => `• ${p.text}`) : [`• ${missing("the commitments to follow up on")}`]), "",
    formal ? "Please let me know if any of the above has changed." : "Let me know if anything has moved.", "",
    formal ? "Best regards," : "Thanks,", missing("your name"),
  ].join("\n");
  return { text, points };
}

// ---------- Cloud variant (ONLY_IN_CLOUD, after a previewed single-use approval) ----------

export interface FollowUpRequest {
  packet: DisclosurePacket;
  /** Placeholder → original value. Stays on this device; used only to restore names in the reply. */
  localAliases: Map<string, string>;
  /** Excerpt alias (S01…) → the commitments whose line it is. */
  aliasItems: Map<string, Commitment[]>;
}

export function followUpDisclosure(args: {
  items: Commitment[]; contradictions: Contradiction[]; tone: Tone; todayMs: number; names: string[]; nowMs: number; requestId?: string;
}): FollowUpRequest {
  // One excerpt per distinct line, in urgency order; several commitments may share a line.
  const lines: { text: string; items: Commitment[] }[] = [];
  for (const g of group(args.items, args.contradictions)) for (const c of g) {
    const l = lines.find((x) => x.text === c.context);
    if (l) l.items.push(c); else lines.push({ text: c.context, items: [c] });
  }
  if (lines.length > 20) throw new Error("Select at most 20 commitments");
  const status = lines.map((l, i) => `S${String(i + 1).padStart(2, "0")}: ${[...new Set(l.items.map((c) => c.status.toLowerCase().replace("_", " ")))].join(", ")}`);
  const task = `${CLOUD_SYSTEM_RULES}

TASK: Write a short ${args.tone} follow-up email to the client about the commitments in the excerpts.
- Use only what the excerpts say. Never invent dates, amounts, names, people or statuses.
- Where something needed is absent (recipient name, sender name, a new date, a current status), write a marker like [missing: recipient name].
- If two excerpts give different dates for the same deliverable, do not choose: ask the client to confirm.
- Status computed on the user's device (today is ${fmt(args.todayMs)}): ${status.join("; ")}.
- Put the whole email in "answer". In "claims", list each factual statement with the excerpt aliases it relies on and a short verbatim quote.`;
  const userTerms = new Map<string, Category>(args.names.map((n) => n.trim()).filter(Boolean).map((n) => [n, "PERSON_NAME"]));
  const { packet, localAliases } = buildDisclosure({
    requestId: args.requestId ?? crypto.randomUUID(), purpose: `Write a client follow-up from ${lines.length} selected line(s)`,
    task, selectedTexts: lines.map((l) => l.text), userTerms, nowMs: args.nowMs,
  });
  const aliasItems = new Map(packet.excerpts.map((e, i) => [e.alias, lines[i]!.items]));
  return { packet, localAliases, aliasItems };
}

// Every DATE rule (English and Spanish), so a cloud draft cannot slip in an unsupported date in either language.
const DATE_SCAN = new RegExp(DATE_PATTERNS.map((r) => `(?:${r.source})`).join("|"), "giu");

/** Dates in the model's draft that appear in none of the disclosed excerpts (or as today). */
export function unsupportedDates(draft: string, excerpts: string[], todayMs: number, nowMs: number): string[] {
  const known = new Set<number>([todayMs]);
  for (const e of excerpts) for (const m of e.matchAll(DATE_SCAN)) { const ms = parseDate(m[0], nowMs); if (ms !== null) known.add(ms); }
  const out: string[] = [];
  for (const m of draft.matchAll(DATE_SCAN)) {
    const ms = findDate(m[0], nowMs)?.ms ?? null;
    if (ms !== null && !known.has(ms) && !out.includes(m[0])) out.push(m[0]);
  }
  return out;
}

export interface CloudDraft { text: string; claims: CheckedClaim[]; unsupportedDates: string[]; insufficientEvidence: boolean; restored: string[] }

/** Parses and checks the cloud reply locally; restores [PERSON_1]-style placeholders on device. */
export function readCloudDraft(raw: string, req: FollowUpRequest, todayMs: number, nowMs: number): CloudDraft | null {
  let parsed: { answer?: unknown; claims?: unknown; insufficientEvidence?: unknown };
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (typeof parsed.answer !== "string" || !parsed.answer.trim()) return null;
  const disclosed = new Map(req.packet.excerpts.map((e) => [e.alias, e.text]));
  const claims = checkGrounding(Array.isArray(parsed.claims) ? (parsed.claims as ModelClaim[]).filter((c) => c && typeof c.text === "string").map((c) => ({ ...c, aliases: Array.isArray(c.aliases) ? c.aliases : [] })) : [], disclosed);
  const bad = unsupportedDates(parsed.answer, [...disclosed.values()], todayMs, nowMs);
  let text = parsed.answer; const restored: string[] = [];
  for (const [alias, value] of req.localAliases) if (text.includes(alias)) { text = text.split(alias).join(value); restored.push(alias); }
  return { text, claims, unsupportedDates: bad, insufficientEvidence: parsed.insufficientEvidence === true, restored };
}
