/**
 * Runs the demo pack (../../demo-pack/files) through the app's own parsing and rules in Node:
 * Tesseract OCR (same data as the app), pdf.js text layer, mammoth, document labels, commitments,
 * clients and contradictions. Prints what a user would see after importing everything.
 *   npx -y tsx apps/sovereign-web/scripts/verify-demo-pack.ts
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import Tesseract from "tesseract.js";
import mammoth from "mammoth";
import type { SourceRecord } from "../src/adapters/vault";
import { classifyDocument, keyFields } from "../src/core/doctype";
import { runsToLines, textToBlocks, type TextRun } from "../src/core/lines";
import { buildClients, EMPTY_META } from "../src/core/relationships";
import type { OcrBlock } from "../src/core/types";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../../demo-pack/files");
const require = createRequire(import.meta.url);
const langPath = join(dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int");
let n = 0;
const id = () => `b${n++}`;

async function readPdf(bytes: Uint8Array, ocr: Tesseract.Worker): Promise<OcrBlock[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const d = await pdfjs.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: false }).promise;
  const out: OcrBlock[] = [];
  for (let p = 1; p <= d.numPages; p++) {
    const page = await d.getPage(p);
    const vp = page.getViewport({ scale: 1 });
    const runs: TextRun[] = [];
    for (const it of (await page.getTextContent()).items) {
      if (!("str" in it) || !it.str) continue;
      const t = pdfjs.Util.transform(vp.transform, it.transform);
      runs.push({ str: it.str, x: t[4], y: t[5], w: it.width, h: Math.hypot(t[2], t[3]) });
    }
    if (runs.length) out.push(...runsToLines(runs, vp.width, vp.height).map((l, i) => ({ id: id(), text: l.text, bounds: l.bounds, order: i, page: p })));
    else out.push({ id: id(), text: "[no text layer: the app renders and OCRs this page]", bounds: null, order: 0, page: p });
  }
  await d.destroy();
  return out;
}

async function main() {
  const ocr = await Tesseract.createWorker("eng", 1, { langPath, gzip: true, cacheMethod: "none" });
  const files: string[] = [];
  const walk = (d: string) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : files.push(join(d, f))));
  walk(root);
  const records: SourceRecord[] = [];
  for (const f of files.sort()) {
    const bytes = new Uint8Array(readFileSync(f));
    let blocks: OcrBlock[];
    if (/\.(png|jpe?g)$/i.test(f)) {
      const { data } = await ocr.recognize(Buffer.from(bytes), {}, { blocks: true, text: false });
      blocks = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).map((l) => l.text.trim()).filter(Boolean)
        .map((text, i) => ({ id: id(), text, bounds: null, order: i }));
    } else if (f.endsWith(".pdf")) blocks = await readPdf(bytes, ocr);
    else if (f.endsWith(".docx")) blocks = textToBlocks((await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value, id);
    else blocks = textToBlocks(new TextDecoder().decode(bytes), id);
    const label = classifyDocument(blocks);
    const keys = label.type === "OTHER" ? [] : keyFields(label.type, blocks).map((k) => `${k.kind}=${k.quote}`);
    const name = relative(root, f);
    console.log(`\n${name}\n  label: ${label.type}${keys.length ? `  ·  ${keys.join("  ")}` : ""}  ·  ${blocks.length} lines`);
    records.push({ id: name, name, mediaType: "", sha256: name.padEnd(64, "0"), importedAtMs: Date.now(), width: 0, height: 0, blocks, facts: [], format: "text" } as SourceRecord);
  }
  await ocr.terminate();

  const { clients, unassigned } = buildClients(records, EMPTY_META, Date.now());
  console.log("\n=== Clients view ===");
  for (const c of clients) {
    console.log(`\n${c.name}  (${c.detectedBy}, ${c.sources.length} sources)  counts ${JSON.stringify(Object.fromEntries(Object.entries(c.counts).filter(([, v]) => v)))}`);
    for (const m of c.commitments) console.log(`  [${m.status}] ${m.quote}  (due: ${m.dueQuote ?? "none"})  ← ${m.sourceName}`);
    for (const x of c.contradictions) console.log(`  CONTRADICTION: "${x.a.dueQuote}" (${x.a.sourceName}) vs "${x.b.dueQuote}" (${x.b.sourceName})`);
  }
  console.log(`\nUnassigned: ${unassigned.map((r) => r.name).join(", ") || "none"}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
