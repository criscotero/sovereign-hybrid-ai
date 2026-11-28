import type { DisclosurePacket } from "./disclosure";

/** One-time, short-lived authorization bound to an exact payload hash and purpose. */
export interface ConsentReceipt {
  readonly receiptId: string; readonly requestId: string; readonly payloadHash: string;
  readonly purpose: string; readonly approvedAtMs: number; readonly expiresAtMs: number;
}
export type ConsentCheck = { ok: true } | { ok: false; reasonCode: string };

export class ConsentLedger {
  private previewed = new Map<string, string>();
  private receipts = new Map<string, ConsentReceipt>();
  private consumed = new Set<string>();
  constructor(private readonly clock: () => number, private readonly newId: () => string = () => crypto.randomUUID()) {}

  recordPreview(p: DisclosurePacket): void { this.previewed.set(p.requestId, p.payloadHash); }

  approve(p: DisclosurePacket): ConsentReceipt {
    if (this.previewed.get(p.requestId) !== p.payloadHash) throw new Error("packet must be previewed exactly before approval");
    const now = this.clock();
    if (now >= p.expiresAtMs) throw new Error("packet expired");
    const r: ConsentReceipt = Object.freeze({
      receiptId: this.newId(), requestId: p.requestId, payloadHash: p.payloadHash,
      purpose: p.purpose, approvedAtMs: now, expiresAtMs: p.expiresAtMs,
    });
    this.receipts.set(r.receiptId, r);
    return r;
  }

  revoke(receiptId: string): void { this.receipts.delete(receiptId); }

  /** Checks and, if authorized, CONSUMES the receipt (single use). */
  authorizeAndConsume(p: DisclosurePacket, r: ConsentReceipt | null | undefined): ConsentCheck {
    if (!r) return { ok: false, reasonCode: "NO_APPROVAL" };
    const stored = this.receipts.get(r.receiptId);
    if (!stored) return { ok: false, reasonCode: "UNKNOWN_OR_REVOKED_APPROVAL" };
    if (!sameReceipt(stored, r)) return { ok: false, reasonCode: "TAMPERED_APPROVAL" };
    if (this.consumed.has(r.receiptId)) return { ok: false, reasonCode: "APPROVAL_ALREADY_USED" };
    if (r.requestId !== p.requestId) return { ok: false, reasonCode: "APPROVAL_FOR_OTHER_REQUEST" };
    if (r.payloadHash !== p.payloadHash) return { ok: false, reasonCode: "PAYLOAD_CHANGED_AFTER_APPROVAL" };
    if (r.purpose !== p.purpose) return { ok: false, reasonCode: "PURPOSE_CHANGED" };
    if (this.clock() >= r.expiresAtMs) return { ok: false, reasonCode: "APPROVAL_EXPIRED" };
    this.consumed.add(r.receiptId);
    return { ok: true };
  }
}

const sameReceipt = (a: ConsentReceipt, b: ConsentReceipt) =>
  a.receiptId === b.receiptId && a.requestId === b.requestId && a.payloadHash === b.payloadHash &&
  a.purpose === b.purpose && a.approvedAtMs === b.approvedAtMs && a.expiresAtMs === b.expiresAtMs;
