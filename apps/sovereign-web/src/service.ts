import { sha256Hex } from "@altamira/schemas/canonical";
import { extractOnDevice, localModelState, type LocalExtraction } from "./adapters/firebase";
import { readDocx, readPdf, readText, sniffFormat, type DocFormat } from "./adapters/documents";
import { recognize } from "./adapters/ocr";
import type { Fact, SourceRecord, Vault } from "./adapters/vault";
import { classifyDocument, keyFields, validateModelLabel, type DocLabel, type DocType } from "./core/doctype";
import { ruleBasedExtract, validateModelFacts } from "./core/extraction";
import type { OcrBlock } from "./core/types";

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;

export type ImportOutcome =
  | { kind: "saved"; record: SourceRecord }
  | { kind: "duplicate"; id: string }
  | { kind: "rejected"; reasonCode: string };

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

/**
 * File → sniff format → local text (OCR for images and scanned PDF pages, text layer for PDFs,
 * raw text for DOCX/TXT) → local extraction + automatic document label → encrypted vault. No network.
 */
export async function importFile(
  vault: Vault, file: File, onProgress?: (msg: string) => void,
  onEnriched?: (record: SourceRecord | null, note: string) => void,
): Promise<ImportOutcome> {
  if (file.size > MAX_BYTES) return { kind: "rejected", reasonCode: "FILE_TOO_LARGE" };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const format = sniffFormat(bytes, file.name, file.type);
  if (!format) return { kind: "rejected", reasonCode: "UNSUPPORTED_TYPE" };
  if (format === "text" && bytes.byteLength > MAX_TEXT_BYTES) return { kind: "rejected", reasonCode: "FILE_TOO_LARGE" };
  const digest = hex(await crypto.subtle.digest("SHA-256", bytes));
  const dup = await vault.findByHash(digest);
  if (dup) return { kind: "duplicate", id: dup.id };

  let blocks: OcrBlock[]; let width = 0, height = 0, pageCount: number | undefined; const notes: string[] = [];
  try {
    if (format === "image") {
      const ocr = await recognize(file);
      if (ocr.width * ocr.height > 40_000_000) return { kind: "rejected", reasonCode: "TOO_MANY_PIXELS" };
      ({ blocks, width, height } = ocr);
    } else {
      const doc = format === "pdf" ? await readPdf(bytes, onProgress) : format === "docx" ? await readDocx(bytes) : readText(bytes);
      ({ blocks, width, height } = doc); notes.push(...doc.notes);
      if (format === "pdf") pageCount = doc.pageCount;
    }
  } catch (e) {
    const code = (e as { code?: string }).code;
    return { kind: "rejected", reasonCode: code ?? (format === "image" ? "OCR_FAILED" : `${format.toUpperCase()}_UNREADABLE`) };
  }
  if (blocks.length === 0 && format !== "image") return { kind: "rejected", reasonCode: "NO_TEXT_FOUND" };

  // Save first with instant rule-based facts; Gemini Nano refines in the background.
  const modelReady = (await localModelState()) === "available";
  const rules = analyse(blocks, null);
  notes.unshift(modelReady
    ? "Rule-based facts saved instantly; refining with Gemini Nano on this device…"
    : "On-device model unavailable; used rule-based extraction. Nothing was sent to the cloud.");
  const { facts, label } = rules;

  const record: SourceRecord = {
    id: crypto.randomUUID(), name: file.name || "pasted-file", mediaType: file.type || mediaTypeOf(format), sha256: digest,
    importedAtMs: Date.now(), width, height, blocks, facts, extractionNote: notes.join(" "), format, pageCount, label,
  };
  await vault.put(record, bytes);
  if (modelReady) enqueueEnrichment(vault, record.id, onEnriched);
  return { kind: "saved", record };
}

/**
 * Facts + label for a set of lines. `local` = on-device model result, or null for rules only.
 * Model output is accepted only through exact-quote validation; key fields stay rule-based spans.
 */
function analyse(blocks: OcrBlock[], local: Extract<LocalExtraction, { kind: "extracted" }> | null): { facts: Fact[]; label: DocLabel; notes: string[] } {
  const notes: string[] = [];
  let facts: Fact[]; let label: DocLabel | null = null;
  if (local) {
    const v = validateModelFacts(local.facts, blocks);
    facts = v.accepted.map((f) => ({ ...f, id: crypto.randomUUID(), engine: "ON_DEVICE", status: "DRAFT" }));
    label = validateModelLabel(local.documentType, local.typeEvidence, blocks);
    notes.push(`Refined by Gemini Nano (on-device) in ${local.latencyMs} ms.` + (v.rejected.length ? ` ${v.rejected.length} model fact(s) rejected: quote not found in source.` : "")
      + (local.linesSent < blocks.length ? ` Model saw the first ${local.linesSent} of ${blocks.length} lines; rules covered all of them.` : ""));
    if (local.documentType && !label) notes.push(`Model label "${local.documentType}" discarded: no exact supporting quote. Used rule-based label.`);
  } else {
    facts = ruleBasedExtract(blocks).map((f) => ({ ...f, id: crypto.randomUUID(), engine: "RULE_BASED", status: "DRAFT" }));
  }
  // A model "OTHER" never hides a type the rules can justify with evidence.
  if (!label || label.type === "OTHER") { const rules = classifyDocument(blocks); if (!label || rules.type !== "OTHER") label = rules; }
  // Type-specific key fields (total, due date, contract conditions) as exact rule-based spans.
  // Same span as a generic fact → the more specific kind wins (e.g. AMOUNT "$29.70" becomes TOTAL).
  const spanKey = (f: { blockId: string; start: number; end: number }) => `${f.blockId}:${f.start}:${f.end}`;
  const bySpan = new Map(facts.map((f, i) => [spanKey(f), i]));
  for (const k of keyFields(label.type, blocks)) {
    const i = bySpan.get(spanKey(k));
    // A rule-based fact refined by a key-field rule takes that rule's id; model facts keep no rule id.
    if (i !== undefined) { const f = facts[i]!; facts[i] = { ...f, kind: k.kind, ...(f.engine === "RULE_BASED" ? { ruleId: k.ruleId } : {}) }; continue; }
    bySpan.set(spanKey(k), facts.length);
    facts.push({ ...k, id: crypto.randomUUID(), engine: "RULE_BASED", status: "DRAFT" });
  }
  return { facts, label, notes };
}

// One on-device job at a time: Chrome's Prompt API is foreground-only and slow; parallel sessions just queue up anyway.
let queue: Promise<void> = Promise.resolve();

function enqueueEnrichment(vault: Vault, id: string, onEnriched?: (r: SourceRecord | null, note: string) => void): void {
  queue = queue.then(() => enrich(vault, id)).then(
    (r) => onEnriched?.(r.record, r.note),
    () => onEnriched?.(null, "On-device refinement failed; rule-based facts kept."),
  );
}

/**
 * Re-runs extraction with Gemini Nano and replaces the rule-based draft — but never overwrites the
 * user's work: if any fact was accepted/rejected or the label confirmed meanwhile, the update is skipped.
 */
export async function enrich(vault: Vault, id: string): Promise<{ record: SourceRecord | null; note: string }> {
  const before = (await vault.all()).find((r) => r.id === id);
  if (!before) return { record: null, note: "Source deleted before on-device refinement finished." };
  const local = await extractOnDevice(before.blocks);
  if (local.kind !== "extracted") return { record: before, note: `On-device refinement unavailable (${local.reasonCode}); rule-based facts kept.` };
  const current = (await vault.all()).find((r) => r.id === id);
  if (!current) return { record: null, note: "Source deleted before on-device refinement finished." };
  if (current.facts.some((f) => f.status !== "DRAFT") || current.label?.status === "CONFIRMED") {
    return { record: current, note: "You already reviewed this source; on-device suggestions were not applied." };
  }
  const { facts, label, notes } = analyse(current.blocks, local);
  const keep = (current.extractionNote ?? "").replace("Rule-based facts saved instantly; refining with Gemini Nano on this device…", "").trim();
  const updated: SourceRecord = { ...current, facts, label, extractionNote: [notes.join(" "), keep].filter(Boolean).join(" ") };
  await vault.put(updated);
  return { record: updated, note: notes[0] ?? "Refined on device." };
}

function mediaTypeOf(f: DocFormat): string {
  return f === "pdf" ? "application/pdf" : f === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : f === "text" ? "text/plain" : "application/octet-stream";
}

/** User confirms or changes the automatic label. The user's choice is recorded as such (engine USER). */
export function relabel(record: SourceRecord, type: DocType): SourceRecord {
  const cur = record.label;
  const label: DocLabel = cur && cur.type === type
    ? { ...cur, status: "CONFIRMED" }
    : { type, engine: "USER", status: "CONFIRMED", confidence: "high", evidence: [] };
  return { ...record, label };
}

export const shortHash = (h: string) => h.slice(0, 12) + "…";
export { sha256Hex };
