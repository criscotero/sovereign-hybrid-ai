import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { Vault, type SourceRecord } from "../src/adapters/vault";
import { buildClients, detectClient, EMPTY_META, parseDate, type RelationshipMeta } from "../src/core/relationships";

const NOW = new Date(2026, 10, 18, 10).getTime(); // 18 Nov 2026, local
const rec = (id: string, lines: string[], extra: Partial<SourceRecord> = {}): SourceRecord => ({
  id, name: `synthetic-${id}.txt`, mediaType: "text/plain", sha256: id.padEnd(64, "0"), importedAtMs: NOW, width: 0, height: 0,
  blocks: lines.map((text, i) => ({ id: `${id}-b${i}`, text, bounds: null, order: i })), facts: [], format: "text", ...extra,
});

const sow = rec("sow", ["STATEMENT OF WORK", "Client: Lumen Analytics", "Deliverable 1: The Phase 1 data audit report will be delivered by November 30, 2026."]);
const notes = rec("notes", ["Meeting notes", "Client: Lumen Analytics", "- We will deliver the Phase 1 data audit report by December 14, 2026.",
  "- We will send the access request checklist by November 10, 2026."]);
const mail = rec("mail", ["From: Dana Ruiz <dana@lumen-analytics.example>", "As agreed, we will review the prototype by November 22, 2026."]);
const other = rec("other", ["Grocery list", "milk"]);

describe("relationship view model", () => {
  it("detects the client from a label line or the sender's domain, with evidence", () => {
    expect(detectClient(sow)).toMatchObject({ key: "lumenanalytics", name: "Lumen Analytics", detectedBy: "RULE_BASED", evidence: { blockId: "sow-b1" } });
    expect(detectClient(mail)).toMatchObject({ key: "lumenanalytics", name: "Lumen Analytics" });
    expect(detectClient(other)).toBeNull();
    expect(detectClient(rec("g", ["From: someone <x@gmail.com>"]))).toBeNull();
  });

  it("folds an OCR-misread sender domain into the client named by a Client: line", () => {
    const misread = rec("ocr", ["From: Dana Ruiz <dana@ilumen-analytics.example>", "As agreed, we will review the prototype by November 22, 2026."]);
    const { clients } = buildClients([sow, misread], EMPTY_META, NOW);
    expect(clients.map((c) => c.name)).toEqual(["Lumen Analytics"]);
    expect(clients[0]!.sources).toHaveLength(2);
    // Unrelated domains stay separate.
    const other2 = rec("o2", ["From: Kim <kim@harbor-freight-co.example>"]);
    expect(buildClients([sow, other2], EMPTY_META, NOW).clients).toHaveLength(2);
  });

  it("parses the extractor's date formats", () => {
    expect(parseDate("2026-03-15", NOW)).toBe(new Date(2026, 2, 15).getTime());
    expect(parseDate("15/03/2026", NOW)).toBe(new Date(2026, 2, 15).getTime());
    expect(parseDate("Mar 15", NOW)).toBe(new Date(2026, 2, 15).getTime());
    expect(parseDate("nothing", NOW)).toBeNull();
  });

  it("groups sources, derives due dates and statuses, and flags the contradiction", () => {
    const { clients, unassigned } = buildClients([sow, notes, mail, other], EMPTY_META, NOW);
    expect(unassigned.map((r) => r.id)).toEqual(["other"]);
    expect(clients).toHaveLength(1);
    const c = clients[0]!;
    expect(c.sources).toHaveLength(3);
    expect(c.synthetic).toBe(true);
    expect(c.contradictions).toHaveLength(1);
    expect(c.counts).toMatchObject({ DISPUTED: 2, OVERDUE: 1, DUE_SOON: 1 });
    const overdue = c.commitments.find((x) => x.status === "OVERDUE")!;
    expect(overdue.dueQuote).toBe("November 10, 2026");
    // Every commitment quote is an exact substring of its cited line.
    for (const x of c.commitments) expect(x.context).toContain(x.quote);
    expect(c.nextDue?.dueQuote).toBe("November 22, 2026");
  });

  it("applies the user's decisions: resolution, done, reassignment", () => {
    const first = buildClients([sow, notes, mail], EMPTY_META, NOW).clients[0]!;
    const x = first.contradictions[0]!;
    const meta: RelationshipMeta = {
      ...EMPTY_META,
      resolutions: { [x.id]: { keep: x.b.id, note: "Moved in kickoff", atMs: NOW } },
      done: { [first.commitments.find((c) => c.status === "OVERDUE")!.id]: NOW },
      sourceClient: { mail: null },
    };
    const { clients, unassigned } = buildClients([sow, notes, mail], meta, NOW);
    const c = clients[0]!;
    expect(unassigned.map((r) => r.id)).toEqual(["mail"]);
    expect(c.counts).toMatchObject({ DISPUTED: 0, SUPERSEDED: 1, DONE: 1, OVERDUE: 0 });
    expect(c.commitments.find((k) => k.id === x.b.id)?.status).not.toBe("SUPERSEDED");
  });

  it("never resurrects a commitment span the user rejected", () => {
    const blocks = notes.blocks;
    const quote = "We will send the access request checklist by November 10, 2026";
    const start = blocks[3]!.text.indexOf(quote);
    const rejected = { ...notes, facts: [{ id: "f1", blockId: "notes-b3", kind: "COMMITMENT", quote, start, end: start + quote.length, engine: "RULE_BASED" as const, status: "REJECTED" as const }] };
    const c = buildClients([rejected], EMPTY_META, NOW).clients[0]!;
    expect(c.commitments.map((k) => k.blockId)).not.toContain("notes-b3");
  });

  it("stores relationship decisions encrypted in the vault meta store", async () => {
    const v = await Vault.open(`test-${crypto.randomUUID()}`);
    await v.putMeta("relationships", { ...EMPTY_META, clientNames: { lumenanalytics: "Lumen Analytics (renamed)" } });
    expect((await v.getMeta<RelationshipMeta>("relationships"))?.clientNames.lumenanalytics).toBe("Lumen Analytics (renamed)");
    expect(await v.getMeta("missing")).toBeNull();
  });
});
