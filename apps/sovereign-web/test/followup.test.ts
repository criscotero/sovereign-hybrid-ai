import { describe, expect, it } from "vitest";
import type { SourceRecord } from "../src/adapters/vault";
import { ConsentLedger } from "../src/core/consent";
import { followUpDisclosure, localFollowUp, missingMarkers, preselected, readCloudDraft, selectable, unsupportedDates } from "../src/core/followup";
import { ApprovedCloudGateway, type CloudModelClient } from "../src/core/gateway";
import { buildClients, EMPTY_META, startOfDay } from "../src/core/relationships";

const NOW = new Date(2026, 10, 18, 10).getTime();
const TODAY = startOfDay(NOW);
const rec = (id: string, lines: string[]): SourceRecord => ({
  id, name: `synthetic-${id}.txt`, mediaType: "text/plain", sha256: id.padEnd(64, "0"), importedAtMs: NOW, width: 0, height: 0,
  blocks: lines.map((text, i) => ({ id: `${id}-b${i}`, text, bounds: null, order: i })), facts: [], format: "text",
});
const sow = rec("sow", ["Client: Lumen Analytics", "Deliverable 1: The Phase 1 data audit report will be delivered by November 30, 2026."]);
const notes = rec("notes", ["Client: Lumen Analytics", "- We will deliver the Phase 1 data audit report by December 14, 2026.",
  "- We will send the access request checklist by November 10, 2026.", "- Dana Ruiz said we will share the dashboard mockups."]);
const mail = rec("mail", ["From: Dana Ruiz <dana@lumen-analytics.example>", "As agreed, we will review the prototype by November 22, 2026."]);
const client = () => buildClients([sow, notes, mail], EMPTY_META, NOW).clients[0]!;

describe("follow-up draft", () => {
  it("local template quotes each commitment verbatim and marks what the sources don't say", () => {
    const c = client();
    const items = c.commitments.filter(selectable);
    const d = localFollowUp({ clientName: c.name, items, contradictions: c.contradictions, tone: "formal", todayMs: TODAY });
    for (const x of items) expect(d.text).toContain(x.quote.replace(/[.;,\s]+$/, ""));
    // The contradiction is one "please confirm" point citing both sources, never a silent pick.
    const pair = d.points.find((p) => p.citations.length === 2)!;
    expect(pair.text).toMatch(/Dates don’t match/);
    expect(pair.text).toContain("[missing: confirmed date]");
    // Undated commitment → marker, not an invented date; overdue → asks for status.
    expect(d.text).toContain("[missing: delivery date]");
    expect(d.text).toContain("[missing: current status or new date]");
    expect(missingMarkers(d.text)).toEqual(expect.arrayContaining(["recipient name", "your name"]));
    // Every point is backed by at least one citation, and the overdue item comes first.
    expect(d.points.every((p) => p.citations.length > 0)).toBe(true);
    expect(d.points[0]!.text).toMatch(/was due November 10, 2026/);
    // No date appears in the draft that isn't in the sources.
    expect(unsupportedDates(d.text, [sow, notes, mail].flatMap((r) => r.blocks.map((b) => b.text)), TODAY, NOW)).toEqual([]);
  });

  it("preselects only what needs attention; done and superseded are never offered", () => {
    const c0 = client();
    const x = c0.contradictions[0]!;
    const c = buildClients([sow, notes, mail], { ...EMPTY_META, resolutions: { [x.id]: { keep: x.b.id, note: "", atMs: NOW } } }, NOW).clients[0]!;
    const offered = c.commitments.filter(selectable);
    expect(offered.some((k) => k.id === x.a.id)).toBe(false);
    expect(c.commitments.filter(preselected).map((k) => k.status).sort()).toEqual(["DUE_SOON", "OVERDUE"]);
  });

  it("builds a redacted disclosure of the selected lines only, with names hidden", () => {
    const c = client();
    const items = c.commitments.filter(preselected);
    const req = followUpDisclosure({ items, contradictions: c.contradictions, tone: "friendly", todayMs: TODAY, names: ["Dana Ruiz"], nowMs: NOW, requestId: "r1" });
    expect(req.packet.excerpts.length).toBe(new Set(items.map((k) => k.context)).size);
    expect(req.packet.canonicalPayload).not.toMatch(/dashboard mockups/); // unselected line stays home
    expect(req.packet.task).toMatch(/\[missing: recipient name\]/);
    expect([...req.aliasItems.values()].flat().length).toBe(items.length);
  });

  it("goes through the single-use approval gateway and checks the reply on device", async () => {
    const c = client();
    const items = c.commitments.filter(preselected);
    const req = followUpDisclosure({ items, contradictions: c.contradictions, tone: "formal", todayMs: TODAY, names: [], nowMs: NOW, requestId: "r2" });
    const s01 = req.packet.excerpts[0]!.text;
    const reply = JSON.stringify({
      answer: "Hello [missing: recipient name], the checklist was due November 10, 2026. We can deliver on January 5, 2027. [PERSON_9]",
      claims: [{ text: "Checklist due Nov 10", aliases: ["S01"], quote: s01.slice(2, 30) }, { text: "Invented", aliases: ["S99"] }],
      insufficientEvidence: false,
    });
    let sent = "";
    const fake: CloudModelClient = { async generate(body) { sent = body; return { text: reply, reportedSource: "IN_CLOUD" }; } };
    const ledger = new ConsentLedger(() => NOW);
    const gw = new ApprovedCloudGateway(ledger, fake, () => true);
    // Without preview + approval nothing is sent.
    expect(await gw.execute(req.packet, null)).toMatchObject({ kind: "blocked", reasonCode: "NO_APPROVAL" });
    expect(sent).toBe("");
    ledger.recordPreview(req.packet);
    const receipt = ledger.approve(req.packet);
    const r = await gw.execute(req.packet, receipt);
    expect(r.kind).toBe("answered");
    expect(sent).toBe(req.packet.canonicalPayload);
    // Single use: the same approval can't send again.
    expect(await gw.execute(req.packet, receipt)).toMatchObject({ kind: "blocked", reasonCode: "APPROVAL_ALREADY_USED" });

    const d = readCloudDraft((r as { text: string }).text, req, TODAY, NOW)!;
    expect(d.unsupportedDates).toEqual(["January 5, 2027"]);
    expect(d.claims.map((k) => k.label)).toEqual(["SUPPORTED_QUOTE", "UNSUPPORTED"]);
    expect(missingMarkers(d.text)).toEqual(["recipient name"]);
    expect(readCloudDraft("not json", req, TODAY, NOW)).toBeNull();
  });

  it("restores hidden names on device only", async () => {
    const c = client();
    const items = c.commitments.filter((k) => k.context.includes("Dana Ruiz"));
    expect(items).toHaveLength(1);
    const req = followUpDisclosure({ items, contradictions: [], tone: "formal", todayMs: TODAY, names: ["Dana Ruiz"], nowMs: NOW });
    expect(req.packet.canonicalPayload).not.toContain("Dana");
    const alias = [...req.localAliases.keys()][0]!;
    const d = readCloudDraft(JSON.stringify({ answer: `Hi ${alias}, [missing: delivery date]`, claims: [], insufficientEvidence: false }), req, TODAY, NOW)!;
    expect(d.text).toBe("Hi Dana Ruiz, [missing: delivery date]");
    expect(d.restored).toEqual([alias]);
  });
});
