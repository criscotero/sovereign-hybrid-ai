// Copies Tesseract worker, WASM core and English data into public/ocr so OCR never fetches
// from a CDN at runtime (privacy + offline). Also copies pdf.js cmaps + standard fonts to public/pdfjs
// (the pdf.js worker itself is bundled by Vite). Run automatically before dev/build.
import { copyFileSync, cpSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const require = createRequire(import.meta.url);
const out = join(dirname(new URL(import.meta.url).pathname), "..", "public", "ocr");
mkdirSync(join(out, "lang"), { recursive: true });
const tjs = dirname(require.resolve("tesseract.js/package.json"));
const core = dirname(createRequire(join(tjs, "package.json")).resolve("tesseract.js-core/package.json"));
const eng = dirname(require.resolve("@tesseract.js-data/eng/package.json"));
copyFileSync(join(tjs, "dist", "worker.min.js"), join(out, "worker.min.js"));
for (const f of ["tesseract-core-simd-lstm.wasm.js", "tesseract-core-lstm.wasm.js"]) copyFileSync(join(core, f), join(out, f));
copyFileSync(join(eng, "4.0.0_best_int", "eng.traineddata.gz"), join(out, "lang", "eng.traineddata.gz"));
const pdfjs = dirname(require.resolve("pdfjs-dist/package.json"));
const pdfOut = join(out, "..", "pdfjs");
for (const d of ["cmaps", "standard_fonts"]) cpSync(join(pdfjs, d), join(pdfOut, d), { recursive: true });
console.log("OCR assets copied to", out, "· pdf.js assets copied to", pdfOut);
