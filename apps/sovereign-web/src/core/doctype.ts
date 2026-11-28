import type { FactCandidate } from "./extraction";
import type { OcrBlock } from "./types";

/**
 * Automatic document labelling (receipts, contracts, ...). Fully local and deterministic.
 * Every label carries EVIDENCE: exact spans of the source text that triggered it, so the user
 * can check why a document was labelled and override it. The text is untrusted data.
 */
export const DOC_TYPES = ["RECEIPT", "INVOICE", "CONTRACT", "BANK_STATEMENT", "CHAT", "EMAIL", "LETTER", "OTHER"] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  RECEIPT: "Receipt", INVOICE: "Invoice", CONTRACT: "Contract", BANK_STATEMENT: "Bank statement",
  CHAT: "Chat / support conversation", EMAIL: "Email", LETTER: "Letter", OTHER: "Other",
};

export interface LabelEvidence { blockId: string; start: number; end: number; quote: string; cue: string }
export type LabelEngine = "RULE_BASED" | "ON_DEVICE" | "USER";
export interface DocLabel {
  type: DocType;
  engine: LabelEngine;
  /** SUGGESTED until the user confirms or changes it. */
  status: "SUGGESTED" | "CONFIRMED";
  confidence: "high" | "medium" | "low";
  evidence: LabelEvidence[];
  /** Rule scores for transparency (rule engine only). */
  scores?: Partial<Record<DocType, number>>;
}

interface Cue { id: string; re: RegExp; weight: number; minLines?: number }
const c = (id: string, re: RegExp, weight: number, minLines?: number): Cue => ({ id, re, weight, minLines });

// English + Spanish cues. Each cue scores at most once per document (no keyword stuffing).
const CUES: Record<Exclude<DocType, "OTHER">, Cue[]> = {
  RECEIPT: [
    c("receipt", /\b(?:receipt|recibo|tiquete|comprobante de pago)\b/i, 3),
    c("subtotal", /\bsub-?\s?total\b/i, 1),
    c("payment-method", /\b(?:cash|change due|visa|mastercard|amex|debit card|card ending|efectivo|cambio|tarjeta)\b/i, 2),
    c("thanks-purchase", /\b(?:thank you for (?:your )?(?:purchase|shopping|order|visit)|gracias por su compra)\b/i, 2),
    c("qty", /\b(?:qty|quantity|cant\.?|cantidad)\b/i, 1),
    c("tax", /\b(?:sales tax|tax|vat|iva)\b/i, 1),
    c("order-no", /\b(?:order|transaction|pedido|transacci[oó]n)\s?(?:#|no\.?|number|n[uú]mero)/i, 1),
    c("paid", /\b(?:amount paid|paid|pagado|total pagado)\b/i, 1),
  ],
  INVOICE: [
    c("invoice", /\b(?:invoice|factura(?: electr[oó]nica)?)\b/i, 3),
    c("bill-to", /\b(?:bill(?:ed)? to|facturar a|cliente)\s*:/i, 2),
    c("due", /\b(?:due date|payment due|amount due|balance due|fecha de vencimiento|total a pagar)\b/i, 2),
    c("terms", /\b(?:net\s?\d{2}|payment terms|condiciones de pago)\b/i, 2),
    c("po", /\b(?:po number|purchase order|orden de compra)\b/i, 1),
    c("tax-id", /\b(?:tax id|vat (?:no|number)|nit|rut|ein)\b/i, 1),
  ],
  CONTRACT: [
    c("agreement", /\b(?:agreement|contract|contrato|convenio)\b/i, 2),
    c("entered-into", /\b(?:is (?:made|entered into)|entered into|celebrad[oa] entre|suscrito entre)\b/i, 3),
    c("between", /\bby and between\b|\bentre\s+\S.+\s+y\s+\S/i, 2),
    c("legalese", /\b(?:hereinafter|hereby|whereas|witnesseth|en adelante|considerando)\b/i, 2),
    c("governing-law", /\b(?:governing law|jurisdiction|ley aplicable|jurisdicci[oó]n)\b/i, 2),
    c("termination", /\b(?:terminat(?:e|ion)|terminaci[oó]n)\b/i, 1),
    c("indemnity", /\b(?:indemnif\w*|indemnizaci[oó]n)\b/i, 2),
    c("confidentiality", /\b(?:confidentiality|confidencialidad)\b/i, 1),
    c("signature", /\b(?:in witness whereof|signature|signed by|firma|firmado)\b/i, 2),
    c("parties", /\b(?:the parties|party|las partes|la parte)\b/i, 1),
    c("clause", /\b(?:clause|cl[aá]usula|section\s\d+(?:\.\d+)*)\b/i, 1),
    c("effective", /\b(?:effective date|term of this|fecha de inicio|vigencia)\b/i, 2),
  ],
  BANK_STATEMENT: [
    c("statement", /\b(?:statement period|account statement|bank statement|extracto(?: bancario)?)\b/i, 3),
    c("balance", /\b(?:opening|closing|beginning|ending|previous|new) balance\b|\bsaldo (?:anterior|final|inicial)\b/i, 3),
    c("movements", /\b(?:deposits?|withdrawals?|dep[oó]sitos?|retiros?)\b/i, 1),
    c("account", /\b(?:account (?:no\.?|number)|iban|routing|n[uú]mero de cuenta)\b/i, 2),
    c("available", /\b(?:available balance|saldo disponible)\b/i, 1),
  ],
  CHAT: [
    c("timestamps", /^\s*\d{1,2}:\d{2}\s?(?:[ap]\.?m\.?)?\s*$/i, 3, 2),
    c("presence", /\b(?:online|last seen|typing…?|typing\.\.\.|en l[ií]nea|escribiendo)\b/i, 2),
    c("chat", /\b(?:live chat|chat with|support agent|agent|asesor|chat)\b/i, 1),
    c("read-receipt", /\b(?:delivered|seen|read|entregado|visto)\b/i, 1),
  ],
  EMAIL: [
    c("headers", /^\s*(?:from|to|cc|subject|sent|date|de|para|asunto|enviado)\s*:/i, 4, 2),
    c("address", /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/, 1),
    c("email-words", /\b(?:unsubscribe|forwarded message|original message|reply|mensaje reenviado)\b/i, 1),
  ],
  LETTER: [
    c("salutation", /^\s*(?:dear\b|to whom it may concern|estimad[oa]s?\b|se[nñ]or(?:es|a)?\b)/i, 3),
    c("closing", /^\s*(?:sincerely|regards|best regards|kind regards|yours (?:faithfully|sincerely|truly)|atentamente|cordialmente)\b/i, 3),
  ],
};

const MIN_SCORE = 3;

export function classifyDocument(blocks: OcrBlock[]): DocLabel {
  const scores: Partial<Record<DocType, number>> = {};
  const evidenceBy: Partial<Record<DocType, LabelEvidence[]>> = {};
  for (const [type, cues] of Object.entries(CUES) as Array<[Exclude<DocType, "OTHER">, Cue[]]>) {
    let score = 0; const ev: LabelEvidence[] = [];
    for (const cue of cues) {
      const hits: LabelEvidence[] = [];
      for (const b of blocks) {
        const m = cue.re.exec(b.text);
        if (m && m[0].trim()) {
          hits.push({ blockId: b.id, start: m.index, end: m.index + m[0].length, quote: m[0], cue: cue.id });
          if (hits.length >= (cue.minLines ?? 1)) break;
        }
      }
      if (hits.length >= (cue.minLines ?? 1)) { score += cue.weight; ev.push(hits[0]!); }
    }
    scores[type] = score; evidenceBy[type] = ev;
  }
  const ranked = (Object.entries(scores) as Array<[DocType, number]>).sort((a, b) => b[1] - a[1]);
  const [topType, top] = ranked[0] ?? ["OTHER", 0];
  const second = ranked[1]?.[1] ?? 0;
  if (top < MIN_SCORE) return { type: "OTHER", engine: "RULE_BASED", status: "SUGGESTED", confidence: "low", evidence: [], scores };
  const confidence = top >= 6 && top >= 2 * second ? "high" : top >= 4 && top - second >= 2 ? "medium" : "low";
  return { type: topType, engine: "RULE_BASED", status: "SUGGESTED", confidence, evidence: evidenceBy[topType] ?? [], scores };
}

/** Validates a label proposed by the on-device model: known type and ≥1 exact quote from the source. */
export function validateModelLabel(type: string | undefined, evidence: Array<{ quote: string; blockId: string }> | undefined, blocks: OcrBlock[]): DocLabel | null {
  if (!type || !(DOC_TYPES as readonly string[]).includes(type)) return null;
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const ev: LabelEvidence[] = [];
  for (const e of evidence ?? []) {
    const b = byId.get(e.blockId);
    const q = e.quote?.trim() ? e.quote : "";
    const idx = b && q ? b.text.indexOf(q) : -1;
    if (b && idx >= 0) ev.push({ blockId: b.id, start: idx, end: idx + q.length, quote: q, cue: "model" });
  }
  if (type !== "OTHER" && ev.length === 0) return null;
  return { type: type as DocType, engine: "ON_DEVICE", status: "SUGGESTED", confidence: ev.length >= 2 ? "medium" : "low", evidence: ev.slice(0, 5) };
}

const AMOUNT = /(?:[$€£]\s?\d{1,3}(?:[,.]\d{3})*(?:[.,]\d{2})?)|(?:\b\d{1,3}(?:[,.]\d{3})*(?:[.,]\d{2})?\s?(?:USD|EUR|COP|GBP|MXN)\b)|(?:\b\d+[.,]\d{2}\b)/;
const DATE = /\b(?:(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|(?:0?[1-9]|[12]\d|3[01])\/(?:0?[1-9]|1[0-2])\/(?:19|20)\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.? \d{1,2},? \d{4})\b/;

/**
 * Type-specific key fields as exact spans (rule-based): the total of a receipt/invoice, an
 * invoice due date, a contract's effective date and its termination/renewal/penalty conditions.
 */
export function keyFields(type: DocType, blocks: OcrBlock[]): FactCandidate[] {
  const out: FactCandidate[] = [];
  const valueAfter = (kind: string, ruleId: string, lineRe: RegExp, valueRe: RegExp, last = false) => {
    const lines = blocks.filter((b) => lineRe.test(b.text));
    const ordered = last ? [...lines].reverse() : lines;
    for (const b of ordered) {
      const m = valueRe.exec(b.text);
      if (m) { out.push({ kind, blockId: b.id, start: m.index, end: m.index + m[0].length, quote: m[0], ruleId }); return; }
    }
  };
  if (type === "RECEIPT" || type === "INVOICE") {
    // "Total" lines but not "subtotal"; the last one is usually the grand total.
    valueAfter("TOTAL", "KEY_TOTAL", /(?<!sub-?\s?)\b(?:total|amount due|balance due|total a pagar|amount paid)\b/i, AMOUNT, true);
  }
  if (type === "INVOICE") valueAfter("DUE_DATE", "KEY_DUE_DATE", /\b(?:due|vencimiento)\b/i, DATE);
  if (type === "CONTRACT") {
    valueAfter("EFFECTIVE_DATE", "KEY_EFFECTIVE_DATE", /\b(?:effective|commenc\w*|vigencia|fecha de inicio|dated)\b/i, DATE);
    const cond = /\b(?:terminat\w*|renew\w*|penalt\w*|notice period|governing law|terminaci[oó]n|renovaci[oó]n|penalidad|multa)\b[^.;\n]{0,160}/i;
    for (const b of blocks) {
      const m = cond.exec(b.text);
      if (m) out.push({ kind: "CONDITION", blockId: b.id, start: m.index, end: m.index + m[0].length, quote: m[0], ruleId: "KEY_CONDITION" });
      if (out.filter((f) => f.kind === "CONDITION").length >= 6) break;
    }
  }
  return out;
}
