import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { search } from "../src/adapters/search";
import { Vault, type SourceRecord } from "../src/adapters/vault";

const rec = (id: string, text: string): SourceRecord => ({
  id, name: `${id}.png`, mediaType: "image/png", sha256: id.padEnd(64, "0"), importedAtMs: Date.now(), width: 10, height: 10,
  blocks: [{ id: `${id}-b1`, text, bounds: null, order: 0 }], facts: [],
});

describe("encrypted vault", () => {
  it("stores only ciphertext, round-trips, searches and deletes with verification", async () => {
    const v = await Vault.open(`test-${crypto.randomUUID()}`);
    await v.put(rec("s1", "We will refund 129.00 USD within 15 days"), new TextEncoder().encode("PNGDATA"));
    await v.put(rec("s2", "Your order shipped"));
    const raw = JSON.stringify(await v.rawRows(), (_k, val) => (val instanceof ArrayBuffer ? `[${val.byteLength} bytes]` : val));
    expect(raw).not.toContain("refund");
    const all = await v.all();
    expect(all.map((r) => r.id).sort()).toEqual(["s1", "s2"]);
    expect(new TextDecoder().decode((await v.image("s1"))!)).toBe("PNGDATA");
    expect(search(all, "refu 129").map((h) => h.sourceId)).toEqual(["s1"]);
    expect(await v.delete("s1")).toBe(true);
    expect(search(await v.all(), "refund")).toEqual([]);
    expect(await v.image("s1")).toBeNull();
  });
});

describe("vault schema upgrade", () => {
  it("opens a v1 vault (no meta store) without losing records", async () => {
    const name = `test-${crypto.randomUUID()}`;
    await new Promise<void>((res, rej) => {
      const o = indexedDB.open(name, 1);
      o.onupgradeneeded = () => { const db = o.result; db.createObjectStore("keys"); db.createObjectStore("records", { keyPath: "id" }); db.createObjectStore("images", { keyPath: "id" }); db.createObjectStore("disclosures", { keyPath: "requestId" }); };
      o.onsuccess = () => { o.result.close(); res(); }; o.onerror = () => rej(o.error);
    });
    const v = await Vault.open(name);
    await v.put(rec("s1", "kept"));
    await v.putMeta("relationships", { ok: true });
    expect((await v.all()).map((r) => r.id)).toEqual(["s1"]);
    expect(await v.getMeta("relationships")).toEqual({ ok: true });
  });
});
