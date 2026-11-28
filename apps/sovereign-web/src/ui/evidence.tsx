import type { ReactNode } from "react";
import type { Citation, Commitment, CommitmentStatus, Contradiction } from "../core/relationships";
import type { DisclosurePacket } from "../core/disclosure";
import type { EngineSource } from "../core/types";
import { Badge, Button, Callout, Card, CardHeader, cx, type Tone } from "./components";
import { Icon, type IconName } from "./icons";

// Shared evidence components: citations, engine badges and the approval sheet.

const ROUTE: Record<EngineSource, { icon: IconName; label: string; title: string }> = {
  ON_DEVICE: { icon: "cpu", label: "On device", title: "Produced by Gemini Nano on this device (reported by the SDK)" },
  IN_CLOUD: { icon: "cloud", label: "In cloud", title: "Produced in the cloud after your approval (reported by the SDK)" },
  RULE_BASED: { icon: "key", label: "Rule-based", title: "Deterministic local rules, no AI model" },
  UNAVAILABLE: { icon: "x", label: "Unavailable", title: "No engine produced this" },
};

/** Shows only the engine the record says produced the item; never inferred. */
export function RouteBadge({ engine }: { engine: EngineSource }) {
  const r = ROUTE[engine];
  return <span title={r.title}><Badge icon={r.icon}>{r.label}</Badge></span>;
}

export const COMMITMENT_STATUS: Record<CommitmentStatus, { tone: Tone; icon?: IconName; label: string }> = {
  OVERDUE: { tone: "bad", icon: "alert", label: "Overdue" },
  DISPUTED: { tone: "warn", icon: "alert", label: "Disputed" },
  DUE_SOON: { tone: "info", icon: "info", label: "Due soon" },
  OPEN: { tone: "neutral", label: "Open" },
  DONE: { tone: "good", icon: "check", label: "Done" },
  SUPERSEDED: { tone: "neutral", icon: "x", label: "Superseded" },
};

export function StatusBadge({ status }: { status: CommitmentStatus }) {
  const s = COMMITMENT_STATUS[status];
  return <Badge tone={s.tone} icon={s.icon}>{s.label}</Badge>;
}

/** "file.txt · line 4" — opens the original with the line highlighted. */
export function CitationChip({ citation, line, onOpen }: { citation: Citation; line?: number; onOpen: (c: Citation) => void }) {
  return (
    <button type="button" className="cite-chip" onClick={() => onOpen(citation)} title={`Open “${citation.sourceName}” at the quoted text`}>
      <Icon name="file" size={13} />
      <span className="cite-name">{citation.sourceName.replace(/^synthetic-/, "")}</span>
      {citation.page ? <span className="cite-loc">p.{citation.page}</span> : line !== undefined ? <span className="cite-loc">line {line}</span> : null}
    </button>
  );
}

/** Line text with the exact quoted span emphasised; falls back to the plain line. */
export function QuotedLine({ context, quote }: { context: string; quote: string }) {
  const i = context.indexOf(quote);
  if (i < 0) return <span>“{quote}”</span>;
  return <span>{context.slice(0, i)}<mark className="quote-mark">{quote}</mark>{context.slice(i + quote.length)}</span>;
}

export const fmtDay = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function dueText(c: Commitment, todayMs: number): string {
  if (c.dueMs === null) return "No date in source";
  const days = Math.round((c.dueMs - todayMs) / 86_400_000);
  const rel = days === 0 ? "today" : days > 0 ? `in ${days} day${days === 1 ? "" : "s"}` : `${-days} day${days === -1 ? "" : "s"} ago`;
  return `Due ${fmtDay(c.dueMs)} · ${rel}`;
}

export function CommitmentCard({ c, todayMs, lineOf, onOpen, onToggleDone, actions }: {
  c: Commitment; todayMs: number; lineOf: (c: Citation) => number | undefined; onOpen: (c: Citation) => void;
  onToggleDone?: (c: Commitment) => void; actions?: ReactNode;
}) {
  const done = c.status === "DONE";
  return (
    <li className={cx("commitment", `is-${c.status.toLowerCase()}`)}>
      <div className="commitment-main">
        <p className="commitment-text"><QuotedLine context={c.context} quote={c.quote} /></p>
        <div className="fact-meta">
          <StatusBadge status={c.status} />
          <span className={cx("small", c.status === "OVERDUE" ? "text-bad" : "muted")}>{dueText(c, todayMs)}</span>
          <CitationChip citation={c.citation} line={lineOf(c.citation)} onOpen={onOpen} />
          <RouteBadge engine={c.engine} />
        </div>
      </div>
      <span className="row">
        {actions}
        {onToggleDone && c.status !== "SUPERSEDED" && (
          <Button size="sm" icon={done ? "x" : "check"} aria-pressed={done} onClick={() => onToggleDone(c)}>{done ? "Reopen" : "Mark done"}</Button>)}
      </span>
    </li>
  );
}

/** Two conflicting sources side by side; the user decides, the app never picks silently (AT-06). */
export function ContradictionPair({ x, todayMs, lineOf, onOpen, onResolve, onReopen }: {
  x: Contradiction; todayMs: number; lineOf: (c: Citation) => number | undefined; onOpen: (c: Citation) => void;
  onResolve: (x: Contradiction, keepId: string) => void; onReopen: (x: Contradiction) => void;
}) {
  const side = (c: Commitment, label: string) => {
    const kept = x.resolution?.keep === c.id, lost = x.resolution && !kept;
    return (
      <div className={cx("contra-side", kept && "is-kept", lost && "is-lost")}>
        <p className="eyebrow">{label}{kept ? " · kept" : lost ? " · superseded" : ""}</p>
        <p className="contra-date tabular">{c.dueMs !== null ? fmtDay(c.dueMs) : "No date"}</p>
        <p className="commitment-text"><QuotedLine context={c.context} quote={c.dueQuote ?? c.quote} /></p>
        <div className="fact-meta">
          <CitationChip citation={c.citation} line={lineOf(c.citation)} onOpen={onOpen} />
          <RouteBadge engine={c.engine} />
        </div>
        {!x.resolution && <Button size="sm" icon="check" onClick={() => onResolve(x, c.id)}>This one is correct</Button>}
      </div>
    );
  };
  return (
    <div className="contra">
      <div className="contra-head">
        <Badge tone={x.resolution ? "good" : "warn"} icon={x.resolution ? "check" : "alert"}>{x.resolution ? "Resolved" : "Dates don’t match"}</Badge>
        <span className="small muted">Same topic in two sources: {x.sharedTerms.slice(0, 5).join(", ")}</span>
        {x.resolution && <Button size="sm" variant="ghost" onClick={() => onReopen(x)}>Reopen</Button>}
      </div>
      <div className="contra-grid">
        {side(x.a, "Source A")}
        {side(x.b, "Source B")}
      </div>
      {!x.resolution && <p className="small muted">{dueText(x.a, todayMs)} vs {dueText(x.b, todayMs)}. Check the originals, then keep the correct date. The other becomes superseded; nothing is deleted.</p>}
    </div>
  );
}

/**
 * ApprovalSheet: the exact canonical payload, what was hidden, destination and
 * mode, with a single-use Approve. The caller records the preview in the ConsentLedger first.
 */
export function ApprovalSheet({ packet, configured, online, sending, onApprove, onCancel, approveLabel }: {
  packet: DisclosurePacket; configured: boolean; online: boolean; sending: boolean;
  onApprove: () => void; onCancel: () => void; approveLabel: string;
}) {
  return (
    <Card className="disclosure">
      <CardHeader icon="send" title="Exact text that will leave this device" description="Review every character below. Approval is single-use and expires in 5 minutes."
        actions={<Badge tone="warn" icon="alert">Awaiting approval</Badge>} />
      <div className="card-body stack-sm">
        <dl className="meta-grid">
          <div><dt>Recipient</dt><dd>Google Gemini via Firebase AI Logic</dd></div>
          <div><dt>Mode</dt><dd><code>ONLY_IN_CLOUD</code></dd></div>
          <div><dt>Purpose</dt><dd>{packet.purpose}</dd></div>
          <div><dt>Hidden</dt><dd>{packet.redactionPlaceholders.join(", ") || "Nothing detected"}</dd></div>
        </dl>
        {packet.residualRiskNotes.map((n) => <Callout key={n} tone="warn">{n}</Callout>)}
        {!configured && <Callout tone="warn" title="Cloud unavailable">Firebase is not configured, so nothing can be sent.</Callout>}
        {configured && !online && <Callout tone="warn" title="Offline">You are offline. Nothing will be sent; the local draft keeps working.</Callout>}
        <pre className="payload">{packet.canonicalPayload}</pre>
      </div>
      <div className="card-footer">
        <span className="hash"><Icon name="lock" size={12} />sha256 {packet.payloadHash.slice(0, 12)}…</span>
        <div className="row">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" icon="send" loading={sending} disabled={!configured || !online || sending} onClick={onApprove}>{approveLabel}</Button>
        </div>
      </div>
    </Card>
  );
}
