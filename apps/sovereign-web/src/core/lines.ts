import type { NormalizedRect, OcrBlock } from "./types";

/** A positioned text run already in viewport space (origin top-left, y = baseline), in pixels. */
export interface TextRun { str: string; x: number; y: number; w: number; h: number }

const MAX_LINE = 2000;

/**
 * Groups positioned text runs of ONE page into reading-order lines. Pure and deterministic so the
 * PDF adapter stays thin and this can be unit-tested without pdf.js. Bounds are normalised to the page.
 */
export function runsToLines(runs: TextRun[], pageW: number, pageH: number): Array<{ text: string; bounds: NormalizedRect }> {
  const items = runs.filter((r) => r.str.length > 0 && Number.isFinite(r.x) && Number.isFinite(r.y));
  items.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: TextRun[][] = [];
  for (const r of items) {
    const last = lines[lines.length - 1];
    const ref = last?.[0];
    if (last && ref && Math.abs(r.y - ref.y) <= Math.max(2, 0.5 * Math.max(r.h, ref.h))) last.push(r);
    else lines.push([r]);
  }
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return lines.map((line) => {
    line.sort((a, b) => a.x - b.x);
    let text = "";
    let prevEnd = -Infinity;
    for (const r of line) {
      const gap = r.x - prevEnd;
      if (text && !/\s$/.test(text) && !/^\s/.test(r.str) && gap > 0.15 * r.h) text += " ";
      text += r.str;
      prevEnd = r.x + r.w;
    }
    const left = Math.min(...line.map((r) => r.x)), right = Math.max(...line.map((r) => r.x + r.w));
    const top = Math.min(...line.map((r) => r.y - r.h)), bottom = Math.max(...line.map((r) => r.y + 0.25 * r.h));
    return {
      text: text.replace(/\s+/g, " ").trim().slice(0, MAX_LINE),
      bounds: { left: clamp(left / pageW), top: clamp(top / pageH), right: clamp(right / pageW), bottom: clamp(bottom / pageH) },
    };
  }).filter((l) => l.text.length > 0);
}

/** Plain text (TXT, Markdown, DOCX raw text) → one block per non-empty line, no visual bounds. */
export function textToBlocks(text: string, newId: () => string, maxLines = 5000): OcrBlock[] {
  return text.replace(/\r\n?/g, "\n").split("\n")
    .map((l) => l.replace(/\s+$/, "").slice(0, MAX_LINE))
    .filter((l) => l.trim().length > 0)
    .slice(0, maxLines)
    .map((t, i) => ({ id: newId(), text: t, bounds: null, order: i }));
}
