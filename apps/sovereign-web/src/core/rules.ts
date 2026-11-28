/**
 * Deterministic extraction rules (FR-012), declared as data. Each rule has a stable `id` that is
 * stored on the facts it produces, so the UI can say exactly which rule matched a span.
 *
 * Constraints, so the same document always yields the same facts on every browser:
 * - patterns are fixed in code (no user-supplied regex, no ReDoS surface);
 * - every pattern has the `g` flag and only bounded, non-nested quantifiers;
 * - rule order matters only to break ties (see `ruleBasedExtract`). Never reuse a retired id.
 */
export type RuleKind = "DATE" | "AMOUNT" | "COMMITMENT";
export type RuleLocale = "en" | "es" | "any";

export interface ExtractionRule {
  id: string; kind: RuleKind; locale: RuleLocale; description: string; pattern: RegExp;
}

// Unicode-aware word edges: JS `\b` treats "á" or "ñ" as a boundary, which breaks Spanish words.
const L = "(?<![\\p{L}\\p{N}])";
const R = "(?![\\p{L}\\p{N}])";
const es = (body: string) => new RegExp(`${L}${body}${R}`, "giu");

const ES_MONTHS = "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre";
const ES_MONTH_ABBR = "ene|feb|mar|abr|may|jun|jul|ago|sept|sep|set|oct|nov|dic";
const DAY = "(?:0?[1-9]|[12]\\d|3[01])";
const YEAR = "(?:19|20)\\d{2}";
const NUM = "\\d{1,3}(?:[,.]\\d{3})*(?:[.,]\\d{2})?";

export const RULES: readonly ExtractionRule[] = [
  { id: "DATE_ISO", kind: "DATE", locale: "any", description: "ISO date, e.g. 2026-03-15",
    pattern: /\b(19|20)\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g },
  { id: "DATE_DMY_SLASH", kind: "DATE", locale: "any", description: "Day/month/year, e.g. 15/03/2026",
    pattern: /\b(0?[1-9]|[12]\d|3[01])\/(0?[1-9]|1[0-2])\/(19|20)\d{2}\b/g },
  { id: "DATE_EN_MONTH", kind: "DATE", locale: "en", description: "English month name, e.g. Mar 15, 2026",
    pattern: /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.? \d{1,2}(, ?\d{4})?\b/g },
  { id: "DATE_ES_LONG", kind: "DATE", locale: "es", description: "Spanish long date, e.g. 15 de marzo de 2026",
    pattern: es(`${DAY} de (?:${ES_MONTHS})(?: del? ${YEAR})?`) },
  { id: "DATE_ES_ABBR", kind: "DATE", locale: "es", description: "Spanish short date with year, e.g. 15 mar 2026",
    pattern: es(`${DAY}[ -](?:${ES_MONTH_ABBR})\\.?[ -]${YEAR}`) },

  { id: "AMOUNT_SYMBOL", kind: "AMOUNT", locale: "any", description: "Currency symbol before the number, e.g. $1.500.000",
    pattern: /[$€£]\s?\d{1,3}(?:[,.]\d{3})*(?:[.,]\d{2})?/g },
  { id: "AMOUNT_CODE_SUFFIX", kind: "AMOUNT", locale: "any", description: "Currency code after the number, e.g. 129.00 USD",
    pattern: /\b\d{1,3}(?:[,.]\d{3})*(?:[.,]\d{2})?\s?(?:USD|EUR|COP|GBP|MXN)\b/g },
  { id: "AMOUNT_CODE_PREFIX", kind: "AMOUNT", locale: "any", description: "Currency code before the number, e.g. COP 1.500.000",
    pattern: /\b(?:USD|EUR|COP|GBP|MXN)\s?\$?\s?\d{1,3}(?:[,.]\d{3})*(?:[.,]\d{2})?\b/g },
  { id: "AMOUNT_ES_WORD", kind: "AMOUNT", locale: "es", description: "Amount with a Spanish currency word, e.g. 1.500.000 pesos",
    pattern: es(`(?:[$€]\\s?)?${NUM}\\s?(?:pesos|d[oó]lares|euros)`) },

  { id: "COMMITMENT_EN", kind: "COMMITMENT", locale: "en", description: "English promise phrase to the end of the sentence",
    pattern: /\b(?:we will|we'll|will be|we promise|we guarantee|guaranteed|you will receive|is processed|are processed)\b[^.!?\n]*/gi },
  { id: "COMMITMENT_ES", kind: "COMMITMENT", locale: "es", description: "Spanish promise phrase to the end of the sentence",
    pattern: new RegExp(`${L}(?:nos comprometemos|se comprometen?|garantizamos|garantizad[oa]s?`
      + `|entregaremos|enviaremos|pagaremos|reembolsaremos|devolveremos|completaremos|realizaremos|cumpliremos`
      + `|se (?:entregar|enviar|pagar|reembolsar|devolver)[áa]n?|ser[áa]n? procesad[oa]s?|recibir[áa]n?)${R}[^.!?\\n]*`, "giu") },
];

/** Type-specific key-field rules (see `keyFields` in doctype.ts). Listed here so every rule id has a description. */
export const KEY_FIELD_RULES: Record<string, string> = {
  KEY_TOTAL: "Last amount on a total / amount due line of a receipt or invoice",
  KEY_DUE_DATE: "First date on a due / vencimiento line of an invoice",
  KEY_EFFECTIVE_DATE: "First date on an effective / vigencia line of a contract",
  KEY_CONDITION: "Termination, renewal, penalty or governing-law clause of a contract",
};

const DESCRIPTIONS = new Map<string, string>([...RULES.map((r) => [r.id, r.description] as const), ...Object.entries(KEY_FIELD_RULES)]);

/** Human description of a rule id, or undefined for an unknown (e.g. retired) id. */
export const describeRule = (id: string): string | undefined => DESCRIPTIONS.get(id);

/** All DATE patterns as one non-global matcher per rule (for `findDate`-style first-match scans). */
export const DATE_PATTERNS: readonly RegExp[] = RULES.filter((r) => r.kind === "DATE")
  .map((r) => new RegExp(r.pattern.source, r.pattern.flags.replace("g", "") + (r.pattern.flags.includes("i") ? "" : "i")));
