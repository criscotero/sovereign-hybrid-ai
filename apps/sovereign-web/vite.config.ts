import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/**
 * Offline support: after a production build, list every emitted file (JS chunks,
 * WASM/OCR data, pdf.js cmaps/fonts) in sw-manifest.json so the service worker can precache the
 * whole app on first visit. Only same-origin app files are listed — never user data or API calls.
 */
function serviceWorkerManifest(): Plugin {
  let outDir = "dist";
  return {
    name: "sovereign-sw-manifest",
    apply: "build",
    configResolved(c) { outDir = c.build.outDir; },
    writeBundle() {
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const p = join(dir, name);
          if (statSync(p).isDirectory()) walk(p);
          else files.push("/" + relative(outDir, p).split("\\").join("/"));
        }
      };
      walk(outDir);
      const list = files.filter((f) => f !== "/sw.js" && f !== "/sw-manifest.json").sort();
      const version = createHash("sha256").update(list.map((f) => `${f}:${readFileSync(join(outDir, f)).length}`).join("\n")).digest("hex").slice(0, 12);
      writeFileSync(join(outDir, "sw-manifest.json"), JSON.stringify({ version, files: ["/", ...list] }));
      // A byte change in sw.js is what makes browsers install the new worker and drop the old cache.
      const sw = join(outDir, "sw.js");
      writeFileSync(sw, `${readFileSync(sw, "utf8")}\n// build ${version}\n`);
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorkerManifest()],
  server: { port: 5173, strictPort: true },
  test: { environment: "node", include: ["test/**/*.test.ts"] },
});
