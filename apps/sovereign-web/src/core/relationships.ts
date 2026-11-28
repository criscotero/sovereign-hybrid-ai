/**
 * Relationship view model (UI-only, not a shared contract): groups vault sources by client and
 * turns extracted COMMITMENT facts into commitments with due dates, status and contradictions.
 * Everything here is derived from exact source spans; nothing is invented. Pure and offline.
 */
import type { Fact, SourceRecord } from "../adapters/vault";
import { ruleBasedExtract } from "./extraction";
import { DATE_PATTERNS } from "./rules";
import type { EngineSource } from "./types";

export interface Citation { sourceId: string; sourceName: string; blockId: string; quote: string; page?: number }

export type ClientDetection = "RULE_BASED" | "MODEL" | "USER";
/** `via`: how strong the evidence is. A "Client:" line beats a mail domain read by OCR. */
export interface ClientGuess { key: string; name: string; detectedBy: ClientDetection; evidence: Citation | null; via: "LABEL" | "DOMAIN" | "USER" }

export type CommitmentStatus = "OPEN" | "DUE_SOON" | "OVERDUE" | "DONE" | "DISPUTED" | "SUPERSEDED";

export interface Commitment {
  id: string; sourceId: string; sourceName: string; blockId: string;
  /** The exact commitment span and its whole line, for context. */
  quote: string; context: string;
  dueMs: number | null; dueQuote: string | null;
  engine: EngineSource; status: CommitmentStatus; citation: Citation;
  contradictionId?: string;
}

export interface Contradiction {
  id: string; a: Commitment; b: Commitment; sharedTerms: string[];
  resolution: Resolution | null;
}

export interface Resolution { keep: string; note: string; atMs: number }

/** User decisions, stored encrypted in the vault meta store. */
export interface RelationshipMeta {
  /** sourceId → client key chosen by the user; null = explicitly unassigned. */
  sourceClient: Record<string, string | null>;
  /** client key → display name chosen by the user. */
  clientNames: Record<string, string>;
  /** commitment id → time marked done. */
  done: Record<string, number>;
  /** contradiction id → which commitment the user kept. */
  resolutions: Record<string, Resolution>;
}
export const EMPTY_META: RelationshipMeta = { sourceClient: {}, clientNames: {}, done: {}, resolutions: {} };

export interface ClientView {
  key: string; name: string; detectedBy: ClientDetection; evidence: Citation | null;
  sources: SourceRecord[]; commitments: Commitment[]; contradictions: Contradiction[];
  counts: Record<CommitmentStatus, number>;
  nextDue: Commitment | null; lastActivityMs: number; synthetic: boolean;
}

export const DUE_SOON_DAYS = 7;
const DAY = 86_400_000;

export const clientKey = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

const PUBLIC_MAIL = new Set(["gmail", "outlook", "hotmail", "yahoo", "icloud", "proton", "protonmail", "live", "aol"]);
const LABEL_LINE = /^\s*(?:client|customer|account|cliente|empresa)\s*[:\-–]\s*(.{2,60}?)\s*$/i;
const EMAIL_DOMAIN = /\bfrom\s*:.*?@([a-z0-9-]+)\.[a-z.]+/i;

/**
 * Rule-based client detection from a source's own lines: an explicit "Client: X" line wins,
 * then the sender's mail domain ("From: … @lumen-analytics.example" → "Lumen Analytics").
 */
export function detectClient(r: SourceRecord): ClientGuess | null {
  const cite = (blockId: string, quote: string): Citation => ({ sourceId: r.id, sourceName: r.name, blockId, quote, page: r.blocks.find((b) => b.id === blockId)?.page });
  for (const b of r.blocks) {
    const m = LABEL_LINE.exec(b.text);
    if (m?.[1]) { const name = m[1].replace(/[.;,]+$/, "").trim(); if (clientKey(name)) return { key: clientKey(name), name, detectedBy: "RULE_BASED", evidence: cite(b.id, b.text.trim()), via: "LABEL" }; }
  }
  for (const b of r.blocks) {
    const m = EMAIL_DOMAIN.exec(b.text);
    if (m?.[1] && !PUBLIC_MAIL.has(m[1].toLowerCase())) {
      const name = m[1].split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
      return { key: clientKey(name), name, detectedBy: "RULE_BASED", evidence: cite(b.id, b.text.trim()), via: "DOMAIN" };
    }
  }
  return null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// Spanish month prefixes → 0-based month ("set" = setiembre).
const ES_MONTHS: Record<string, number> = { ene: 0, feb: 1, mar: 2, abr: 3, may: 4, jun: 5, jul: 6, ago: 7, sep: 8, set: 8, oct: 9, nov: 10, dic: 11 };
const ES_DATE = /(?<![\p{L}\p{N}])(\d{1,2})(?: de |[ -])(ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic)\p{L}*\.?(?:(?: del? |[ -])((?:19|20)\d{2}))?(?![\p{L}\p{N}])/iu;

/** Parses the date formats the rule extractor recognises. Returns local-midnight ms or null. */
export function parseDate(text: string, nowMs: number): number | null {
  let m = /\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  if (m) return new Date(+m[1]!, +m[2]! - 1, +m[3]!).getTime();
  m = /\b(\d{1,2})\/(\d{1,2})\/((?:19|20)\d{2})\b/.exec(text);
  if (m) return new Date(+m[3]!, +m[2]! - 1, +m[1]!).getTime();
  m = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? (\d{1,2})(?:, ?(\d{4}))?\b/i.exec(text);
  if (m) {
    const month = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase());
    const year = m[3] ? +m[3] : new Date(nowMs).getFullYear();
    return new Date(year, month, +m[2]!).getTime();
  }
  m = ES_DATE.exec(text);
  if (m) {
    const day = +m[1]!; const month = ES_MONTHS[m[2]!.toLowerCase()]!;
    if (day < 1 || day > 31) return null;
    const year = m[3] ? +m[3] : new Date(nowMs).getFullYear();
    return new Date(year, month, day).getTime();
  }
  return null;
}

const STOP = new Set(["the", "a", "an", "and", "or", "of", "to", "by", "for", "on", "in", "at", "with", "we", "will", "be", "is", "are", "our", "your",
  "you", "this", "that", "it", "as", "from", "all", "can", "shall", "would", "should", "been", "being", "per", "via", "deliverable", "agreed"]);
const stem = (w: string) => w.replace(/(?:able|ing|ed|es|s)$/, "");

/** Topic terms of a commitment line with dates removed (used to pair conflicting commitments). */
export function topicTerms(line: string): string[] {
  const noDates = line
    .replace(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? \d{1,2}(?:, ?\d{4})?\b/gi, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\/\d{4}\b/g, " ")
    .replace(new RegExp(ES_DATE.source, "giu"), " ");
  const words = noDates.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return [...new Set(words.filter((w) => !STOP.has(w) && (w.length > 2 || /\d/.test(w))).map(stem))];
}

const DATE_RES = DATE_PATTERNS;
/** First recognisable date in a text, as its exact quote plus parsed time. */
export function findDate(text: string, nowMs: number): { quote: string; ms: number } | null {
  let best: { index: number; quote: string } | null = null;
  for (const re of DATE_RES) { const m = re.exec(text); if (m && (!best || m.index < best.index)) best = { index: m.index, quote: m[0] }; }
  const ms = best ? parseDate(best.quote, nowMs) : null;
  return best && ms !== null ? { quote: best.quote, ms } : null;
}

/**
 * Commitments of one source: extracted COMMITMENT facts, plus rule-based commitment spans the
 * stored facts don't cover (an on-device refinement may have dropped them). A span the user
 * rejected is never resurrected. Due date = first date in the commitment, else on its line.
 */
function commitmentsOf(r: SourceRecord, nowMs: number): Commitment[] {
  const overlaps = (f: { blockId: string; start: number; end: number }, g: Fact) => f.blockId === g.blockId && f.start < g.end && g.start < f.end;
  const fromFacts = r.facts.filter((f) => f.kind === "COMMITMENT" && f.status !== "REJECTED")
    .map((f) => ({ id: f.id, blockId: f.blockId, start: f.start, end: f.end, quote: f.quote, engine: f.engine }));
  const fromRules = ruleBasedExtract(r.blocks).filter((c) => c.kind === "COMMITMENT" && !r.facts.some((f) => overlaps(c, f) && (f.kind === "COMMITMENT" || f.status === "REJECTED")))
    .map((c) => ({ id: `${r.id}:${c.blockId}:${c.start}`, blockId: c.blockId, start: c.start, end: c.end, quote: c.quote, engine: "RULE_BASED" as EngineSource }));
  return [...fromFacts, ...fromRules].map((f) => {
    const block = r.blocks.find((b) => b.id === f.blockId);
    const context = block?.text.trim() ?? f.quote;
    const due = findDate(f.quote, nowMs) ?? findDate(context, nowMs);
    return {
      id: f.id, sourceId: r.id, sourceName: r.name, blockId: f.blockId, quote: f.quote, context,
      dueMs: due?.ms ?? null, dueQuote: due?.quote ?? null, engine: f.engine, status: "OPEN" as CommitmentStatus,
      citation: { sourceId: r.id, sourceName: r.name, blockId: f.blockId, quote: f.quote, page: block?.page },
    };
  });
}

/** Two dated commitments from different sources about the same thing, with different dates. */
export function findContradictions(items: Commitment[], resolutions: Record<string, Resolution>): Contradiction[] {
  const out: Contradiction[] = [];
  const dated = items.filter((c) => c.dueMs !== null);
  for (let i = 0; i < dated.length; i++) for (let j = i + 1; j < dated.length; j++) {
    const a = dated[i]!, b = dated[j]!;
    if (a.sourceId === b.sourceId || a.dueMs === b.dueMs) continue;
    const ta = topicTerms(a.context), tb = new Set(topicTerms(b.context));
    const shared = ta.filter((t) => tb.has(t));
    const union = new Set([...ta, ...tb]).size;
    if (shared.length >= 2 && shared.length / union >= 0.5) {
      const id = [a.id, b.id].sort().join("~");
      out.push({ id, a, b, sharedTerms: shared, resolution: resolutions[id] ?? null });
    }
  }
  return out;
}

function statusOf(c: Commitment, meta: RelationshipMeta, todayMs: number): CommitmentStatus {
  if (meta.done[c.id]) return "DONE";
  if (c.dueMs === null) return "OPEN";
  if (c.dueMs < todayMs) return "OVERDUE";
  if (c.dueMs - todayMs <= DUE_SOON_DAYS * DAY) return "DUE_SOON";
  return "OPEN";
}

/** Keys within edit distance 2 (both ≥ 6 chars), or one containing the other. */
export function closeKeys(a: string, b: string): boolean {
  if (a.length < 6 || b.length < 6) return a === b;
  if (a.includes(b) || b.includes(a)) return true;
  if (Math.abs(a.length - b.length) > 2) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]! <= 2;
}

export const startOfDay = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

export function buildClients(records: SourceRecord[], meta: RelationshipMeta, nowMs = Date.now()): { clients: ClientView[]; unassigned: SourceRecord[] } {
  const today = startOfDay(nowMs);
  const groups = new Map<string, { guess: ClientGuess; sources: SourceRecord[] }>();
  const unassigned: SourceRecord[] = [];
  for (const r of records) {
    const chosen = meta.sourceClient[r.id];
    let guess: ClientGuess | null;
    if (chosen === null) guess = null;
    else if (chosen !== undefined) guess = { key: chosen, name: meta.clientNames[chosen] ?? chosen, detectedBy: "USER", evidence: null, via: "USER" };
    else guess = detectClient(r);
    if (!guess) { unassigned.push(r); continue; }
    const g = groups.get(guess.key);
    if (g) { g.sources.push(r); if (g.guess.detectedBy === "USER" && guess.detectedBy !== "USER") g.guess = { ...guess, name: g.guess.name }; }
    else groups.set(guess.key, { guess, sources: [r] });
  }
  // A mail domain read by OCR can be off by a character or two ("ilumen-analytics"): fold it into
  // a client named by an explicit "Client:" line when the keys are that close. Users can still move it.
  for (const [key, g] of [...groups]) {
    if (g.guess.via !== "DOMAIN") continue;
    const target = [...groups.entries()].find(([k, o]) => k !== key && o.guess.via !== "DOMAIN" && closeKeys(k, key));
    if (target) { target[1].sources.push(...g.sources); groups.delete(key); }
  }
  const clients = [...groups.entries()].map(([key, { guess, sources }]): ClientView => {
    const items = sources.flatMap((s) => commitmentsOf(s, nowMs));
    const contradictions = findContradictions(items, meta.resolutions);
    for (const c of items) c.status = statusOf(c, meta, today);
    for (const x of contradictions) {
      if (x.resolution) {
        const lost = x.resolution.keep === x.a.id ? x.b : x.a;
        if (lost.status !== "DONE") lost.status = "SUPERSEDED";
      } else {
        for (const c of [x.a, x.b]) if (c.status !== "DONE") { c.status = "DISPUTED"; c.contradictionId = x.id; }
      }
    }
    const counts = { OPEN: 0, DUE_SOON: 0, OVERDUE: 0, DONE: 0, DISPUTED: 0, SUPERSEDED: 0 } as Record<CommitmentStatus, number>;
    for (const c of items) counts[c.status]++;
    const pending = items.filter((c) => c.dueMs !== null && !["DONE", "SUPERSEDED"].includes(c.status)).sort((a, b) => a.dueMs! - b.dueMs!);
    const order: CommitmentStatus[] = ["OVERDUE", "DISPUTED", "DUE_SOON", "OPEN", "DONE", "SUPERSEDED"];
    items.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || (a.dueMs ?? Infinity) - (b.dueMs ?? Infinity));
    return {
      key, name: meta.clientNames[key] ?? guess.name, detectedBy: guess.detectedBy, evidence: guess.evidence,
      sources, commitments: items, contradictions, counts, nextDue: pending.find((c) => c.dueMs! >= today) ?? null,
      lastActivityMs: Math.max(...sources.map((s) => s.importedAtMs)), synthetic: sources.some((s) => s.name.startsWith("synthetic-")),
    };
  });
  clients.sort((a, b) => (b.counts.OVERDUE + b.counts.DISPUTED) - (a.counts.OVERDUE + a.counts.DISPUTED) || b.lastActivityMs - a.lastActivityMs);
  return { clients, unassigned };
}
