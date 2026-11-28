import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const extractOnDevice = vi.fn();
vi.mock("../src/adapters/firebase", () => ({ extractOnDevice: (...a: unknown[]) => extractOnDevice(...a), localModelState: async () => "available" }));
vi.mock("../src/adapters/ocr", () => ({ recognize: vi.fn() }));

const { enrich } = await import("../src/service");
const { Vault } = await import("../src/adapters/vault");
type SourceRecord = import("../src/adapters/vault").SourceRecord;

const record = (): SourceRecord => ({
  id: "s1", name: "chat.png", mediaType: "image/png", sha256: "a".repeat(64), importedAtMs: 1, width: 10, height: 10,
  blocks: [{ id: "uuid-line-1", text: "We will refund 129.00 USD within 15 days of 2026-10-01.", bounds: null, order: 0 }],
  facts: [{ id: "f1", blockId: "uuid-line-1", kind: "AMOUNT", quote: "129.00 USD", start: 15, end: 25, engine: "RULE_BASED", status: "DRAFT" }],
  extractionNote: "Rule-based facts saved instantly; refining with Gemini Nano on this device…",
});

describe("background on-device enrichment", () => {
  let vault: Awaited<ReturnType<typeof Vault.open>>;
  beforeEach(async () => {
    extractOnDevice.mockReset();
    vault = await Vault.open(`enrich-${crypto.randomUUID()}`);
    await vault.put(record());
  });

  it("replaces the rule-based draft with validated on-device facts", async () => {
    extractOnDevice.mockResolvedValue({ kind: "extracted", latencyMs: 900, linesSent: 1, facts: [
      { kind: "amount", quote: "129.00 USD", blockId: "uuid-line-1" },
      { kind: "date", quote: "2026-10-01", blockId: "uuid-line-1" },
      { kind: "amount", quote: "999.00 USD", blockId: "uuid-line-1" },   // fabricated → rejected
      { kind: "date", quote: "2026-10-01", blockId: "unknown:L9" },       // unknown line tag → rejected
    ] });
    const { record: r, note } = await enrich(vault, "s1");
    expect(r!.facts.filter((f) => f.engine === "ON_DEVICE").map((f) => f.quote)).toEqual(["129.00 USD", "2026-10-01"]);
    expect(note).toMatch(/Gemini Nano.*900 ms.*2 model fact\(s\) rejected/);
    expect(r!.extractionNote).not.toContain("refining with Gemini Nano");
    expect((await vault.all())[0]!.facts.some((f: { engine: string }) => f.engine === "ON_DEVICE")).toBe(true);
  });

  it("never overwrites facts the user already reviewed", async () => {
    const reviewed = record(); reviewed.facts[0]!.status = "ACCEPTED"; await vault.put(reviewed);
    extractOnDevice.mockResolvedValue({ kind: "extracted", latencyMs: 900, linesSent: 1, facts: [{ kind: "date", quote: "2026-10-01", blockId: "uuid-line-1" }] });
    const { record: r, note } = await enrich(vault, "s1");
    expect(note).toMatch(/already reviewed/);
    expect(r!.facts).toEqual(reviewed.facts);
  });

  it("keeps rule-based facts when the model is unavailable, and handles deletion", async () => {
    extractOnDevice.mockResolvedValue({ kind: "unavailable", reasonCode: "LOCAL_MODEL_ERROR_TIMEOUT" });
    expect((await enrich(vault, "s1")).note).toMatch(/LOCAL_MODEL_ERROR_TIMEOUT.*rule-based facts kept/);
    await vault.delete("s1");
    expect((await enrich(vault, "s1")).record).toBeNull();
  });
});
