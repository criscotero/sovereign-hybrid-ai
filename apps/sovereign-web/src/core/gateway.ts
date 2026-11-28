import { sha256Hex } from "@altamira/schemas/canonical";
import type { ConsentLedger, ConsentReceipt } from "./consent";
import type { DisclosurePacket } from "./disclosure";
import type { EngineSource } from "./types";

/** Transport to the cloud model. Production: Firebase AI Logic ONLY_IN_CLOUD, body sent verbatim. */
export interface CloudModelClient { generate(canonicalBody: string): Promise<{ text: string; reportedSource: EngineSource }> }

export type CloudResult =
  | { kind: "answered"; text: string; sentPayloadHash: string }
  | { kind: "blocked"; reasonCode: string }
  | { kind: "failed"; reasonCode: string };

/**
 * The single choke point through which vault-derived data may leave the device.
 * Fails closed; consumes the approval before sending; never retries.
 */
export class ApprovedCloudGateway {
  constructor(private ledger: ConsentLedger, private client: CloudModelClient, private isOnline: () => boolean) {}

  async execute(p: DisclosurePacket, r: ConsentReceipt | null | undefined): Promise<CloudResult> {
    if (!this.isOnline()) return { kind: "blocked", reasonCode: "OFFLINE" };
    if (sha256Hex(p.canonicalPayload) !== p.payloadHash) return { kind: "blocked", reasonCode: "PACKET_INTEGRITY" };
    const c = this.ledger.authorizeAndConsume(p, r);
    if (!c.ok) return { kind: "blocked", reasonCode: c.reasonCode };
    try {
      const reply = await this.client.generate(p.canonicalPayload);
      if (reply.reportedSource !== "IN_CLOUD") return { kind: "failed", reasonCode: "UNEXPECTED_INFERENCE_SOURCE" };
      return { kind: "answered", text: reply.text, sentPayloadHash: p.payloadHash };
    } catch (e) {
      // SDK error codes only (e.g. "AI/fetch-error"); never the message, which could echo payload text.
      const code = typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : (e as Error)?.name;
      return { kind: "failed", reasonCode: `CLOUD_ERROR_${String(code ?? "UNKNOWN").toUpperCase().replace(/[^A-Z0-9]+/g, "_").slice(0, 60)}` };
    }
  }
}
