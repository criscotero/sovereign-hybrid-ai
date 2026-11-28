import type { SourceRecord } from "./vault";

export interface Hit { sourceId: string; blockId: string; text: string; score: number }

/** In-memory search over decrypted records (nothing plaintext is persisted). Prefix-token AND match. */
export function search(records: SourceRecord[], query: string, limit = 50): Hit[] {
  const tokens = [...query.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)].map((m) => m[0]).slice(0, 8);
  if (!tokens.length) return [];
  const hits: Hit[] = [];
  for (const r of records) for (const b of r.blocks) {
    const words = [...b.text.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)].map((m) => m[0]);
    const ok = tokens.every((t) => words.some((w) => w.startsWith(t)));
    if (ok) hits.push({ sourceId: r.id, blockId: b.id, text: b.text, score: tokens.length });
  }
  return hits.slice(0, limit);
}
