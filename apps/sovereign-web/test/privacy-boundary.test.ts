import { sha256Hex } from "@altamira/schemas/canonical";
import { beforeEach, describe, expect, it } from "vitest";
import { ConsentLedger } from "../src/core/consent";
import { buildDisclosure, packetFrom, type DisclosurePacket } from "../src/core/disclosure";
import { ApprovedCloudGateway, type CloudModelClient } from "../src/core/gateway";
import { isAllowed, requiredMode, type AiTask } from "../src/core/policy";
import type { EngineSource } from "../src/core/types";

/** Same cases as Kotlin PrivacyBoundaryTest (T-07..T-10, T-15, AT-011..AT-015). */
class RecordingClient implements CloudModelClient {
  sent: string[] = []; fail = false; source: EngineSource = "IN_CLOUD";
  async generate(body: string) {
    this.sent.push(body);
    if (this.fail) throw new Error("simulated outage");
    return { text: "ok [S01]", reportedSource: this.source };
  }
}

describe("ApprovedCloudGateway", () => {
  let now: number; let ledger: ConsentLedger; let client: RecordingClient; let online: boolean; let gateway: ApprovedCloudGateway;
  const texts = [
    "Ana Ruiz (ana.ruiz@example.com, +57 300 555 0101) was told: we will refund 129.00 USD within 15 days.",
    "Card 4111 1111 1111 1111 was charged on 2026-10-01.",
  ];
  const packet = (id = "req-1"): DisclosurePacket => buildDisclosure({
    requestId: id, purpose: "Compare refund promises", task: "Summarise commitments; cite aliases.",
    selectedTexts: texts, userTerms: new Map([["Ana Ruiz", "PERSON_NAME"]]), nowMs: now,
  }).packet;
  beforeEach(() => {
    now = 1_000_000; let n = 0;
    ledger = new ConsentLedger(() => now, () => `rcpt-${++n}`);
    client = new RecordingClient(); online = true;
    gateway = new ApprovedCloudGateway(ledger, client, () => online);
  });

  it("sends nothing without approval", async () => {
    const p = packet(); ledger.recordPreview(p);
    expect(await gateway.execute(p, null)).toEqual({ kind: "blocked", reasonCode: "NO_APPROVAL" });
    expect(client.sent).toEqual([]);
  });

  it("sends the approved packet verbatim, exactly once", async () => {
    const p = packet(); ledger.recordPreview(p); const r = ledger.approve(p);
    expect((await gateway.execute(p, r)).kind).toBe("answered");
    expect(client.sent).toEqual([p.canonicalPayload]);
    expect(sha256Hex(client.sent[0]!)).toBe(p.payloadHash);
    expect(await gateway.execute(p, r)).toEqual({ kind: "blocked", reasonCode: "APPROVAL_ALREADY_USED" });
    expect(client.sent).toHaveLength(1);
  });

  it("never leaks detected identifiers", async () => {
    const p = packet(); ledger.recordPreview(p); await gateway.execute(p, ledger.approve(p));
    const body = client.sent[0]!;
    for (const leak of ["ana.ruiz@example.com", "Ana Ruiz", "300 555 0101", "4111 1111 1111 1111"]) expect(body).not.toContain(leak);
    for (const ph of ["[EMAIL_1]", "[PERSON_1]", "[PHONE_1]", "[CARD_1]"]) expect(body).toContain(ph);
  });

  it("denies a payload changed after approval", async () => {
    const p = packet(); ledger.recordPreview(p); const r = ledger.approve(p);
    const tampered = packetFrom({ ...p, task: p.task + " Also include the full vault." });
    expect(await gateway.execute(tampered, r)).toEqual({ kind: "blocked", reasonCode: "PAYLOAD_CHANGED_AFTER_APPROVAL" });
    expect(client.sent).toEqual([]);
  });

  it("detects a packet whose body no longer matches its hash", async () => {
    const p = packet(); ledger.recordPreview(p); const r = ledger.approve(p);
    const forged = { ...p, canonicalPayload: p.canonicalPayload.replace("[EMAIL_1]", "ana.ruiz@example.com") };
    expect(await gateway.execute(forged, r)).toEqual({ kind: "blocked", reasonCode: "PACKET_INTEGRITY" });
    expect(client.sent).toEqual([]);
  });

  it("denies expired, foreign and revoked approvals", async () => {
    const a = packet("req-a"); const b = packet("req-b"); ledger.recordPreview(a); ledger.recordPreview(b);
    expect(await gateway.execute(b, ledger.approve(a))).toEqual({ kind: "blocked", reasonCode: "APPROVAL_FOR_OTHER_REQUEST" });
    const r = ledger.approve(b); ledger.revoke(r.receiptId);
    expect(await gateway.execute(b, r)).toEqual({ kind: "blocked", reasonCode: "UNKNOWN_OR_REVOKED_APPROVAL" });
    const r2 = ledger.approve(b); now += 10 * 60_000;
    expect(await gateway.execute(b, r2)).toEqual({ kind: "blocked", reasonCode: "APPROVAL_EXPIRED" });
    expect(client.sent).toEqual([]);
  });

  it("cannot approve an unpreviewed packet", () => {
    expect(() => ledger.approve(packet())).toThrow(/previewed/);
  });

  it("blocks offline without consuming the approval, and never retries failures", async () => {
    const p = packet(); ledger.recordPreview(p); const r = ledger.approve(p);
    online = false;
    expect(await gateway.execute(p, r)).toEqual({ kind: "blocked", reasonCode: "OFFLINE" });
    online = true; client.fail = true;
    expect((await gateway.execute(p, r)).kind).toBe("failed");
    expect(await gateway.execute(p, r)).toEqual({ kind: "blocked", reasonCode: "APPROVAL_ALREADY_USED" });
    expect(client.sent).toHaveLength(1);
  });

  it("rejects replies not reported as cloud inference", async () => {
    client.source = "ON_DEVICE";
    const p = packet(); ledger.recordPreview(p);
    expect(await gateway.execute(p, ledger.approve(p))).toEqual({ kind: "failed", reasonCode: "UNEXPECTED_INFERENCE_SOURCE" });
  });
});

describe("inference policy", () => {
  it("never allows PREFER_* modes and keeps local extraction on-device", () => {
    expect(requiredMode("LOCAL_FACT_EXTRACTION")).toBe("only_on_device");
    for (const t of ["LOCAL_FACT_EXTRACTION", "APPROVED_CLOUD_SYNTHESIS"] as AiTask[]) {
      expect(isAllowed(t, "prefer_on_device")).toBe(false);
      expect(isAllowed(t, "prefer_in_cloud")).toBe(false);
    }
    expect(isAllowed("LOCAL_FACT_EXTRACTION", "only_in_cloud")).toBe(false);
  });
});
