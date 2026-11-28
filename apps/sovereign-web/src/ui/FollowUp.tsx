import { useEffect, useMemo, useState } from "react";
import { firebaseCloudClient, firebaseConfigured } from "../adapters/firebase";
import type { DisclosureLog } from "../adapters/vault";
import { ConsentLedger } from "../core/consent";
import { ApprovedCloudGateway } from "../core/gateway";
import {
  followUpDisclosure, localFollowUp, missingMarkers, preselected, readCloudDraft, selectable,
  type CloudDraft, type DraftPoint, type FollowUpRequest, type Tone,
} from "../core/followup";
import type { GroundingLabel } from "../core/grounding";
import type { Citation, ClientView } from "../core/relationships";
import type { EngineSource } from "../core/types";
import { Badge, Button, Callout, Card, CardHeader, EmptyState, Field, PageHeader, Step, cx, type Tone as BadgeTone } from "./components";
import { ApprovalSheet, CitationChip, dueText, QuotedLine, RouteBadge, StatusBadge } from "./evidence";
import type { IconName } from "./icons";

const GROUNDING: Record<GroundingLabel, { tone: BadgeTone; icon: IconName; label: string }> = {
  SUPPORTED_QUOTE: { tone: "good", icon: "check", label: "Quote found" },
  CITED_INTERPRETATION: { tone: "info", icon: "info", label: "Cited interpretation" },
  UNSUPPORTED: { tone: "bad", icon: "alert", label: "Unsupported" },
};

interface Draft { text: string; engine: EngineSource; points: DraftPoint[]; cloud: CloudDraft | null; req: FollowUpRequest | null; edited: boolean }
/** In-page memory only (never persisted), so opening a citation and coming back keeps the draft. */
const memo = new Map<string, { chosen: string[]; tone: Tone; draft: Draft }>();

/** Follow-up editor. Copy only; SOVEREIGN never sends the message. */
export function FollowUp({ client, todayMs, lineOf, openCitation, onBack, logDisclosure, online }: {
  client: ClientView; todayMs: number; lineOf: (c: Citation) => number | undefined; openCitation: (c: Citation) => void;
  onBack: () => void; logDisclosure: (d: DisclosureLog) => Promise<void>; online: boolean;
}) {
  const options = useMemo(() => client.commitments.filter(selectable), [client.commitments]);
  const saved = memo.get(client.key);
  const [chosen, setChosen] = useState<string[]>(() => {
    if (saved) return saved.chosen.filter((id) => options.some((c) => c.id === id));
    const pre = options.filter(preselected).map((c) => c.id);
    return pre.length ? pre : options.map((c) => c.id);
  });
  const [tone, setTone] = useState<Tone>(saved?.tone ?? "formal");
  const [names, setNames] = useState("");
  const items = useMemo(() => options.filter((c) => chosen.includes(c.id)), [options, chosen]);
  const local = useMemo(() => localFollowUp({ clientName: client.name, items, contradictions: client.contradictions, tone, todayMs }), [client, items, tone, todayMs]);
  const [draft, setDraft] = useState<Draft>(() => saved?.draft ?? ({ text: local.text, engine: "RULE_BASED", points: local.points, cloud: null, req: null, edited: false }));
  useEffect(() => { memo.set(client.key, { chosen, tone, draft }); }, [client.key, chosen, tone, draft]);
  const stale = draft.engine !== "RULE_BASED" || draft.text !== local.text;
  // Follow the selection automatically until the user edits or a cloud draft arrives.
  useEffect(() => { setDraft((d) => (d.edited || d.engine !== "RULE_BASED" ? d : { ...d, text: local.text, points: local.points })); }, [local]);

  const ledger = useMemo(() => new ConsentLedger(() => Date.now()), []);
  const gateway = useMemo(() => new ApprovedCloudGateway(ledger, firebaseCloudClient, () => navigator.onLine), [ledger]);
  const [pending, setPending] = useState<FollowUpRequest | null>(null);
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<{ tone: BadgeTone; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const configured = firebaseConfigured();

  const toggle = (id: string) => { setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id])); setPending(null); };
  const useLocal = () => { setDraft({ text: local.text, engine: "RULE_BASED", points: local.points, cloud: null, req: null, edited: false }); setCopied(false); };
  const log = (r: FollowUpRequest, state: string) => logDisclosure({
    requestId: r.packet.requestId, purpose: r.packet.purpose, payloadHash: r.packet.payloadHash, excerptCount: r.packet.excerpts.length, state, atMs: Date.now(),
  });

  const preview = () => {
    const req = followUpDisclosure({ items, contradictions: client.contradictions, tone, todayMs, names: names.split(","), nowMs: Date.now() });
    ledger.recordPreview(req.packet); setPending(req); setNote(null);
  };
  const cancel = async () => { if (pending) await log(pending, "CANCELLED"); setPending(null); setNote({ tone: "neutral", text: "Cancelled. Nothing was sent; the local draft is unchanged." }); };
  const approve = async () => {
    if (!pending) return;
    const req = pending; setSending(true);
    try {
      const r = await gateway.execute(req.packet, ledger.approve(req.packet));
      await log(req, r.kind === "answered" ? "RESPONDED" : `${r.kind.toUpperCase()}_${r.reasonCode}`);
      if (r.kind !== "answered") {
        setNote({ tone: "warn", text: r.kind === "blocked" ? `Nothing was sent (${r.reasonCode}). Your local draft is unchanged.` : `Cloud request failed (${r.reasonCode}); it will not be retried. Your local draft is unchanged.` });
        return;
      }
      const cloud = readCloudDraft(r.text, req, todayMs, Date.now());
      if (!cloud) { setNote({ tone: "warn", text: "The cloud reply could not be read. Your local draft is unchanged." }); return; }
      setDraft({ text: cloud.text, engine: "IN_CLOUD", points: [], cloud, req, edited: false });
      setNote({ tone: cloud.unsupportedDates.length || cloud.claims.some((c) => c.label === "UNSUPPORTED") ? "warn" : "good",
        text: "Cloud draft received and checked on this device against the lines you shared." });
    } finally { setSending(false); setPending(null); }
  };

  const marks = missingMarkers(draft.text);
  const byAlias = (alias: string) => draft.req?.aliasItems.get(alias) ?? [];

  return (
    <div className="stack">
      <div><Button variant="ghost" size="sm" icon="arrowLeft" onClick={onBack}>Back to {client.name}</Button></div>
      <PageHeader eyebrow={`Follow-up · ${client.name}`} title="Draft a follow-up"
        description="Built from the exact lines in your sources. Anything the sources don’t say is left as a [missing: …] marker for you to fill. SOVEREIGN never sends it: you copy it into your own email." />

      <Step n={1} title="Choose what to follow up on" description="Overdue, disputed and due-soon items are preselected. Done and superseded items are left out.">
        {options.length === 0 ? <Card><EmptyState icon="check" title="Nothing to follow up on">This client has no open commitments.</EmptyState></Card> : (
          <Card style={{ boxShadow: "none" }}>
            <ul className="list">{options.map((c) => {
              const on = chosen.includes(c.id);
              return (
                <li key={c.id}><div className={cx("check-row", "followup-row", on && "is-checked")}>
                  <input type="checkbox" className="checkbox" checked={on} onChange={() => toggle(c.id)} aria-label={`Include: ${c.quote}`} />
                  <span className="stack-xs">
                    <span className="commitment-text"><QuotedLine context={c.context} quote={c.quote} /></span>
                    <span className="fact-meta">
                      <StatusBadge status={c.status} />
                      <span className={cx("small", c.status === "OVERDUE" ? "text-bad" : "muted")}>{dueText(c, todayMs)}</span>
                      <CitationChip citation={c.citation} line={lineOf(c.citation)} onOpen={openCitation} />
                    </span>
                  </span>
                </div></li>);
            })}</ul>
          </Card>)}
        <p className="small muted tabular">{chosen.length} of {options.length} selected</p>
      </Step>

      <Step n={2} title="Tone">
        <div className="chips" role="group" aria-label="Tone">
          {(["formal", "friendly"] as const).map((t) => (
            <button key={t} type="button" className="chip" aria-pressed={tone === t} onClick={() => { setTone(t); setPending(null); }}>{t === "formal" ? "Formal" : "Friendly"}</button>))}
        </div>
      </Step>

      <Card>
        <CardHeader icon="draft" title="Follow-up draft"
          description={draft.engine === "IN_CLOUD" ? "Written in the cloud from the lines you approved, then checked here. Verify before you copy." : "Local template: every fact is a verbatim quote from your sources. No AI model was used."}
          actions={<RouteBadge engine={draft.engine} />} />
        {note && <div className="card-body" style={{ paddingBottom: 0 }}><Callout tone={note.tone}>{note.text}</Callout></div>}
        <textarea className="textarea draft-editor" value={draft.text} aria-label="Editable follow-up draft"
          onChange={(e) => { setDraft({ ...draft, text: e.target.value, edited: true }); setCopied(false); }} />
        <div className="card-body stack-sm" style={{ borderTop: "1px solid var(--color-divider)" }}>
          {marks.length > 0
            ? <Callout tone="warn" title={`${marks.length} missing ${marks.length === 1 ? "detail" : "details"} to fill before sending`}>{[...new Set(marks)].join(" · ")}</Callout>
            : <Callout tone="good" icon="check">No [missing: …] markers left.</Callout>}
          {draft.cloud?.unsupportedDates.length ? (
            <Callout tone="bad" title="Dates not found in your sources">{draft.cloud.unsupportedDates.join(", ")}. Check them against the originals or remove them.</Callout>) : null}
          {draft.cloud?.insufficientEvidence && <Callout tone="warn">The model reported insufficient evidence for part of the draft.</Callout>}
          {draft.cloud && draft.cloud.restored.length > 0 && <p className="small muted">Placeholders {draft.cloud.restored.join(", ")} were filled back in on this device; the cloud only saw the placeholders.</p>}
          {draft.edited && stale && draft.engine === "RULE_BASED" && <p className="small muted">You edited the draft, so it no longer follows the selection. <button type="button" className="link" onClick={useLocal}>Rebuild from selection</button> (replaces your edits).</p>}

          <p className="eyebrow">Evidence behind each point</p>
          {draft.engine === "RULE_BASED" ? (
            draft.points.length === 0 ? <p className="small muted">Select at least one commitment.</p> : (
              <ol className="evidence-list">{draft.points.map((p) => (
                <li key={p.n}><span className="tabular muted">{p.n}.</span>
                  <span className="fact-meta">{p.citations.map((c, i) => <CitationChip key={i} citation={c} line={lineOf(c)} onOpen={openCitation} />)}</span></li>))}
              </ol>)
          ) : (
            draft.cloud!.claims.length === 0 ? <Callout tone="warn">The cloud reply listed no claims, so nothing in it could be checked. Treat it as unverified.</Callout> : (
              <ol className="evidence-list">{draft.cloud!.claims.map((c, i) => {
                const g = GROUNDING[c.label];
                return (
                  <li key={i}><span className="tabular muted">{i + 1}.</span>
                    <span className="stack-xs">
                      <span className="small">{c.claim.text}</span>
                      <span className="fact-meta">
                        <Badge tone={g.tone} icon={g.icon}>{g.label}</Badge>
                        {c.claim.aliases.flatMap((a) => byAlias(a)).map((k) => <CitationChip key={k.id} citation={k.citation} line={lineOf(k.citation)} onOpen={openCitation} />)}
                        {c.problems.length > 0 && <span className="small text-bad mono">{c.problems.join(" ")}</span>}
                      </span>
                    </span></li>);
              })}</ol>))}
        </div>
        <div className="card-footer">
          <span className="row">
            {draft.engine === "IN_CLOUD" && <Button size="sm" variant="ghost" onClick={useLocal}>Back to local template</Button>}
            <Button size="sm" icon="cloud" disabled={!items.length || !!pending} onClick={preview}
              title={!configured ? "Firebase is not configured" : !online ? "Offline" : undefined}>Write with cloud…</Button>
          </span>
          <Button variant="primary" icon={copied ? "check" : "copy"} disabled={!items.length}
            onClick={async () => { await navigator.clipboard.writeText(draft.text); setCopied(true); }}>{copied ? "Copied" : "Copy to clipboard"}</Button>
        </div>
      </Card>

      {pending && (
        <>
          <Field label="Names to hide (comma-separated)" hint="Emails, URLs, phone, card and account numbers are hidden automatically. Changing this rebuilds the preview.">
            <input className="input" value={names} placeholder="e.g. Dana Ruiz"
              onChange={(e) => { setNames(e.target.value); const req = followUpDisclosure({ items, contradictions: client.contradictions, tone, todayMs, names: e.target.value.split(","), nowMs: Date.now() }); ledger.recordPreview(req.packet); setPending(req); }} />
          </Field>
          <ApprovalSheet packet={pending.packet} configured={configured} online={online} sending={sending}
            onApprove={() => void approve()} onCancel={() => void cancel()} approveLabel={`Approve once & send ${pending.packet.excerpts.length} line${pending.packet.excerpts.length === 1 ? "" : "s"}`} />
        </>)}
    </div>
  );
}
