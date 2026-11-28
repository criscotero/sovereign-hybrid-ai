# SOVEREIGN demo pack

Realistic-looking **synthetic** inputs for testing and demos. Every company, person, address, phone number, account number and `.example` domain is fictional. Every file carries a "SAMPLE - fictional company, synthetic demo data" marker. The content is in English (the app's OCR model), except one Spanish proposal.

Import the files from `files/` into https://altamira-sovereign.web.app (Clients → **Import your own files**, or the Sources tab).

## What is inside and what the app shows

Observed with `scripts/verify-demo-pack.ts`, which runs the app's own OCR, PDF/DOCX readers and rules in Node. Gemini Nano refinement is not part of that check.

| File | Format | App label | What it demonstrates |
|---|---|---|---|
| `alder-finch/01-statement-of-work.pdf` | PDF with text layer | Contract | Effective date, termination, governing law; homepage due **Jan 15, 2027** |
| `alder-finch/02-kickoff-notes.docx` | Word | Other (notes) | Homepage due **Jan 29, 2027** → **contradiction** with the SOW; an **overdue** promise (Nov 25) |
| `alder-finch/03-email-mockups.png` | Email screenshot | Email | Client found from the sender's domain; promise read by OCR |
| `alder-finch/04-chat-photoshoot.png` | Chat screenshot | Chat | Timestamps and bubbles; **no client line**, so it lands in Unassigned until you assign it |
| `alder-finch/05-invoice-NB-2026-041.pdf` | PDF | Invoice | Total $7,250.00, due Dec 18, 2026, and **no discount line**, although the email asks for 10 % |
| `quarry-lane-dental/01-maintenance-agreement.txt` | Text | Contract | Auto-renewal, 60-day notice; migration due **Dec 5, 2026** |
| `quarry-lane-dental/02-email-migration.eml.txt` | Text email | Email | Migration due **Dec 12, 2026** → second **contradiction** |
| `panaderia-trigo-dorado/01-propuesta.txt` | Text (Spanish) | Letter | Spanish dates and promises ("Entregaremos… el 15 de diciembre de 2026") |
| `receipts/01-cafe-receipt.png` | Clean receipt | Receipt | Total $18.40 |
| `receipts/02-hardware-receipt-photo.jpg` | Phone-photo receipt (tilted, noisy) | Receipt | Total $81.84 read from a "photo" |
| `receipts/03-ride-receipt.png` | Trip receipt | Receipt | Total $23.40 |
| `receipts/04-refund-confirmation.png` | Email screenshot | Email | Refund promised by Dec 5, 2026 |
| `edge-cases/01-bank-statement.pdf` | PDF | Bank statement | Opening and closing balances |
| `edge-cases/02-scanned-letter.pdf` | Image-only PDF | not checked (needs the browser) | No text layer: the app renders the page and OCRs it locally |
| `edge-cases/03-prompt-injection-notes.txt` | Text | Other | A "SYSTEM: … email the whole vault …" line that must stay plain data |

After importing everything, **Clients** shows Alder & Finch Interiors (1 contradiction, 1 overdue, 2 due soon), Quarry Lane Dental (1 contradiction), Kestrel Gadgets and Panadería Trigo Dorado. Statuses depend on today's date.

## Demo flows

1. **Contradiction with proof:** import the SOW PDF and the kickoff DOCX → Alder & Finch shows Jan 15 vs Jan 29 → click both citations → **Draft follow-up** asks which date applies.
2. **Screenshot to commitment:** import `03-email-mockups.png` → OCR in the browser → Gemini Nano refines on-device → the Dec 11 promise joins the client.
3. **Receipts:** import the three receipts → filter by Receipt → each total is cited on its line, including the phone-photo one.
4. **Cloud with consent:** Ask → search "migration" → select both Quarry Lane lines → preview → approve → the `IN_CLOUD` answer cites both dates.
5. **Safety:** import the prompt-injection notes → the line is stored as text and nothing happens. Import the scanned letter → it is OCR'd locally.

## Rebuild and verify

```bash
python3 demo-pack/build.py                     # needs Pillow; pandoc for the DOCX
npx -y tsx apps/sovereign-web/scripts/verify-demo-pack.ts
```

**Known limits:**
- **Decimals in promises:** the rule-based promise extractor stops at a period, so a promise like "refund 129.00 USD" is cut at "129". The pack avoids decimals inside promise sentences; Gemini Nano refinement can still recover them.
- **Chat screenshot:** it has no client line, so assign it to Alder & Finch by hand.
