import { sha256Hex } from "./canonical.js";

/**
 * Cross-record integrity rules that JSON Schema cannot express.
 * The rule codes are part of the contract: the Kotlin implementation
 * (apps/sovereign-android/core) must report the same codes for the same
 * conformance fixtures in fixtures/conformance/.
 */
export type IntegrityCode =
  | "REF_MISSING_SOURCE"
  | "REF_MISSING_FRAGMENT"
  | "REF_MISSING_SPAN"
  | "SOURCE_TOMBSTONED"
  | "SOURCE_VERSION_MISMATCH"
  | "SPAN_RANGE_INVALID"
  | "SPAN_QUOTE_MISMATCH"
  | "SPAN_QUOTE_HASH_MISMATCH"
  | "SPAN_FRAGMENT_SOURCE_MISMATCH"
  | "CLAIM_EVIDENCE_REQUIRED"
  | "SCOPE_MISMATCH"
  | "LINK_REF_MISSING";

export interface IntegrityIssue {
  code: IntegrityCode;
  objectId: string;
}

interface Scope { kind: string; id: string }
interface Source { sourceId: string; scope: Scope; version: number; status: string }
interface Fragment { fragmentId: string; sourceId: string; sourceVersion: number; text: string }
interface Span {
  spanId: string; sourceId: string; sourceVersion: number; fragmentId: string;
  range: { start: number; end: number }; quote: string; quoteHash: string;
}
interface EvidenceRef { sourceId: string; sourceVersion: number; spanId: string }
interface Claim { claimId: string; scope: Scope; kind: string; evidence: EvidenceRef[] }
interface Link { linkId: string; fromId: string; toId: string }

export interface Bundle {
  sources?: Source[];
  fragments?: Fragment[];
  spans?: Span[];
  claims?: Claim[];
  links?: Link[];
}

const DIRECT_KINDS = new Set(["quoted_fact", "extracted_statement", "third_party_assertion"]);

export function checkIntegrity(bundle: Bundle): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  const add = (code: IntegrityCode, objectId: string) => issues.push({ code, objectId });
  const sources = new Map((bundle.sources ?? []).map((s) => [s.sourceId, s]));
  const fragments = new Map((bundle.fragments ?? []).map((f) => [f.fragmentId, f]));
  const spans = new Map((bundle.spans ?? []).map((s) => [s.spanId, s]));

  const checkSourceRef = (sourceId: string, version: number, objectId: string): Source | undefined => {
    const src = sources.get(sourceId);
    if (!src) { add("REF_MISSING_SOURCE", objectId); return undefined; }
    if (src.status === "tombstoned") { add("SOURCE_TOMBSTONED", objectId); return undefined; }
    if (src.version !== version) add("SOURCE_VERSION_MISMATCH", objectId);
    return src;
  };

  for (const f of bundle.fragments ?? []) checkSourceRef(f.sourceId, f.sourceVersion, f.fragmentId);

  for (const s of bundle.spans ?? []) {
    checkSourceRef(s.sourceId, s.sourceVersion, s.spanId);
    const frag = fragments.get(s.fragmentId);
    if (!frag) { add("REF_MISSING_FRAGMENT", s.spanId); continue; }
    if (frag.sourceId !== s.sourceId || frag.sourceVersion !== s.sourceVersion) {
      add("SPAN_FRAGMENT_SOURCE_MISMATCH", s.spanId);
    }
    const { start, end } = s.range;
    if (start >= end || end > frag.text.length) { add("SPAN_RANGE_INVALID", s.spanId); continue; }
    if (frag.text.slice(start, end) !== s.quote) add("SPAN_QUOTE_MISMATCH", s.spanId);
    if (sha256Hex(s.quote) !== s.quoteHash) add("SPAN_QUOTE_HASH_MISMATCH", s.spanId);
  }

  for (const c of bundle.claims ?? []) {
    if (DIRECT_KINDS.has(c.kind) && c.evidence.length === 0) add("CLAIM_EVIDENCE_REQUIRED", c.claimId);
    for (const ev of c.evidence) {
      const span = spans.get(ev.spanId);
      if (!span) { add("REF_MISSING_SPAN", c.claimId); continue; }
      const src = checkSourceRef(ev.sourceId, ev.sourceVersion, c.claimId);
      if (span.sourceId !== ev.sourceId) add("SPAN_FRAGMENT_SOURCE_MISMATCH", c.claimId);
      if (src && (src.scope.kind !== c.scope.kind || src.scope.id !== c.scope.id)) add("SCOPE_MISMATCH", c.claimId);
    }
  }

  const known = new Set<string>([
    ...sources.keys(), ...fragments.keys(), ...spans.keys(),
    ...(bundle.claims ?? []).map((c) => c.claimId),
  ]);
  for (const l of bundle.links ?? []) {
    if (!known.has(l.fromId) || !known.has(l.toId)) add("LINK_REF_MISSING", l.linkId);
  }
  return issues;
}
