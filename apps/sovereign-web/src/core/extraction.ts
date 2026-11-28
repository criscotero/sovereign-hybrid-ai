import { RULES } from "./rules";
import type { OcrBlock } from "./types";

export type { RuleKind } from "./rules";
/** `ruleId` is set only for rule-based spans: the id of the rule in rules.ts that matched. */
export interface FactCandidate { kind: string; blockId: string; start: number; end: number; quote: string; ruleId?: string }

/**
 * Deterministic, fully local fallback extractor (FR-012). Every candidate is an EXACT span
 * of its block, tagged with the id of the rule that matched. Output is labelled RULE_BASED,
 * never presented as AI output.
 *
 * Overlapping spans of the same kind (e.g. "$1.500.000" and "$1.500.000 pesos") collapse to
 * one: the longest wins, then the earlier rule in RULES. Different kinds may overlap
 * (a DATE inside a COMMITMENT is expected).
 */
export function ruleBasedExtract(blocks: OcrBlock[]): FactCandidate[] {
  return blocks.flatMap((b) => {
    const found: Array<FactCandidate & { order: number }> = [];
    RULES.forEach((rule, order) => {
      for (const m of b.text.matchAll(rule.pattern)) {
        if (!m[0]) continue;
        found.push({ kind: rule.kind, blockId: b.id, start: m.index!, end: m.index! + m[0].length, quote: m[0], ruleId: rule.id, order });
      }
    });
    found.sort((x, y) => (y.end - y.start) - (x.end - x.start) || x.order - y.order || x.start - y.start);
    const kept: typeof found = [];
    for (const f of found) if (!kept.some((k) => k.kind === f.kind && k.start < f.end && f.start < k.end)) kept.push(f);
    return kept.sort((x, y) => x.start - y.start || x.order - y.order).map(({ order: _o, ...f }) => f);
  });
}

export interface ModelFact { kind: string; quote: string; blockId: string }
export interface ValidationOutcome { accepted: FactCandidate[]; rejected: Array<{ fact: ModelFact; reason: string }> }

const ALLOWED_KINDS = new Set(["entity", "date", "amount", "commitment", "condition"]);

/** On-device model output is accepted only if every quote is an exact substring of the cited block. */
export function validateModelFacts(facts: ModelFact[], blocks: OcrBlock[]): ValidationOutcome {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const accepted: FactCandidate[] = []; const rejected: ValidationOutcome["rejected"] = [];
  for (const f of facts) {
    const block = byId.get(f.blockId);
    if (!ALLOWED_KINDS.has(f.kind)) rejected.push({ fact: f, reason: "KIND_NOT_ALLOWED" });
    else if (!block) rejected.push({ fact: f, reason: "UNKNOWN_BLOCK" });
    else if (!f.quote.trim()) rejected.push({ fact: f, reason: "EMPTY_QUOTE" });
    else {
      const idx = block.text.indexOf(f.quote);
      if (idx < 0) rejected.push({ fact: f, reason: "QUOTE_NOT_IN_SOURCE" });
      else accepted.push({ kind: f.kind.toUpperCase(), blockId: f.blockId, start: idx, end: idx + f.quote.length, quote: f.quote });
    }
  }
  return { accepted, rejected };
}

/** JSON schema passed to Chrome's Prompt API via responseConstraint. */
export const LOCAL_FACTS_SCHEMA = {
  type: "object",
  properties: {
    facts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["entity", "date", "amount", "commitment", "condition"] },
          quote: { type: "string" },
          blockId: { type: "string" },
        },
        required: ["kind", "quote", "blockId"],
      },
    },
    documentType: { type: "string", enum: ["RECEIPT", "INVOICE", "CONTRACT", "BANK_STATEMENT", "CHAT", "EMAIL", "LETTER", "OTHER"] },
    typeEvidence: {
      type: "array",
      items: { type: "object", properties: { quote: { type: "string" }, blockId: { type: "string" } }, required: ["quote", "blockId"] },
    },
  },
  required: ["facts"],
} as const;
