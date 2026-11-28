import { describe, expect, it } from "vitest";
import { ruleBasedExtract } from "../src/core/extraction";
import { classifyDocument, keyFields } from "../src/core/doctype";
import { parseDate } from "../src/core/relationships";
import { describeRule, KEY_FIELD_RULES, RULES } from "../src/core/rules";
import type { OcrBlock } from "../src/core/types";

const NOW = new Date(2026, 10, 18).getTime();
const one = (text: string): OcrBlock[] => [{ id: "b1", text, bounds: null, order: 0 }];
const hits = (text: string) => ruleBasedExtract(one(text)).map((f) => [f.ruleId, f.quote]);

describe("rule table", () => {
  it("has unique ids, global patterns and a description for every id", () => {
    const ids = [...RULES.map((r) => r.id), ...Object.keys(KEY_FIELD_RULES)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of RULES) expect(r.pattern.flags).toContain("g");
    for (const id of ids) expect(describeRule(id)).toBeTruthy();
    expect(describeRule("NOPE")).toBeUndefined();
  });

  // One positive example per rule: proves each rule fires on its own and tags its id.
  const examples: Record<string, [string, string]> = {
    DATE_ISO: ["Paid on 2026-03-15 by card", "2026-03-15"],
    DATE_DMY_SLASH: ["Fecha: 15/03/2026", "15/03/2026"],
    DATE_EN_MONTH: ["Delivery by Mar 15, 2026", "Mar 15, 2026"],
    DATE_ES_LONG: ["Entrega el 15 de marzo de 2026", "15 de marzo de 2026"],
    DATE_ES_ABBR: ["Vence 15 dic. 2026", "15 dic. 2026"],
    AMOUNT_SYMBOL: ["Total $1.500.000", "$1.500.000"],
    AMOUNT_CODE_SUFFIX: ["Refund 129.00 USD", "129.00 USD"],
    AMOUNT_CODE_PREFIX: ["Saldo COP 2.300.000", "COP 2.300.000"],
    AMOUNT_ES_WORD: ["Pago de 850.000 pesos", "850.000 pesos"],
    COMMITMENT_EN: ["Support: we will refund the order. Thanks", "we will refund the order"],
    COMMITMENT_ES: ["Hola. Nos comprometemos a entregar el informe. Gracias", "Nos comprometemos a entregar el informe"],
  };
  it.each(RULES.map((r) => r.id))("%s matches its example", (id) => {
    const ex = examples[id];
    expect(ex, `add an example for ${id}`).toBeDefined();
    expect(hits(ex![0])).toContainEqual([id, ex![1]]);
  });

  it("every span is an exact slice of its block", () => {
    const text = "Se entregará el 3 de abril; recibirá $1.200.000 pesos o USD 300.00 el 2026-04-10.";
    for (const f of ruleBasedExtract(one(text))) expect(text.slice(f.start, f.end)).toBe(f.quote);
  });

  it("collapses overlapping spans of one kind to the longest, keeps different kinds", () => {
    expect(hits("Abono de $1.500.000 pesos")).toEqual([["AMOUNT_ES_WORD", "$1.500.000 pesos"]]);
    expect(hits("COP $1.500.000")).toEqual([["AMOUNT_CODE_PREFIX", "COP $1.500.000"]]);
    const kinds = ruleBasedExtract(one("Enviaremos el contrato el 2 de mayo")).map((f) => f.kind);
    expect(kinds).toEqual(["COMMITMENT", "DATE"]);
  });

  it("is deterministic: same input, same output", () => {
    const text = "Garantizamos la entrega antes del 30 de noviembre de 2026 por 1.000 euros.";
    expect(ruleBasedExtract(one(text))).toEqual(ruleBasedExtract(one(text)));
  });

  it("respects Spanish word edges (accents) and avoids false positives", () => {
    expect(hits("Se entregarán los equipos")).toEqual([["COMMITMENT_ES", "Se entregarán los equipos"]]);
    expect(hits("El 15 de marzones no es fecha")).toEqual([]);
    expect(hits("Reunión con 3 personas")).toEqual([]);
    expect(hits("Mencionó que recibiría algo")).toEqual([]);
  });

  it("key-field rules carry their own ids", () => {
    const inv = [
      { id: "i1", text: "FACTURA No. 991", bounds: null, order: 0 },
      { id: "i2", text: "Fecha de vencimiento: 15 de enero de 2027", bounds: null, order: 1 },
      { id: "i3", text: "Total a pagar: $2.380.000", bounds: null, order: 2 },
    ];
    const type = classifyDocument(inv).type;
    expect(type).toBe("INVOICE");
    const k = keyFields(type, inv).map((f) => [f.kind, f.ruleId]);
    expect(k).toContainEqual(["TOTAL", "KEY_TOTAL"]);
  });
});

describe("Spanish dates are parsed for due dates", () => {
  it("long, short and yearless forms", () => {
    expect(parseDate("15 de marzo de 2026", NOW)).toBe(new Date(2026, 2, 15).getTime());
    expect(parseDate("1 de septiembre del 2027", NOW)).toBe(new Date(2027, 8, 1).getTime());
    expect(parseDate("3 set 2026", NOW)).toBe(new Date(2026, 8, 3).getTime());
    expect(parseDate("2 de mayo", NOW)).toBe(new Date(2026, 4, 2).getTime());
    expect(parseDate("31 dic. 2026", NOW)).toBe(new Date(2026, 11, 31).getTime());
  });
});
