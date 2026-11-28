/**
 * Local document readers: PDF (pdf.js, text layer + OCR fallback for scanned pages), DOCX (mammoth,
 * raw text) and plain text. Everything runs in this tab; the pdf.js worker, fonts and cmaps are
 * self-hosted (bundled by Vite / copied to public/pdfjs), so nothing is fetched from a CDN.
 * Parsers are loaded lazily so screenshot-only users never download them.
 */
import { runsToLines, textToBlocks, type TextRun } from "../core/lines";
import type { OcrBlock } from "../core/types";
import { recognize } from "./ocr";

export type DocFormat = "image" | "pdf" | "docx" | "text";

export const MAX_PDF_PAGES = 60;
/** Scanned pages are OCR'd one by one (slow): cap them and say so. */
export const MAX_OCR_PAGES = 15;

export interface ReadDocument { blocks: OcrBlock[]; pageCount: number; width: number; height: number; notes: string[] }

type PdfJs = typeof import("pdfjs-dist");
let pdfjs: Promise<PdfJs> | null = null;
function loadPdfJs(): Promise<PdfJs> {
  pdfjs ??= Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]).then(([m, w]) => {
    m.GlobalWorkerOptions.workerSrc = w.default;
    return m;
  });
  return pdfjs;
}

async function openPdf(bytes: Uint8Array) {
  const m = await loadPdfJs();
  // pdf.js transfers the buffer to its worker: hand it a copy so the caller's bytes stay usable.
  return m.getDocument({
    data: bytes.slice(), isEvalSupported: false, enableXfa: false,
    cMapUrl: "/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/pdfjs/standard_fonts/",
  }).promise;
}

async function renderPage(page: import("pdfjs-dist").PDFPageProxy, scale: number): Promise<Blob> {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("render failed"))), "image/png"));
}

export async function readPdf(bytes: Uint8Array, onProgress?: (msg: string) => void): Promise<ReadDocument> {
  const m = await loadPdfJs();
  const doc = await openPdf(bytes);
  try {
    if (doc.numPages > MAX_PDF_PAGES) throw Object.assign(new Error("too many pages"), { code: "TOO_MANY_PAGES" });
    const blocks: OcrBlock[] = []; const notes: string[] = [];
    let ocrPages = 0, skipped = 0, width = 0, height = 0;
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      if (p === 1) { width = Math.round(viewport.width); height = Math.round(viewport.height); }
      const content = await page.getTextContent();
      const runs: TextRun[] = [];
      for (const it of content.items) {
        if (!("str" in it) || !it.str) continue;
        const t = m.Util.transform(viewport.transform, it.transform);
        const h = Math.hypot(t[2], t[3]) || it.height;
        runs.push({ str: it.str, x: t[4], y: t[5], w: it.width * viewport.scale, h });
      }
      let lines = runsToLines(runs, viewport.width, viewport.height);
      if (lines.reduce((n, l) => n + l.text.length, 0) < 20) {
        // No usable text layer → scanned page. OCR a rendering of it, locally.
        if (ocrPages >= MAX_OCR_PAGES) { skipped++; page.cleanup(); continue; }
        onProgress?.(`Page ${p}/${doc.numPages} has no text layer — running OCR on this device…`);
        const ocr = await recognize(await renderPage(page, 2));
        lines = ocr.blocks.map((b) => ({ text: b.text, bounds: b.bounds! }));
        ocrPages++;
      } else onProgress?.(`Reading page ${p}/${doc.numPages}…`);
      for (const l of lines) blocks.push({ id: crypto.randomUUID(), text: l.text, bounds: l.bounds, order: blocks.length, page: p });
      page.cleanup();
    }
    if (ocrPages) notes.push(`${ocrPages} scanned page(s) read with on-device OCR.`);
    if (skipped) notes.push(`${skipped} scanned page(s) not read (OCR limit ${MAX_OCR_PAGES} pages).`);
    return { blocks, pageCount: doc.numPages, width, height, notes };
  } finally {
    await doc.destroy();
  }
}

/** Renders one page of a stored PDF to an image for the evidence viewer. */
export async function renderPdfPage(bytes: Uint8Array, pageNo: number): Promise<{ blob: Blob; pageCount: number }> {
  const doc = await openPdf(bytes);
  try {
    const page = await doc.getPage(Math.min(Math.max(1, pageNo), doc.numPages));
    return { blob: await renderPage(page, 1.5), pageCount: doc.numPages };
  } finally { await doc.destroy(); }
}

export async function readDocx(bytes: Uint8Array): Promise<ReadDocument> {
  const mammoth = (await import("mammoth")).default;
  const r = await mammoth.extractRawText({ arrayBuffer: bytes.slice().buffer });
  return { blocks: textToBlocks(r.value, () => crypto.randomUUID()), pageCount: 0, width: 0, height: 0, notes: [] };
}

export function readText(bytes: Uint8Array): ReadDocument {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  return { blocks: textToBlocks(text, () => crypto.randomUUID()), pageCount: 0, width: 0, height: 0, notes: [] };
}

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Decide the format from MAGIC BYTES first (MIME and extension are untrusted), then extension. */
export function sniffFormat(bytes: Uint8Array, name: string, mime: string): DocFormat | null {
  const head = (n: number) => Array.from(bytes.subarray(0, n));
  const eq = (sig: number[]) => sig.every((v, i) => bytes[i] === v);
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (eq([0x25, 0x50, 0x44, 0x46, 0x2d])) return "pdf"; // %PDF-
  if (eq([0x89, 0x50, 0x4e, 0x47]) || eq([0xff, 0xd8, 0xff]) || (eq([0x52, 0x49, 0x46, 0x46]) && String.fromCharCode(...head(12).slice(8)) === "WEBP")) return "image";
  if (eq([0x50, 0x4b, 0x03, 0x04]) && (ext === "docx" || mime === DOCX_MIME)) return "docx";
  if ((ext === "txt" || ext === "md" || mime.startsWith("text/plain") || mime === "text/markdown") && !bytes.subarray(0, 4096).includes(0)) return "text";
  return null;
}

export const ACCEPT = "image/png,image/jpeg,image/webp,application/pdf,.pdf,.docx,.txt,.md,text/plain,text/markdown";
