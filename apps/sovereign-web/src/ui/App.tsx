import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { appCheckMode, firebaseCloudClient, firebaseConfigured, initializeLocalModel, localModelState, probeOnDevice, type LocalModelState } from "../adapters/firebase";
import { search, type Hit } from "../adapters/search";
import { Vault, type DisclosureLog, type Fact, type SourceRecord } from "../adapters/vault";
import { ConsentLedger } from "../core/consent";
import { buildDisclosure, type DisclosurePacket } from "../core/disclosure";
import { ApprovedCloudGateway } from "../core/gateway";
import { checkGrounding, CLOUD_SYSTEM_RULES, type CheckedClaim, type GroundingLabel, type ModelClaim } from "../core/grounding";
import type { Category } from "../core/redactor";
import { describeRule } from "../core/rules";
import type { EngineSource } from "../core/types";
import { ACCEPT, renderPdfPage } from "../adapters/documents";
import { DOC_TYPES, DOC_TYPE_LABEL, type DocLabel, type DocType } from "../core/doctype";
import { importFile, relabel, shortHash } from "../service";
import { demoFiles } from "../demo";
import { EMPTY_META, type Citation, type RelationshipMeta } from "../core/relationships";
import { Clients } from "./Clients";
import { Home } from "./Home";
import { ApprovalSheet } from "./evidence";
import { ThemeSwitch } from "./theme";
import { Badge, Button, Callout, Card, CardHeader, EmptyState, Field, PageHeader, SearchInput, Step, cx, type Tone } from "./components";
import { Icon, type IconName } from "./icons";

type Tab = "home" | "clients" | "vault" | "ask" | "status";
const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: "home", label: "Home", icon: "shield" },
  { id: "clients", label: "Clients", icon: "users" },
  { id: "vault", label: "Sources", icon: "vault" },
  { id: "ask", label: "Ask", icon: "ask" },
  { id: "status", label: "Privacy", icon: "status" },
];
const META_ID = "relationships";

// Tone = colour + icon + word, never colour alone; one meaning per colour across the app.
const FACT_STATUS: Record<Fact["status"], { tone: Tone; icon?: IconName; label: string }> = {
  DRAFT: { tone: "neutral", label: "Draft" },
  ACCEPTED: { tone: "good", icon: "check", label: "Accepted" },
  REJECTED: { tone: "bad", icon: "x", label: "Rejected" },
};
// Shows what the record says produced the fact; it never infers an engine.
const ENGINE: Record<EngineSource, { icon: IconName; label: string }> = {
  ON_DEVICE: { icon: "cpu", label: "On device" },
  IN_CLOUD: { icon: "cloud", label: "In cloud" },
  RULE_BASED: { icon: "key", label: "Rule-based" },
  UNAVAILABLE: { icon: "x", label: "Unavailable" },
};
const GROUNDING: Record<GroundingLabel, { tone: Tone; icon: IconName; label: string }> = {
  SUPPORTED_QUOTE: { tone: "good", icon: "check", label: "Supported quote" },
  CITED_INTERPRETATION: { tone: "info", icon: "info", label: "Cited interpretation" },
  UNSUPPORTED: { tone: "bad", icon: "alert", label: "Unsupported" },
};
const MODEL_STATE: Record<LocalModelState | "checking", { tone: Tone; label: string }> = {
  checking: { tone: "neutral", label: "Checking…" },
  "unsupported-browser": { tone: "neutral", label: "Unsupported browser" },
  unavailable: { tone: "neutral", label: "Unavailable" },
  downloadable: { tone: "info", label: "Downloadable" },
  downloading: { tone: "info", label: "Downloading" },
  available: { tone: "good", label: "Available" },
  error: { tone: "bad", label: "Error" },
};
const disclosureTone = (s: string): Tone => (s === "RESPONDED" ? "good" : s === "CANCELLED" ? "neutral" : s.startsWith("BLOCKED") ? "warn" : "bad");
const fmtDate = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true), down = () => setOnline(false);
    window.addEventListener("online", up); window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  return online;
}

export function App() {
  const [vault, setVault] = useState<Vault | null>(null);
  const [records, setRecords] = useState<SourceRecord[]>([]);
  const [tab, setTab] = useState<Tab>("home");
  const [meta, setMeta] = useState<RelationshipMeta>(EMPTY_META);
  const [client, setClient] = useState<string | null>(null);
  const [clientView, setClientView] = useState<"detail" | "followup">("detail");
  const [askScope, setAskScope] = useState<AskScope | null>(null);
  const [returnTo, setReturnTo] = useState<Tab | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [message, setMessage] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const online = useOnline();

  const reload = useCallback(async (v: Vault) => setRecords(await v.all()), []);
  useEffect(() => { Vault.open().then(async (v) => { setMeta({ ...EMPTY_META, ...(await v.getMeta<RelationshipMeta>(META_ID)) }); setVault(v); await reload(v); }); }, [reload]);
  const saveMeta = useCallback(async (m: RelationshipMeta, msg?: string) => {
    if (!vault) return;
    await vault.putMeta(META_ID, m); setMeta(m);
    if (msg) setMessage(msg);
  }, [vault]);

  const onFiles = useCallback(async (files: File[], opts: { stay?: boolean } = {}) => {
    if (!vault) return;
    for (const f of files) {
      setBusy(true); setMessage(`Reading "${f.name}" on this device…`);
      const r = await importFile(vault, f, setMessage, async (rec, note) => {
        setMessage(rec ? `“${rec.name}”: ${note}` : note);
        await reload(vault);
      });
      setBusy(false);
      if (r.kind === "saved") {
        const l = r.record.label;
        setMessage(`Saved as ${l ? `“${DOC_TYPE_LABEL[l.type]}” (suggested)` : "source"}: ${plural(r.record.blocks.length, "text line")}, ${plural(r.record.facts.length, "draft fact")}. ${r.record.extractionNote ?? ""}`);
        if (!opts.stay) { setOpenId(r.record.id); setHighlight(null); setTab("vault"); setReturnTo(null); }
      }
      else if (r.kind === "duplicate") { setMessage("Already in the vault."); if (!opts.stay) setOpenId(r.id); }
      else setMessage(`Import rejected: ${r.reasonCode}`);
      await reload(vault);
    }
  }, [vault, reload]);

  const loadDemo = useCallback(async () => {
    setBusy(true); setMessage("Creating synthetic demo files (fictional client)…");
    const files = await demoFiles();
    await onFiles(files, { stay: true });
    setMessage("Synthetic demo client loaded: 3 sources read on this device (text + one screenshot via local OCR).");
    setClient("lumenanalytics"); setTab("clients");
  }, [onFiles]);
  const openCitation = useCallback((c: Citation) => {
    setOpenId(c.sourceId); setHighlight(c.blockId); setReturnTo(tab); setTab("vault"); window.scrollTo(0, 0);
  }, [tab]);
  const deleteSources = useCallback(async (ids: string[]) => {
    if (!vault) return false;
    let ok = true; for (const id of ids) ok = (await vault.delete(id)) && ok;
    await reload(vault); return ok;
  }, [vault, reload]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.length) { e.preventDefault(); void onFiles(files); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [onFiles]);

  const open = records.find((r) => r.id === openId) ?? null;
  return (
    <div className="shell" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void onFiles([...e.dataTransfer.files]); }}>
      <a href="#content" className="skip-link">Skip to content</a>
      <header className="topbar">
        <div className="container topbar-inner">
          <div className="topbar-left">
            <div className="brand">
              <span className="brand-mark"><Icon name="shield" size={15} /></span>
              <span className="brand-name">SOVEREIGN</span>
              <span className="brand-sub">Local evidence vault</span>
            </div>
            <nav aria-label="Sections" className="tabs">
              {TABS.map((t) => (
                <button key={t.id} type="button" className="tab" aria-current={tab === t.id ? "page" : undefined}
                  onClick={() => { setTab(t.id); setOpenId(null); setReturnTo(null); setAskScope(null); if (t.id === "clients") { setClient(null); setClientView("detail"); } window.scrollTo(0, 0); }}>
                  <Icon name={t.icon} size={15} />{t.label}
                </button>
              ))}
            </nav>
          </div>
          <div className="topbar-meta">
            <span className="pill-chrome hide-sm" title="Images, OCR text and facts are stored encrypted in this browser"><Icon name="lock" size={12} />Encrypted locally</span>
            <ThemeSwitch />
            <span className={cx("pill-chrome", !online && "offline")}><span className="dot" aria-hidden />{online ? "Online" : "Offline"}</span>
          </div>
        </div>
      </header>

      <div className={cx("statusbar", busy && "is-busy")}>
        <p className="container statusbar-inner" role="status" aria-live="polite">
          {busy ? <span className="spinner" aria-hidden /> : <Icon name={message ? "info" : "shield"} />}
          <span>{message || "Screenshots and documents stay on this device. Drop, paste or choose a file. Use synthetic data for demos."}</span>
        </p>
      </div>

      <main id="content" className="main container">
        {!vault ? <Card><EmptyState icon="lock" title="Opening encrypted vault…">Decrypting your local index. Nothing is loaded from the network.</EmptyState></Card> :
          tab === "home" ? <Home busy={busy} loadDemo={() => void loadDemo()} goImport={() => { setTab("vault"); setOpenId(null); }} goClients={() => { setClient(null); setTab("clients"); }} />
          : tab === "clients" ? <Clients records={records} meta={meta} busy={busy} saveMeta={saveMeta} openCitation={openCitation}
            openSource={(id) => { setOpenId(id); setHighlight(null); setReturnTo("clients"); setTab("vault"); window.scrollTo(0, 0); }}
            loadDemo={() => void loadDemo()} goImport={() => { setTab("vault"); setOpenId(null); }} deleteSources={deleteSources}
            selected={client} select={(k) => { setClient(k); setClientView("detail"); window.scrollTo(0, 0); }}
            view={clientView} setView={setClientView} logDisclosure={(d) => vault.logDisclosure(d)} online={online}
            askAbout={(c) => { setAskScope({ name: c.name, ids: c.sources.map((s) => s.id) }); setTab("ask"); window.scrollTo(0, 0); }} />
          : tab === "vault" ? (open ? <SourceView record={open} vault={vault} highlight={highlight} setHighlight={setHighlight}
            backLabel={returnTo === "clients" ? "Back to client" : "All sources"}
            onBack={() => { setOpenId(null); if (returnTo) { setTab(returnTo); setReturnTo(null); } }} onChanged={async (msg) => { setMessage(msg); setOpenId(null); await reload(vault); }} />
            : <VaultHome records={records} busy={busy} onFiles={onFiles} onOpen={(id, b) => { setOpenId(id); setHighlight(b ?? null); }} />)
          : tab === "ask" ? <Ask key={askScope?.name ?? "all"} records={records} vault={vault} online={online} scope={askScope} clearScope={() => setAskScope(null)} />
          : <Status vault={vault} online={online} />}
      </main>

      <footer className="footer">
        <div className="container footer-inner">
          <p><strong>SOVEREIGN</strong> · Evidence never leaves this device without a previewed, approved, single-use disclosure.</p>
          <p>Draft-only · never sends messages</p>
        </div>
      </footer>
    </div>
  );
}

function VaultHome({ records, busy, onFiles, onOpen }: { records: SourceRecord[]; busy: boolean; onFiles: (f: File[]) => void; onOpen: (id: string, block?: string) => void }) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<DocType | "ALL">("ALL");
  const shown = useMemo(() => (filter === "ALL" ? records : records.filter((r) => r.label?.type === filter)), [records, filter]);
  const counts = useMemo(() => {
    const m = new Map<DocType, number>();
    for (const r of records) if (r.label) m.set(r.label.type, (m.get(r.label.type) ?? 0) + 1);
    return DOC_TYPES.filter((t) => m.has(t)).map((t) => [t, m.get(t)!] as const);
  }, [records]);
  const hits = useMemo(() => search(shown, q), [shown, q]);
  const names = useMemo(() => new Map(records.map((r) => [r.id, r.name])), [records]);
  const facts = records.flatMap((r) => r.facts);
  const stats = [
    { label: "Sources", value: records.length, hint: "Screenshots and documents" },
    { label: "Text lines", value: records.reduce((n, r) => n + r.blocks.length, 0), hint: "Read on this device" },
    { label: "Draft facts", value: facts.filter((f) => f.status === "DRAFT").length, hint: "Awaiting your review", card: "tone-info" },
    { label: "Accepted facts", value: facts.filter((f) => f.status === "ACCEPTED").length, hint: "Confirmed against source", card: "tone-good" },
  ];
  return (
    <div className="stack">
      <PageHeader eyebrow="Evidence vault" title="Sources"
        description="Every screenshot and document is read and labelled on this device. Labels and extracted facts stay suggestions until you confirm them against the original." />

      <dl className="stats">
        {stats.map((s) => (
          <Card key={s.label} className={cx("stat", "card" in s && s.card)}>
            <dt>{s.label}</dt>
            <dd className="stat-value">{s.value}</dd>
            <dd className="stat-hint">{s.hint}</dd>
          </Card>
        ))}
      </dl>

      <label className="dropzone">
        <span className="dropzone-icon"><Icon name="upload" size={18} /></span>
        <span className="dropzone-text">
          <span className="dropzone-title">Import screenshots and documents</span>
          <span className="dropzone-hint">Drop files anywhere, paste, or browse. Images, PDF (including scans), DOCX or TXT · read and auto-labelled locally (receipt, invoice, contract…).</span>
        </span>
        <span className="btn btn-secondary" aria-hidden>{busy ? <span className="spinner" /> : <Icon name="image" />}Choose files</span>
        <input type="file" accept={ACCEPT} multiple aria-label="Choose screenshots or documents" onChange={(e) => { onFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
      </label>

      <Card>
        <CardHeader title={q ? "Search results" : filter === "ALL" ? "All sources" : DOC_TYPE_LABEL[filter]} description={q ? `${plural(hits.length, "matching line")} · searched offline` : `${plural(shown.length, "source")} · stored encrypted on this device`}
          actions={<div style={{ width: "min(320px, 52vw)" }}><SearchInput placeholder="Search vault (works offline)" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search vault" /></div>} />
        {counts.length > 0 && (
          <div className="chips" role="group" aria-label="Filter by document type">
            <button type="button" className="chip" aria-pressed={filter === "ALL"} onClick={() => setFilter("ALL")}>All <span className="chip-n">{records.length}</span></button>
            {counts.map(([t, n]) => (
              <button key={t} type="button" className="chip" aria-pressed={filter === t} onClick={() => setFilter(t)}>{DOC_TYPE_LABEL[t]} <span className="chip-n">{n}</span></button>))}
          </div>)}
        {q ? (hits.length === 0 ? <EmptyState icon="search" title="No matching lines">Try a different word, amount or date.</EmptyState> : (
          <ul className="list">{hits.map((h) => (
            <li key={h.blockId}>
              <button type="button" className="list-row" onClick={() => onOpen(h.sourceId, h.blockId)}>
                <span className="list-icon"><Icon name="file" /></span>
                <span className="list-main"><span className="list-title wrap">{h.text}</span><span className="list-meta">{names.get(h.sourceId) ?? "Source"}</span></span>
                <Icon name="chevronRight" className="icon list-chevron" />
              </button>
            </li>))}
          </ul>))
          : records.length === 0 ? <EmptyState icon="vault" title="Your vault is empty">Import a screenshot to begin. Use synthetic data for demos.</EmptyState> : (
          <ul className="list">{shown.map((r) => {
            const accepted = r.facts.filter((f) => f.status === "ACCEPTED").length;
            return (
              <li key={r.id}>
                <button type="button" className="list-row" onClick={() => onOpen(r.id)}>
                  <span className="list-icon"><Icon name={(r.format ?? "image") === "image" ? "image" : "file"} /></span>
                  <span className="list-main"><span className="list-title">{r.name}</span><span className="list-meta">{FORMAT_LABEL[r.format ?? "image"]}{r.pageCount ? ` · ${plural(r.pageCount, "page")}` : ""} · Imported {fmtDate(r.importedAtMs)} · {plural(r.blocks.length, "line")}</span></span>
                  <span className="list-aside">
                    {r.label && <LabelBadge label={r.label} />}
                    {accepted > 0 && <Badge tone="good" icon="check">{accepted} accepted</Badge>}
                    <Badge>{plural(r.facts.length, "fact")}</Badge>
                    <Icon name="chevronRight" className="icon list-chevron" />
                  </span>
                </button>
              </li>);
          })}</ul>)}
      </Card>
    </div>
  );
}

function SourceView({ record, vault, highlight, setHighlight, onBack, onChanged, backLabel = "All sources" }: {
  record: SourceRecord; vault: Vault; highlight: string | null; setHighlight: (b: string) => void; onBack: () => void; onChanged: (msg: string) => void; backLabel?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const format = record.format ?? "image";
  const hlBlock = record.blocks.find((b) => b.id === highlight);
  const [page, setPage] = useState(1);
  useEffect(() => { if (hlBlock?.page) setPage(hlBlock.page); }, [hlBlock?.page]);
  useEffect(() => {
    if (format === "docx" || format === "text") return;
    let u: string | null = null; let live = true;
    setUrl(null);
    vault.image(record.id).then(async (bytes) => {
      if (!bytes || !live) return;
      const blob = format === "pdf" ? (await renderPdfPage(bytes, page)).blob : new Blob([bytes as BlobPart], { type: record.mediaType });
      if (!live) return;
      u = URL.createObjectURL(blob); setUrl(u);
    }).catch(() => { /* viewer only; text and facts remain available */ });
    return () => { live = false; if (u) URL.revokeObjectURL(u); };
  }, [record.id, record.mediaType, vault, format, page]);
  const setLabel = async (type: DocType) => {
    await vault.put(relabel(record, type));
    onChanged(`Labelled as “${DOC_TYPE_LABEL[type]}”.`);
  };
  const setStatus = async (factId: string, status: "ACCEPTED" | "REJECTED") => {
    await vault.put({ ...record, facts: record.facts.map((f) => (f.id === factId ? { ...f, status } : f)) });
    onChanged(`Fact ${status.toLowerCase()}.`);
  };
  const hl = hlBlock && (format !== "pdf" || (hlBlock.page ?? 1) === page) ? hlBlock.bounds : null;
  return (
    <div className="stack">
      <div><Button variant="ghost" size="sm" icon="arrowLeft" onClick={onBack}>{backLabel}</Button></div>
      <PageHeader eyebrow="Source" title={record.name}
        description={<>{FORMAT_LABEL[format]} · Imported {fmtDate(record.importedAtMs)}{format === "image" ? ` · ${record.width}×${record.height}px` : record.pageCount ? ` · ${plural(record.pageCount, "page")}` : ""} · <span className="mono">sha256 {shortHash(record.sha256)}</span></>} />
      {record.extractionNote && <Callout tone="info" title="Extraction note">{record.extractionNote}</Callout>}

      <div className="source-grid">
        <div className="stack">
        <LabelCard record={record} onSet={setLabel} onLocate={setHighlight} />
        {format === "docx" || format === "text" ? (
          <Card>
            <CardHeader icon="file" title="Original" description={`${FORMAT_LABEL[format]} · no page image. The text lines are the exact extracted text; the original file is kept encrypted.`} />
          </Card>
        ) : (
        <Card className="figure-card">
          <CardHeader icon={format === "pdf" ? "file" : "image"} title="Original" description={format === "pdf" ? "Rendered on this device. Select a fact or line to jump to its page and region." : "Select a fact or line to locate it in the screenshot."}
            actions={format === "pdf" && (record.pageCount ?? 1) > 1 ? (
              <span className="row">
                <Button size="sm" variant="ghost" icon="arrowLeft" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{""}</Button>
                <span className="mono" aria-live="polite">{page}/{record.pageCount}</span>
                <Button size="sm" variant="ghost" icon="chevronRight" aria-label="Next page" disabled={page >= (record.pageCount ?? 1)} onClick={() => setPage((p) => p + 1)}>{""}</Button>
              </span>) : undefined} />
          <div className="figure">
            <div className="figure-inner">
              {url ? <img src={url} alt={format === "pdf" ? `Page ${page} of ${record.name}` : `Original screenshot ${record.name}`} /> : <div className="figure-placeholder"><span className="spinner" aria-hidden /></div>}
              {hl && <div className="box" style={{ left: `${hl.left * 100}%`, top: `${hl.top * 100}%`, width: `${(hl.right - hl.left) * 100}%`, height: `${(hl.bottom - hl.top) * 100}%` }} />}
            </div>
          </div>
        </Card>)}
        </div>

        <div className="stack">
          <Card>
            <CardHeader icon="check" title="Extracted facts" description="Drafts until you accept them. Select a quote to see its source region." />
            {record.facts.length === 0 ? <EmptyState icon="file" title="No facts detected">The OCR text below is still searchable.</EmptyState> : (
              <ul className="list">{record.facts.map((f) => {
                const st = FACT_STATUS[f.status], en = ENGINE[f.engine];
                return (
                  <li key={f.id} className={cx("fact", f.status.toLowerCase(), f.blockId === highlight && "is-active")}>
                    <div style={{ flex: "1 1 240px", minWidth: 0 }}>
                      <button type="button" className="fact-quote" onClick={() => setHighlight(f.blockId)}>“{f.quote}”</button>
                      <div className="fact-meta">
                        <Badge>{f.kind.toLowerCase()}</Badge>
                        <span title={f.ruleId ? `Deterministic rule ${f.ruleId}: ${describeRule(f.ruleId) ?? "retired rule"}` : f.engine}><Badge icon={en.icon}>{en.label}{f.ruleId && <span className="rule-id">{f.ruleId}</span>}</Badge></span>
                        <Badge tone={st.tone} icon={st.icon}>{st.label}</Badge>
                      </div>
                    </div>
                    <span className="row">
                      <Button size="sm" icon="check" className={f.status === "ACCEPTED" ? "is-on" : undefined} aria-pressed={f.status === "ACCEPTED"} onClick={() => setStatus(f.id, "ACCEPTED")}>Accept</Button>
                      <Button size="sm" icon="x" className={f.status === "REJECTED" ? "is-off" : undefined} aria-pressed={f.status === "REJECTED"} onClick={() => setStatus(f.id, "REJECTED")}>Reject</Button>
                    </span>
                  </li>);
              })}</ul>)}
          </Card>

          <Card>
            <CardHeader icon="cpu" title={format === "image" ? "OCR text" : "Document text"} description={`${plural(record.blocks.length, "line")} · read on this device`} />
            <ol className="ocr">{record.blocks.map((b) => (
              <li key={b.id} className={b.id === highlight ? "hl" : ""} tabIndex={0} aria-current={b.id === highlight || undefined}
                onClick={() => setHighlight(b.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setHighlight(b.id); } }}>{b.page && (record.pageCount ?? 0) > 1 ? <span className="ocr-page">p{b.page}</span> : null}{b.text}</li>))}
            </ol>
          </Card>
        </div>
      </div>

      <div className="danger-zone">
        <p><strong>Delete this source</strong>Removes the original file, extracted text, label, facts and index entries from this device.</p>
        <Button variant="danger" icon="trash" loading={deleting} onClick={async () => { setDeleting(true); onChanged((await vault.delete(record.id)) ? "Deleted original file, extracted text, label, facts and index entries." : "Deletion could not be verified!"); }}>
          Delete source and all derived data</Button>
      </div>
    </div>
  );
}

interface AskScope { name: string; ids: string[] }

function Ask({ records: all, vault, online, scope, clearScope }: { records: SourceRecord[]; vault: Vault; online: boolean; scope: AskScope | null; clearScope: () => void }) {
  const records = useMemo(() => (scope ? all.filter((r) => scope.ids.includes(r.id)) : all), [all, scope]);
  const ledger = useMemo(() => new ConsentLedger(() => Date.now()), []);
  const gateway = useMemo(() => new ApprovedCloudGateway(ledger, firebaseCloudClient, () => navigator.onLine), [ledger]);
  const [term, setTerm] = useState("deliver");
  const [question, setQuestion] = useState("What was promised and by when? Do the sources contradict each other?");
  const [names, setNames] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [packet, setPacket] = useState<DisclosurePacket | null>(null);
  const [result, setResult] = useState<{ text: string; claims?: CheckedClaim[] } | null>(null);
  const [sending, setSending] = useState(false);
  const hits: Hit[] = useMemo(() => search(records, term), [records, term]);
  const toggle = (t: string) => { setChosen((c) => (c.includes(t) ? c.filter((x) => x !== t) : [...c, t])); setPacket(null); };

  const preview = () => {
    const userTerms = new Map<string, Category>(names.split(",").map((s) => s.trim()).filter(Boolean).map((n) => [n, "PERSON_NAME"]));
    const { packet: p } = buildDisclosure({
      requestId: crypto.randomUUID(), purpose: `Cloud analysis of ${chosen.length} selected excerpt(s)`,
      task: `${CLOUD_SYSTEM_RULES}\n\nQUESTION: ${question}`, selectedTexts: chosen, userTerms, nowMs: Date.now(),
    });
    ledger.recordPreview(p); setPacket(p); setResult(null);
  };
  const log = (p: DisclosurePacket, state: string) =>
    vault.logDisclosure({ requestId: p.requestId, purpose: p.purpose, payloadHash: p.payloadHash, excerptCount: p.excerpts.length, state, atMs: Date.now() });

  const approve = async (p: DisclosurePacket) => {
    const r = await gateway.execute(p, ledger.approve(p));
    await log(p, r.kind === "answered" ? "RESPONDED" : `${r.kind.toUpperCase()}_${r.reasonCode}`);
    if (r.kind !== "answered") { setResult({ text: r.kind === "blocked" ? `Nothing was sent: ${r.reasonCode}` : `Cloud request failed (${r.reasonCode}). It will not be retried automatically.` }); setPacket(null); return; }
    try {
      const parsed = JSON.parse(r.text) as { answer: string; claims: ModelClaim[]; insufficientEvidence: boolean };
      const disclosed = new Map(p.excerpts.map((e) => [e.alias, e.text]));
      setResult({ text: (parsed.insufficientEvidence ? "⚠ Model reports insufficient evidence. " : "") + parsed.answer, claims: checkGrounding(parsed.claims ?? [], disclosed) });
    } catch { setResult({ text: r.text }); }
    setPacket(null);
  };
  const configured = firebaseConfigured();

  return (
    <div className="stack">
      <PageHeader eyebrow="Ask · consented cloud analysis" title="Ask about your evidence"
        description="Search runs offline. Nothing leaves this device until you have reviewed the exact text and approved a single-use request." />

      {scope && <Callout tone="info" icon="users" title={`Only ${scope.name}`}>
        Searching {scope.ids.length === 1 ? "1 source" : `${scope.ids.length} sources`} from this client. <Button size="sm" variant="ghost" onClick={clearScope}>Search all sources</Button>
      </Callout>}

      <Step n={1} title="Select local evidence" description="Choose only the lines you are willing to share. Search is offline.">
        <div className="stack-sm">
          <SearchInput value={term} onChange={(e) => setTerm(e.target.value)} aria-label="Find evidence" placeholder="Find evidence" />
          <Card style={{ boxShadow: "none" }}>
            {hits.length === 0 ? <EmptyState icon="search" title="No matching lines">{records.length ? "Try another term." : "Import screenshots in the Vault first."}</EmptyState> : (
              <ul className="list scroll-list">{hits.map((h) => {
                const on = chosen.includes(h.text);
                return (
                  <li key={h.blockId}><label className={cx("check-row", on && "is-checked")}>
                    <input type="checkbox" className="checkbox" checked={on} onChange={() => toggle(h.text)} /> <span>{h.text}</span>
                  </label></li>);
              })}</ul>)}
          </Card>
          <p className="small muted tabular">{plural(chosen.length, "excerpt")} selected</p>
        </div>
      </Step>

      <Step n={2} title="Frame the question" description="Names you list are replaced with placeholders before anything is shown or sent.">
        <div className="form-grid">
          <Field label="Question"><textarea className="textarea" value={question} onChange={(e) => { setQuestion(e.target.value); setPacket(null); }} /></Field>
          <Field label="Names to hide (comma-separated)" hint="Emails, URLs, phone, card and account numbers are detected and hidden automatically.">
            <input className="input" value={names} onChange={(e) => { setNames(e.target.value); setPacket(null); }} placeholder="e.g. Alex Doe, Jordan" />
          </Field>
          <div className="row"><Button variant="primary" icon="eyeOff" disabled={!chosen.length} onClick={preview}>Preview cloud request</Button>
            {!chosen.length && <span className="small muted">Select at least one excerpt first.</span>}</div>
        </div>
      </Step>

      {packet && (
        <ApprovalSheet packet={packet} configured={configured} online={online} sending={sending}
          onCancel={async () => { await log(packet, "CANCELLED"); setPacket(null); setResult({ text: "Cancelled. Nothing was sent." }); }}
          onApprove={async () => { setSending(true); try { await approve(packet); } finally { setSending(false); } }}
          approveLabel={`Approve & send ${plural(packet.excerpts.length, "excerpt")}`} />)}

      {result && (
        <Card>
          <CardHeader icon="ask" title="Answer" description="Generated in the cloud — verify each claim against your sources."
            actions={result.claims ? <Badge tone="info" icon="cloud">IN_CLOUD</Badge> : undefined} />
          <div className="card-body"><p className="answer-text">{result.text}</p></div>
          {result.claims && result.claims.length > 0 && (
            <ul className="list" style={{ borderTop: "1px solid var(--color-divider)" }}>{result.claims.map((c, i) => {
              const g = GROUNDING[c.label];
              return (
                <li key={i} className="list-row" style={{ alignItems: "flex-start" }}>
                  <Badge tone={g.tone} icon={g.icon}>{g.label}</Badge>
                  <span className="list-main"><span className="list-title wrap">{c.claim.text}</span>
                    <span className="list-meta mono">{c.claim.aliases.join(", ")} {c.problems.join(" ")}</span></span>
                </li>);
            })}</ul>)}
        </Card>)}
    </div>
  );
}

function Status({ vault, online }: { vault: Vault; online: boolean }) {
  const [state, setState] = useState<LocalModelState | "checking">("checking");
  const [probe, setProbe] = useState<string>("");
  const [probing, setProbing] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [log, setLog] = useState<DisclosureLog[]>([]);
  const refresh = useRef(async () => { setState(await localModelState()); setLog(await vault.disclosures()); });
  useEffect(() => { void refresh.current(); }, []);
  const configured = firebaseConfigured();
  const ms = MODEL_STATE[state];
  return (
    <div className="stack">
      <PageHeader eyebrow="System" title="Status & disclosures" description="What runs where, and a hash-only record of every cloud request." />

      <Card>
        <CardHeader icon="cpu" title="Capabilities" />
        <dl className="dl">
          <div><dt>OCR</dt><dd><Badge tone="good" icon="cpu">On this device</Badge><span className="muted">Tesseract (self-hosted WASM)</span></dd></div>
          <div><dt>Local AI</dt><dd><Badge tone={ms.tone} dot>{ms.label}</Badge><span className="muted">Gemini Nano in Chrome via Firebase AI Logic</span><code>ONLY_ON_DEVICE</code></dd></div>
          <div><dt>Network</dt><dd>{online ? <Badge tone="good" dot>Online</Badge> : <><Badge tone="warn" dot>Offline</Badge><span className="muted">Cloud analysis unavailable; local features keep working</span></>}</dd></div>
          <div><dt>Firebase</dt><dd>{configured ? <Badge tone="good" icon="check">Configured</Badge> : <Badge tone="neutral" icon="x">Not configured</Badge>}</dd></div>
          <div><dt>App Check</dt><dd>{{
            recaptcha: <Badge tone="good" icon="check">reCAPTCHA Enterprise</Badge>,
            debug: <><Badge tone="warn" dot>Debug token</Badge><span className="muted">localhost only</span></>,
            none: <><Badge tone="neutral" icon="x">Not configured</Badge><span className="muted">Cloud analysis will be refused; local features keep working</span></>,
          }[appCheckMode()]}</dd></div>
        </dl>
        <div className="card-footer">
          <span className="small muted">The local model must be downloaded once before on-device analysis.</span>
          <div className="row">
            <Button icon="download" disabled={state !== "downloadable" || !configured} onClick={async () => { await initializeLocalModel((p) => setProgress(p)); await refresh.current(); }}>Download model</Button>
            <Button icon="play" loading={probing} onClick={async () => { setProbing(true); setProbe("Running on-device probe…"); setProbe(await probeOnDevice()); setProbing(false); }}>Run on-device probe</Button>
          </div>
        </div>
        {(progress !== null || probe) && (
          <div className="card-body stack-sm" style={{ borderTop: "1px solid var(--color-divider)" }}>
            {progress !== null && (
              <div className="stack-sm" style={{ gap: 6 }}>
                <div className="row-between small"><span className="muted">Model download</span><span className="tabular">{Math.round(progress * 100)}%</span></div>
                <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label="Model download"><span style={{ width: `${progress * 100}%` }} /></div>
              </div>)}
            {probe && <pre className="payload">{probe}</pre>}
          </div>)}
      </Card>

      <Card>
        <CardHeader icon="lock" title="Disclosure log" description="Hashes only — no content is stored about what was sent." />
        {log.length === 0 ? <EmptyState icon="send" title="No cloud requests yet">Every approved, blocked or cancelled request is recorded here.</EmptyState> : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th scope="col">Time</th><th scope="col">State</th><th scope="col" className="num">Excerpts</th><th scope="col">Payload hash</th></tr></thead>
              <tbody>{log.map((d) => (
                <tr key={d.requestId}>
                  <td className="tabular">{fmtDate(d.atMs)}</td>
                  <td><Badge tone={disclosureTone(d.state)} dot>{d.state}</Badge></td>
                  <td className="num">{d.excerptCount}</td>
                  <td><span className="hash">{shortHash(d.payloadHash)}</span></td>
                </tr>))}
              </tbody>
            </table>
          </div>)}
      </Card>
    </div>
  );
}

const FORMAT_LABEL: Record<NonNullable<SourceRecord["format"]>, string> = { image: "Screenshot", pdf: "PDF", docx: "Word document", text: "Text file" };
const LABEL_ENGINE: Record<DocLabel["engine"], string> = { RULE_BASED: "rules", ON_DEVICE: "on-device model", USER: "you" };

function LabelBadge({ label }: { label: DocLabel }) {
  const confirmed = label.status === "CONFIRMED";
  return <span title={confirmed ? "Confirmed by you" : `Suggested by ${LABEL_ENGINE[label.engine]} · ${label.confidence} confidence`}>
    <Badge tone={confirmed ? "good" : "info"} icon={confirmed ? "check" : undefined}>{DOC_TYPE_LABEL[label.type]}{confirmed ? "" : " · suggested"}</Badge>
  </span>;
}

function LabelCard({ record, onSet, onLocate }: { record: SourceRecord; onSet: (t: DocType) => void; onLocate: (blockId: string) => void }) {
  const label = record.label;
  if (!label) return null;
  const confirmed = label.status === "CONFIRMED";
  return (
    <Card>
      <CardHeader icon="key" title="Document type"
        description={confirmed ? (label.engine === "USER" ? "Set by you." : `Suggested by ${LABEL_ENGINE[label.engine]}, confirmed by you.`)
          : `Suggested by ${LABEL_ENGINE[label.engine]} (${label.confidence} confidence). Confirm or change it.`} />
      <div className="card-body">
      <div className="label-row">
        <LabelBadge label={label} />
        <select className="input label-select" aria-label="Document type" value={label.type} onChange={(e) => onSet(e.target.value as DocType)}>
          {DOC_TYPES.map((t) => <option key={t} value={t}>{DOC_TYPE_LABEL[t]}</option>)}
        </select>
        {!confirmed && <Button size="sm" icon="check" onClick={() => onSet(label.type)}>Confirm</Button>}
      </div>
      {label.evidence.length > 0 && (
        <div className="label-evidence">
          <p className="muted">Why: these exact words were found in the source.</p>
          <ul className="row">{label.evidence.map((e, i) => (
            <li key={i}><button type="button" className="evidence-chip" onClick={() => onLocate(e.blockId)} title={`cue: ${e.cue}`}>“{e.quote}”</button></li>))}
          </ul>
        </div>)}
      </div>
    </Card>
  );
}
