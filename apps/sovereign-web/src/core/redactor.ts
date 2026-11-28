/**
 * AIRLOCK deterministic detection + placeholder redaction. PSEUDONYMISATION, not anonymisation.
 * The alias→original map stays on the device and is never part of a disclosure payload.
 */
export type Category = "EMAIL" | "URL" | "CARD_NUMBER" | "ACCOUNT_NUMBER" | "PHONE" | "PERSON_NAME" | "ORGANIZATION" | "OTHER";
const PLACEHOLDER: Record<Category, string> = {
  EMAIL: "EMAIL", URL: "URL", CARD_NUMBER: "CARD", ACCOUNT_NUMBER: "ACCOUNT", PHONE: "PHONE",
  PERSON_NAME: "PERSON", ORGANIZATION: "ORG", OTHER: "REDACTED",
};

export interface Detection { category: Category; start: number; end: number; value: string }
export interface RedactionResult { text: string; aliases: Map<string, string>; detections: Detection[] }

const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const url = /\bhttps?:\/\/[^\s]+|\bwww\.[^\s]+/g;
const longDigits = /(?<![\d.,])(?:\d[ -]?){8,19}\d(?![\d.,])/g;
const phone = /(?<!\w)\+?\(?\d{1,4}\)?[ .-]?\d{2,4}[ .-]\d{3,4}(?:[ .-]\d{2,4})?(?!\w)/g;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function detect(text: string, userTerms: Map<string, Category> = new Map()): Detection[] {
  const found: Detection[] = [];
  const add = (category: Category, m: RegExpMatchArray) =>
    found.push({ category, start: m.index!, end: m.index! + m[0].length, value: m[0] });
  for (const m of text.matchAll(email)) add("EMAIL", m);
  for (const m of text.matchAll(url)) add("URL", m);
  for (const m of text.matchAll(longDigits)) {
    const digits = m[0].replace(/\D/g, "");
    add(digits.length >= 13 && digits.length <= 19 && luhn(digits) ? "CARD_NUMBER" : "ACCOUNT_NUMBER", m);
  }
  for (const m of text.matchAll(phone)) add("PHONE", m);
  for (const [term, cat] of userTerms) {
    if (!term.trim()) continue;
    for (const m of text.matchAll(new RegExp(escapeRe(term), "gi"))) add(cat, m);
  }
  found.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const kept: Detection[] = [];
  for (const d of found) if (!kept.some((k) => d.start < k.end && k.start < d.end)) kept.push(d);
  return kept;
}

export function redact(texts: string[], userTerms: Map<string, Category> = new Map()): RedactionResult[] {
  const aliasFor = new Map<string, string>();
  const counters = new Map<Category, number>();
  return texts.map((text) => {
    const dets = detect(text, userTerms);
    let out = ""; let cursor = 0;
    const used = new Map<string, string>();
    for (const d of dets) {
      out += text.slice(cursor, d.start);
      const key = `${d.category}|${d.value.toLowerCase()}`;
      let alias = aliasFor.get(key);
      if (!alias) {
        const n = (counters.get(d.category) ?? 0) + 1; counters.set(d.category, n);
        alias = `[${PLACEHOLDER[d.category]}_${n}]`; aliasFor.set(key, alias);
      }
      used.set(alias, d.value);
      out += alias; cursor = d.end;
    }
    out += text.slice(cursor);
    return { text: out, aliases: used, detections: dets };
  });
}

function luhn(digits: string): boolean {
  let sum = 0;
  [...digits].reverse().forEach((ch, i) => {
    let d = Number(ch);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  });
  return sum % 10 === 0;
}
