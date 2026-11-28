/**
 * Synthetic demo client ("Lumen Analytics"). Every name, address and amount is fictional.
 * Dates are relative to today so the demo always shows overdue, due-soon and future items.
 * The files go through the normal import pipeline (sniff → OCR/text → local extraction).
 */
const DAY = 86_400_000;
const fmt = (offsetDays: number, now: number) =>
  new Date(now + offsetDays * DAY).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

export function demoTexts(now = Date.now()) {
  const d = (n: number) => fmt(n, now);
  const sow = [
    "SYNTHETIC DEMO DATA - STATEMENT OF WORK",
    "Client: Lumen Analytics",
    "Provider: Northbeam Consulting",
    `Effective date: ${d(-60)}`,
    "Scope: data audit and reporting dashboard for the Lumen sales team.",
    `Deliverable 1: The Phase 1 data audit report will be delivered by ${d(12)}.`,
    "Deliverable 2: Weekly status calls will be held every Tuesday.",
    "Fees: $18,000 USD for Phase 1, invoiced on delivery.",
    "Termination: either party may terminate with 30 days written notice.",
  ].join("\n");
  const notes = [
    "SYNTHETIC DEMO DATA - Meeting notes: kickoff",
    "Client: Lumen Analytics",
    `Date: ${d(-20)}`,
    "Attendees: Dana Ruiz (Lumen), Alex Moreno (Northbeam)",
    `- We will deliver the Phase 1 data audit report by ${d(26)}.`,
    `- We will send the access request checklist by ${d(-8)}.`,
    "- Dana confirmed the sales team uses the CRM export as the source of truth.",
    "- Open question: who approves the final dashboard metrics?",
  ].join("\n");
  const email = [
    "From: Dana Ruiz <dana@lumen-analytics.example>",
    "To: Alex Moreno <alex@northbeam.example>",
    "Subject: Dashboard prototype",
    `Date: ${d(-3)}`,
    "Hi Alex, thanks for the call.",
    `You said we will receive the revised dashboard prototype by ${d(-2)}.`,
    `As agreed, we will review the prototype by ${d(4)}.`,
    "Best, Dana",
  ];
  return { sow, notes, email };
}

/** Renders the email as a PNG "screenshot" so the demo also exercises local OCR. */
async function renderScreenshot(lines: string[]): Promise<Blob> {
  const scale = 2, w = 900, lh = 34, pad = 36, h = pad * 2 + lines.length * lh + 30;
  const canvas = document.createElement("canvas");
  canvas.width = w * scale; canvas.height = h * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#94a3b8"; ctx.font = "13px Helvetica, Arial, sans-serif";
  ctx.fillText("SYNTHETIC DEMO DATA", pad, pad - 8);
  ctx.fillStyle = "#111827"; ctx.font = "20px Helvetica, Arial, sans-serif";
  lines.forEach((l, i) => ctx.fillText(l, pad, pad + 22 + i * lh));
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("canvas"))), "image/png"));
}

export async function demoFiles(now = Date.now()): Promise<File[]> {
  const { sow, notes, email } = demoTexts(now);
  return [
    new File([sow], "synthetic-lumen-statement-of-work.txt", { type: "text/plain" }),
    new File([notes], "synthetic-lumen-kickoff-notes.txt", { type: "text/plain" }),
    new File([await renderScreenshot(email)], "synthetic-lumen-email-screenshot.png", { type: "image/png" }),
  ];
}
