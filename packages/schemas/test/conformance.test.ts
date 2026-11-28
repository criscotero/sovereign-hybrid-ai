import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { canonicalJson, CanonicalJsonError, sha256Hex } from "../src/canonical.js";
import { checkIntegrity } from "../src/integrity.js";
import { ENTITY_SCHEMAS, validateEntity, type EntityKind } from "../src/validate.js";

const FIX = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
const load = (rel: string) => JSON.parse(readFileSync(join(FIX, rel), "utf8"));

describe("entity schemas", () => {
  const cases = load("conformance/entities/cases.json") as Array<{ kind: EntityKind; valid: boolean; why?: string; record: unknown }>;
  it.each(cases.map((c, i) => [`${i}:${c.kind}:${c.valid ? "valid" : c.why}`, c] as const))("%s", (_n, c) => {
    const r = validateEntity(c.kind, c.record);
    expect(r.valid, r.errors.join("; ")).toBe(c.valid);
  });
  it("covers every schema kind used by fixtures", () => {
    for (const c of cases) expect(Object.keys(ENTITY_SCHEMAS)).toContain(c.kind);
  });
});

describe("integrity conformance", () => {
  const dir = join(FIX, "conformance/integrity");
  for (const f of readdirSync(dir).sort()) {
    const c = load(`conformance/integrity/${f}`);
    it(`${f}: ${c.description}`, () => {
      expect(checkIntegrity(c.bundle).map((i) => i.code).sort()).toEqual(c.expectedCodes);
    });
  }
  it("refund scenario records are all schema-valid", () => {
    const b = load("scenarios/refund-dispute.bundle.json");
    const kinds: Array<[string, EntityKind]> = [["sources", "source"], ["fragments", "sourceFragment"], ["spans", "evidenceSpan"], ["claims", "claim"], ["links", "knowledgeLink"]];
    for (const [key, kind] of kinds) for (const rec of b[key]) expect(validateEntity(kind, rec).valid).toBe(true);
  });
});

describe("canonical json", () => {
  for (const c of load("conformance/canonical/cases.json")) {
    it(c.name, () => {
      expect(canonicalJson(c.value)).toBe(c.canonical);
      expect(sha256Hex(c.canonical)).toBe(c.sha256);
    });
  }
  it("rejects floats and undefined so Kotlin and TS cannot diverge", () => {
    expect(() => canonicalJson({ a: 1.5 })).toThrow(CanonicalJsonError);
    expect(() => canonicalJson({ a: undefined })).toThrow(CanonicalJsonError);
  });
  it("a one-character payload change changes the hash (approval invalidation)", () => {
    expect(sha256Hex(canonicalJson({ t: "a" }))).not.toBe(sha256Hex(canonicalJson({ t: "b" })));
  });
});

describe("pure-TS sha256", () => {
  it("matches node:crypto on edge-length and unicode inputs", async () => {
    const { createHash } = await import("node:crypto");
    const inputs = ["", "a", "abc", "x".repeat(55), "x".repeat(56), "x".repeat(64), "x".repeat(1000), "Café — ✓ 😀 \n\t"];
    for (const s of inputs) expect(sha256Hex(s)).toBe(createHash("sha256").update(s, "utf8").digest("hex"));
  });
});
