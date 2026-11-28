import { Button, Card, CardHeader, PageHeader } from "./components";
import { Icon, type IconName } from "./icons";

const PILLARS: { icon: IconName; title: string; text: string }[] = [
  { icon: "lock", title: "Stays on your device", text: "Screenshots, PDFs and documents are read, labelled and stored encrypted in this browser. Nothing is uploaded on import." },
  { icon: "check", title: "Every fact has proof", text: "Each date, amount or commitment quotes the exact source text. One click opens the highlighted region in the original." },
  { icon: "eyeOff", title: "Cloud only with consent", text: "When you want cloud help, you see exactly what would be sent, with personal data redacted. Nothing leaves until you approve it." },
];

const STEPS = [
  ["Import evidence you choose", "Drop, paste or pick screenshots, PDFs, DOCX or text. SOVEREIGN never reads your inbox or accounts."],
  ["Understand it locally", "On-device OCR and Gemini Nano extract parties, dates, amounts and commitments as drafts you accept or reject."],
  ["See each client at a glance", "Open commitments, what is overdue, and where two sources contradict each other."],
  ["Ask and draft with citations", "Search offline, ask grounded questions, and get follow-up drafts that cite their evidence. You send them, not the app."],
] as const;

export function Home({ loadDemo, goImport, goClients, busy }: { loadDemo: () => void; goImport: () => void; goClients: () => void; busy: boolean }) {
  return (
    <div className="stack">
      <PageHeader eyebrow="Your clients' private memory" title="What you promised, the proof, and the right follow-up"
        description="SOVEREIGN helps consultants, freelancers and account managers keep track of client commitments scattered across contracts, emails, chat screenshots and notes, without pasting confidential material into a cloud chatbot."
        actions={<div className="row">
          <Button variant="primary" icon="play" loading={busy} onClick={loadDemo}>Load synthetic demo</Button>
          <Button icon="upload" onClick={goImport}>Import files</Button>
        </div>} />

      <div className="home-grid">
        {PILLARS.map((p) => (
          <Card key={p.title}>
            <CardHeader icon={p.icon} title={p.title} as="h3" description={p.text} />
          </Card>))}
      </div>

      <Card>
        <CardHeader icon="info" title="How it works" />
        <ol className="list">{STEPS.map(([title, text], i) => (
          <li key={title} className="list-row" style={{ alignItems: "flex-start" }}>
            <span className="step-n" aria-hidden>{i + 1}</span>
            <span className="list-main"><span className="list-title wrap">{title}</span><span className="list-meta wrap">{text}</span></span>
          </li>))}
        </ol>
        <div className="card-footer">
          <span className="small muted"><Icon name="shield" size={13} /> Draft-only: SOVEREIGN never sends messages or takes actions for you.</span>
          <Button size="sm" variant="ghost" icon="users" onClick={goClients}>Go to clients</Button>
        </div>
      </Card>
    </div>
  );
}
