import { useMemo, useState } from "react";
import type { DisclosureLog, SourceRecord } from "../adapters/vault";
import { FollowUp } from "./FollowUp";
import {
  buildClients, clientKey, startOfDay, type Citation, type ClientView, type Commitment, type Contradiction, type RelationshipMeta,
} from "../core/relationships";
import { Badge, Button, Callout, Card, CardHeader, EmptyState, PageHeader, cx } from "./components";
import { CommitmentCard, ContradictionPair, CitationChip, fmtDay, StatusBadge } from "./evidence";
import { Icon } from "./icons";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface ClientsProps {
  records: SourceRecord[]; meta: RelationshipMeta; busy: boolean;
  saveMeta: (m: RelationshipMeta, message?: string) => Promise<void>;
  openCitation: (c: Citation) => void; openSource: (id: string) => void;
  loadDemo: () => void; goImport: () => void;
  deleteSources: (ids: string[]) => Promise<boolean>;
  selected: string | null; select: (key: string | null) => void;
  /** "followup" shows the follow-up draft for the selected client. Kept by the app so a citation round-trip returns here. */
  view: "detail" | "followup"; setView: (v: "detail" | "followup") => void;
  logDisclosure: (d: DisclosureLog) => Promise<void>; online: boolean;
  /** Opens Ask limited to this client's sources. */
  askAbout: (c: ClientView) => void;
}

export function Clients(p: ClientsProps) {
  const now = Date.now();
  const { clients, unassigned } = useMemo(() => buildClients(p.records, p.meta, now), [p.records, p.meta]); // eslint-disable-line react-hooks/exhaustive-deps
  const lineOf = useMemo(() => {
    const idx = new Map<string, number>();
    for (const r of p.records) r.blocks.forEach((b, i) => idx.set(`${r.id}:${b.id}`, i + 1));
    return (c: Citation) => idx.get(`${c.sourceId}:${c.blockId}`);
  }, [p.records]);
  const client = clients.find((c) => c.key === p.selected) ?? null;
  if (client && p.view === "followup") return <FollowUp client={client} todayMs={startOfDay(now)} lineOf={lineOf} openCitation={p.openCitation}
    onBack={() => p.setView("detail")} logDisclosure={p.logDisclosure} online={p.online} />;
  if (client) return <ClientDetail {...p} client={client} clients={clients} todayMs={startOfDay(now)} lineOf={lineOf} />;
  return <ClientsHome {...p} clients={clients} unassigned={unassigned} todayMs={startOfDay(now)} />;
}

function ClientsHome({ clients, unassigned, todayMs, busy, loadDemo, goImport, select, meta, saveMeta, openSource }: ClientsProps & { clients: ClientView[]; unassigned: SourceRecord[]; todayMs: number }) {
  const empty = clients.length === 0 && unassigned.length === 0;
  return (
    <div className="stack">
      <PageHeader eyebrow="Relationship memory" title="Clients"
        description="What you promised each client, when it’s due and where it’s written. Grouped and checked on this device; every item opens the exact line it came from."
        actions={!empty && !clients.some((c) => c.synthetic) ? <Button icon="play" onClick={loadDemo} loading={busy}>Load synthetic demo client</Button> : undefined} />

      {empty ? (
        <Card>
          <EmptyState icon="vault" title="No clients yet">
            Import a contract, meeting notes or an email screenshot. SOVEREIGN detects who it’s from (a “Client:” line or the sender’s domain) and lists the commitments inside.
          </EmptyState>
          <div className="row center pad-b">
            <Button variant="primary" icon="play" onClick={loadDemo} loading={busy}>Load synthetic demo client</Button>
            <Button icon="upload" onClick={goImport}>Import your own files</Button>
          </div>
        </Card>
      ) : (
        <div className="client-grid">
          {clients.map((c) => (
            <button key={c.key} type="button" className="card client-card" onClick={() => select(c.key)}>
              <span className="row-between">
                <span className="client-name">{c.name}</span>
                <Icon name="chevronRight" className="icon list-chevron" />
              </span>
              <span className="fact-meta">
                {c.counts.OVERDUE > 0 && <StatusBadgeCount status="OVERDUE" n={c.counts.OVERDUE} />}
                {c.counts.DISPUTED > 0 && <Badge tone="warn" icon="alert">{plural(c.contradictions.filter((x) => !x.resolution).length, "contradiction")}</Badge>}
                {c.counts.DUE_SOON > 0 && <StatusBadgeCount status="DUE_SOON" n={c.counts.DUE_SOON} />}
                <Badge>{plural(c.counts.OPEN + c.counts.DUE_SOON + c.counts.OVERDUE + c.counts.DISPUTED, "open commitment")}</Badge>
                {c.synthetic && <Badge tone="info">Synthetic demo</Badge>}
              </span>
              <span className="small muted">
                {c.nextDue ? <>Next: {fmtDay(c.nextDue.dueMs!)} · </> : null}{plural(c.sources.length, "source")} · last import {fmtDay(c.lastActivityMs)}
              </span>
            </button>
          ))}
        </div>
      )}

      {unassigned.length > 0 && (
        <Card>
          <CardHeader icon="file" title="Not linked to a client" description="No “Client:” line or company sender was found. Assign them so their commitments are counted." />
          <ul className="list">{unassigned.map((r) => (
            <li key={r.id} className="list-row static">
              <span className="list-icon"><Icon name={(r.format ?? "image") === "image" ? "image" : "file"} /></span>
              <span className="list-main"><button type="button" className="link list-title" onClick={() => openSource(r.id)}>{r.name}</button><span className="list-meta">Imported {fmtDay(r.importedAtMs)}</span></span>
              <AssignClient sourceId={r.id} current={null} clients={clients} meta={meta} saveMeta={saveMeta} />
            </li>))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function StatusBadgeCount({ status, n }: { status: "OVERDUE" | "DUE_SOON"; n: number }) {
  return <span className="badge-count"><StatusBadge status={status} /><span className="tabular small">{n}</span></span>;
}

type Filter = "attention" | "all" | "done";

function ClientDetail({ client, clients, todayMs, lineOf, meta, saveMeta, select, openCitation, openSource, deleteSources, goImport, setView, askAbout }:
  ClientsProps & { client: ClientView; clients: ClientView[]; todayMs: number; lineOf: (c: Citation) => number | undefined }) {
  const [filter, setFilter] = useState<Filter>("attention");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const attention = (c: Commitment) => ["OVERDUE", "DISPUTED", "DUE_SOON", "OPEN"].includes(c.status);
  const shown = client.commitments.filter((c) => filter === "all" || (filter === "done" ? c.status === "DONE" || c.status === "SUPERSEDED" : attention(c)));
  const openX = client.contradictions.filter((x) => !x.resolution);
  const k = client.counts;
  // Bar colour = the status's meaning; tinted background only when something needs attention.
  const stats = [
    { label: "Overdue", value: k.OVERDUE, tone: k.OVERDUE ? "text-bad" : "", card: k.OVERDUE ? "tone-bad" : "tone-neutral" },
    { label: "Disputed", value: k.DISPUTED, tone: k.DISPUTED ? "text-warn" : "", card: k.DISPUTED ? "tone-warn" : "tone-neutral" },
    { label: "Due in 7 days", value: k.DUE_SOON, tone: "", card: k.DUE_SOON ? "tone-info" : "tone-neutral" },
    { label: "Open", value: k.OPEN, tone: "", card: "" },
    { label: "Done", value: k.DONE, tone: "", card: "tone-good" },
  ];

  const toggleDone = (c: Commitment) => {
    const done = { ...meta.done };
    if (done[c.id]) delete done[c.id]; else done[c.id] = Date.now();
    void saveMeta({ ...meta, done }, done[c.id] ? "Marked done. The source is unchanged." : "Reopened.");
  };
  const resolve = (x: Contradiction, keep: string) =>
    void saveMeta({ ...meta, resolutions: { ...meta.resolutions, [x.id]: { keep, note: "", atMs: Date.now() } } }, "Contradiction resolved. The other date is kept as superseded, not deleted.");
  const reopen = (x: Contradiction) => { const r = { ...meta.resolutions }; delete r[x.id]; void saveMeta({ ...meta, resolutions: r }, "Contradiction reopened."); };
  const rename = (name: string) => {
    const n = name.trim(); setRenaming(null);
    if (n && n !== client.name) void saveMeta({ ...meta, clientNames: { ...meta.clientNames, [client.key]: n } }, `Renamed to “${n}”.`);
  };

  return (
    <div className="stack">
      <div><Button variant="ghost" size="sm" icon="arrowLeft" onClick={() => select(null)}>All clients</Button></div>
      <PageHeader eyebrow={client.synthetic ? "Client · synthetic demo data" : "Client"}
        title={renaming !== null ? (
          <form className="row" onSubmit={(e) => { e.preventDefault(); rename(renaming); }}>
            <input className="input title-input" autoFocus value={renaming} onChange={(e) => setRenaming(e.target.value)} aria-label="Client name" />
            <Button size="sm" variant="primary" type="submit">Save</Button>
            <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
          </form>) : client.name}
        description={<>
          {plural(client.sources.length, "source")} · {client.detectedBy === "USER" ? "assigned by you" : "detected by local rules from "}
          {client.evidence && client.detectedBy !== "USER" && <CitationChip citation={client.evidence} line={lineOf(client.evidence)} onOpen={openCitation} />}
        </>}
        actions={renaming === null ? <>
          <Button size="sm" variant="primary" icon="send" disabled={!client.commitments.some((c) => c.status !== "DONE" && c.status !== "SUPERSEDED")}
            onClick={() => { setView("followup"); window.scrollTo(0, 0); }}>Draft follow-up</Button>
          <Button size="sm" icon="ask" onClick={() => askAbout(client)}>Ask about client</Button>
          <Button size="sm" icon="draft" onClick={() => setRenaming(client.name)}>Rename</Button>
          <Button size="sm" icon="upload" onClick={goImport}>Add sources</Button>
        </> : undefined} />

      {client.synthetic && <DemoNotice />}

      <dl className="stats stats-5">
        {stats.map((s) => (
          <Card key={s.label} className={cx("stat", s.card)}>
            <dt>{s.label}</dt>
            <dd className={cx("stat-value", s.tone)}>{s.value}</dd>
          </Card>))}
      </dl>

      {client.contradictions.length > 0 && (
        <Card>
          <CardHeader icon="alert" title="Contradictions" description={openX.length ? `${plural(openX.length, "pair")} of sources disagree. Decide which one is right before you follow up.` : "All resolved. Superseded dates stay visible for the record."} />
          <div className="card-body stack-sm">
            {client.contradictions.map((x) => <ContradictionPair key={x.id} x={x} todayMs={todayMs} lineOf={lineOf} onOpen={openCitation} onResolve={resolve} onReopen={reopen} />)}
          </div>
        </Card>
      )}

      <Card>
        <CardHeader icon="check" title="Commitments"
          description="Detected in your sources: each line is the exact text, with the promised part highlighted. Marking done only changes your view, never the source." />
        <div className="chips" role="group" aria-label="Filter commitments">
          {([["attention", "Needs attention", client.commitments.filter(attention).length], ["done", "Done & superseded", k.DONE + k.SUPERSEDED], ["all", "All", client.commitments.length]] as const).map(([id, label, n]) => (
            <button key={id} type="button" className="chip" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label} <span className="chip-n">{n}</span></button>))}
        </div>
        {shown.length === 0 ? <EmptyState icon="check" title={filter === "attention" ? "Nothing pending" : "Nothing here"}>{client.commitments.length === 0 ? "No commitment phrases (“we will…”, “will be delivered…”) were found in this client’s sources." : "Change the filter to see the rest."}</EmptyState> : (
          <ul className="list">{shown.map((c) => <CommitmentCard key={c.id} c={c} todayMs={todayMs} lineOf={lineOf} onOpen={openCitation} onToggleDone={toggleDone} />)}</ul>)}
      </Card>

      <Card>
        <CardHeader icon="file" title="Sources" description="Encrypted on this device. Move a source if it was assigned to the wrong client." />
        <ul className="list">{client.sources.map((r) => (
          <li key={r.id} className="list-row static">
            <span className="list-icon"><Icon name={(r.format ?? "image") === "image" ? "image" : "file"} /></span>
            <span className="list-main"><button type="button" className="link list-title" onClick={() => openSource(r.id)}>{r.name}</button>
              <span className="list-meta">Imported {fmtDay(r.importedAtMs)} · {plural(client.commitments.filter((c) => c.sourceId === r.id).length, "commitment")}</span></span>
            <AssignClient sourceId={r.id} current={client.key} clients={clients} meta={meta} saveMeta={saveMeta} />
          </li>))}
        </ul>
      </Card>

      <div className="danger-zone">
        <p><strong>Delete this client’s data</strong>Removes {plural(client.sources.length, "source")} with their text, facts and your decisions from this device. This can’t be undone.</p>
        {confirmDelete ? (
          <span className="row">
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button variant="danger" icon="trash" loading={deleting} onClick={async () => {
              setDeleting(true);
              const ids = client.sources.map((s) => s.id);
              const ok = await deleteSources(ids);
              const sourceClient = { ...meta.sourceClient }; for (const id of ids) delete sourceClient[id];
              const gone = new Set(client.commitments.map((c) => c.id));
              const done = Object.fromEntries(Object.entries(meta.done).filter(([id]) => !gone.has(id)));
              const resolutions = Object.fromEntries(Object.entries(meta.resolutions).filter(([id]) => !id.split("~").some((x) => gone.has(x))));
              const clientNames = { ...meta.clientNames }; delete clientNames[client.key];
              await saveMeta({ sourceClient, clientNames, done, resolutions }, ok ? `Deleted ${plural(ids.length, "source")} and all derived data for ${client.name}.` : "Deletion could not be verified!");
              select(null);
            }}>Delete {plural(client.sources.length, "source")}</Button>
          </span>
        ) : <Button variant="danger" icon="trash" onClick={() => setConfirmDelete(true)}>Delete client data…</Button>}
      </div>
    </div>
  );
}

function AssignClient({ sourceId, current, clients, meta, saveMeta }: { sourceId: string; current: string | null; clients: ClientView[]; meta: RelationshipMeta; saveMeta: ClientsProps["saveMeta"] }) {
  const [adding, setAdding] = useState<string | null>(null);
  const assign = (key: string | null, name?: string) => {
    const clientNames = name ? { ...meta.clientNames, [key!]: name } : meta.clientNames;
    void saveMeta({ ...meta, clientNames, sourceClient: { ...meta.sourceClient, [sourceId]: key } }, key ? `Moved to ${name ?? clients.find((c) => c.key === key)?.name ?? key}.` : "Source unlinked from the client.");
  };
  if (adding !== null) return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); const n = adding.trim(); if (n) assign(clientKey(n), n); setAdding(null); }}>
      <input className="input input-sm" autoFocus placeholder="Client name" value={adding} onChange={(e) => setAdding(e.target.value)} aria-label="New client name" />
      <Button size="sm" variant="primary" type="submit">Add</Button>
      <Button size="sm" variant="ghost" onClick={() => setAdding(null)}>Cancel</Button>
    </form>);
  return (
    <select className="input input-sm select-sm" aria-label="Client for this source" value={current ?? "__none"}
      onChange={(e) => { const v = e.target.value; if (v === "__new") setAdding(""); else assign(v === "__none" ? null : v); }}>
      <option value="__none">No client</option>
      {clients.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
      <option value="__new">New client…</option>
    </select>);
}

export function DemoNotice() {
  return <Callout tone="info" title="Synthetic demo">Fictional client, people and amounts. Dates are relative to today so overdue and upcoming items always show.</Callout>;
}
