/**
 * Encrypted local vault. IndexedDB stores only AES-GCM ciphertext for sources,
 * images, OCR text and facts. The key is a NON-EXTRACTABLE WebCrypto key held in IndexedDB:
 * page scripts can use it but cannot read its bytes. The disclosure log stores hashes only.
 * Residual risk: anyone who can run script in this origin can decrypt; this protects against
 * casual disk/backup inspection, not a compromised browser profile.
 */
import type { DocLabel } from "../core/doctype";
import type { EngineSource, OcrBlock } from "../core/types";

/** `ruleId`: the deterministic rule (rules.ts) that matched, for RULE_BASED facts only. Absent on older records. */
export interface Fact { id: string; blockId: string; kind: string; quote: string; start: number; end: number; engine: EngineSource; status: "DRAFT" | "ACCEPTED" | "REJECTED"; ruleId?: string }
export interface SourceRecord {
  id: string; name: string; mediaType: string; sha256: string; importedAtMs: number;
  width: number; height: number; blocks: OcrBlock[]; facts: Fact[]; extractionNote?: string;
  /** Absent on records imported before document support → "image". */
  format?: "image" | "pdf" | "docx" | "text";
  pageCount?: number;
  /** Automatic document type (receipt, contract…) with evidence spans; user can confirm or change it. */
  label?: DocLabel;
}
export interface DisclosureLog { requestId: string; purpose: string; payloadHash: string; excerptCount: number; state: string; atMs: number }

const DB = "sovereign-vault"; const VERSION = 2;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
function done(tx: IDBTransaction): Promise<void> {
  return new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
}

export class Vault {
  private constructor(private db: IDBDatabase, private key: CryptoKey) {}

  static async open(name = DB): Promise<Vault> {
    const open = indexedDB.open(name, VERSION);
    open.onupgradeneeded = () => {
      const db = open.result;
      // Guarded: v1 → v2 only adds "meta" (encrypted user-state such as client assignments).
      const ensure = (name: string, opts?: IDBObjectStoreParameters) => { if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, opts); };
      ensure("keys");
      ensure("records", { keyPath: "id" });
      ensure("images", { keyPath: "id" });
      ensure("disclosures", { keyPath: "requestId" });
      ensure("meta", { keyPath: "id" });
    };
    const db = await req(open);
    let key = await req(db.transaction("keys").objectStore("keys").get("vault") as IDBRequest<CryptoKey | undefined>);
    if (!key) {
      key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      const tx = db.transaction("keys", "readwrite"); tx.objectStore("keys").put(key, "vault"); await done(tx);
    }
    return new Vault(db, key);
  }

  private async seal(data: Uint8Array<ArrayBuffer>): Promise<{ iv: Uint8Array; ct: ArrayBuffer }> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    return { iv, ct: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.key, data) };
  }
  private async open(box: { iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer }): Promise<Uint8Array> {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: box.iv }, this.key, box.ct));
  }

  async put(rec: SourceRecord, image?: Uint8Array<ArrayBuffer>): Promise<void> {
    const recBox = await this.seal(new TextEncoder().encode(JSON.stringify(rec)));
    const imgBox = image ? await this.seal(image) : null;
    const tx = this.db.transaction(["records", "images"], "readwrite");
    tx.objectStore("records").put({ id: rec.id, ...recBox });
    if (imgBox) tx.objectStore("images").put({ id: rec.id, ...imgBox });
    await done(tx);
  }

  async all(): Promise<SourceRecord[]> {
    const rows = await req(this.db.transaction("records").objectStore("records").getAll()) as Array<{ id: string; iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer }>;
    const out = await Promise.all(rows.map(async (r) => JSON.parse(new TextDecoder().decode(await this.open(r))) as SourceRecord));
    return out.sort((a, b) => b.importedAtMs - a.importedAtMs);
  }

  async image(id: string): Promise<Uint8Array | null> {
    const row = await req(this.db.transaction("images").objectStore("images").get(id)) as { iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer } | undefined;
    return row ? this.open(row) : null;
  }

  async findByHash(sha256: string): Promise<SourceRecord | undefined> {
    return (await this.all()).find((r) => r.sha256 === sha256);
  }

  /** Deletes the ciphertext of the record and image; returns true when verified gone. */
  async delete(id: string): Promise<boolean> {
    const tx = this.db.transaction(["records", "images"], "readwrite");
    tx.objectStore("records").delete(id); tx.objectStore("images").delete(id);
    await done(tx);
    const left = await req(this.db.transaction("records").objectStore("records").count(id));
    const leftImg = await req(this.db.transaction("images").objectStore("images").count(id));
    return left === 0 && leftImg === 0;
  }

  async logDisclosure(d: DisclosureLog): Promise<void> {
    const tx = this.db.transaction("disclosures", "readwrite"); tx.objectStore("disclosures").put(d); await done(tx);
  }
  async disclosures(): Promise<DisclosureLog[]> {
    const all = await req(this.db.transaction("disclosures").objectStore("disclosures").getAll()) as DisclosureLog[];
    return all.sort((a, b) => b.atMs - a.atMs);
  }

  /** Encrypted JSON user-state (e.g. client assignments, commitment status). Ciphertext only on disk. */
  async getMeta<T>(id: string): Promise<T | null> {
    const row = await req(this.db.transaction("meta").objectStore("meta").get(id)) as { iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer } | undefined;
    return row ? JSON.parse(new TextDecoder().decode(await this.open(row))) as T : null;
  }
  async putMeta(id: string, value: unknown): Promise<void> {
    const box = await this.seal(new TextEncoder().encode(JSON.stringify(value)));
    const tx = this.db.transaction("meta", "readwrite"); tx.objectStore("meta").put({ id, ...box }); await done(tx);
  }

  /** Raw stored rows — used by tests to prove nothing is stored in plaintext. */
  async rawRows(): Promise<unknown[]> {
    return req(this.db.transaction("records").objectStore("records").getAll());
  }
}
