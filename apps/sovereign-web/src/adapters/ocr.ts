import Tesseract, { type Worker } from "tesseract.js";
import { rectFromPixels, type OcrBlock } from "../core/types";

let worker: Promise<Worker> | null = null;

/** Tesseract.js with SELF-HOSTED worker/core/data (public/ocr): no CDN, works offline once cached. */
function getWorker(): Promise<Worker> {
  worker ??= Tesseract.createWorker("eng", 1, {
    workerPath: "/ocr/worker.min.js",
    corePath: "/ocr",
    langPath: "/ocr/lang",
    gzip: true,
    cacheMethod: "none",
  });
  return worker;
}

export async function recognize(image: Blob): Promise<{ blocks: OcrBlock[]; width: number; height: number }> {
  const bmp = await createImageBitmap(image);
  const { width, height } = bmp;
  bmp.close();
  const w = await getWorker();
  const { data } = await w.recognize(image, {}, { blocks: true, text: false });
  const lines = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
  const blocks = lines
    .map((l) => ({ text: l.text.replace(/\s+$/, ""), bbox: l.bbox }))
    .filter((l) => l.text.trim().length > 0)
    .map((l, i): OcrBlock => ({
      id: crypto.randomUUID(), text: l.text, order: i,
      bounds: rectFromPixels(l.bbox.x0, l.bbox.y0, l.bbox.x1, l.bbox.y1, width, height),
    }));
  return { blocks, width, height };
}
