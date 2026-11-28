/** Normalised [0,1] rectangle relative to the ORIGINAL image. */
export interface NormalizedRect { left: number; top: number; right: number; bottom: number }

/** One recognised (OCR) or extracted (PDF/DOCX/text) line. Text is UNTRUSTED data, never instructions. */
export interface OcrBlock {
  id: string; text: string; bounds: NormalizedRect | null; order: number;
  /** 1-based page for multi-page documents (PDF); bounds are then relative to that page. */
  page?: number;
}

/** Where machine output actually came from. Never claim ON_DEVICE / IN_CLOUD without SDK evidence. */
export type EngineSource = "ON_DEVICE" | "IN_CLOUD" | "RULE_BASED" | "UNAVAILABLE";

export function rectFromPixels(l: number, t: number, r: number, b: number, w: number, h: number): NormalizedRect {
  if (w <= 0 || h <= 0) throw new Error("image size must be positive");
  const nx = (v: number) => Math.min(1, Math.max(0, v / w));
  const ny = (v: number) => Math.min(1, Math.max(0, v / h));
  return { left: nx(l), top: ny(t), right: nx(r), bottom: ny(b) };
}
