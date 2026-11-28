import { Ajv2020 } from "ajv/dist/2020.js";
import formatsPlugin from "ajv-formats";

// ajv-formats ships CJS; normalise default-export interop across bundlers.
const addFormats = ((formatsPlugin as unknown as { default?: typeof formatsPlugin }).default ?? formatsPlugin);
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "schemas", "v1");

export const ENTITY_SCHEMAS = {
  source: "source.schema.json",
  sourceFragment: "source-fragment.schema.json",
  evidenceSpan: "evidence-span.schema.json",
  claim: "claim.schema.json",
  knowledgeLink: "knowledge-link.schema.json",
  decision: "decision.schema.json",
  policyDecision: "policy-decision.schema.json",
  disclosureRequest: "disclosure-request.schema.json",
  approval: "approval.schema.json",
  actionProposal: "action-proposal.schema.json",
  auditEvent: "audit-event.schema.json",
} as const;
export type EntityKind = keyof typeof ENTITY_SCHEMAS;

const BASE = "https://schemas.altamira.dev/context-os/v1/";

function buildAjv() {
  const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false, strictTypes: false });
  addFormats(ajv);
  for (const file of readdirSync(SCHEMA_DIR).filter((f) => f.endsWith(".schema.json"))) {
    ajv.addSchema(JSON.parse(readFileSync(join(SCHEMA_DIR, file), "utf8")));
  }
  return ajv;
}

let ajvSingleton: ReturnType<typeof buildAjv> | undefined;

export interface SchemaResult {
  valid: boolean;
  errors: string[];
}

export function validateEntity(kind: EntityKind, record: unknown): SchemaResult {
  ajvSingleton ??= buildAjv();
  const validate = ajvSingleton.getSchema(BASE + ENTITY_SCHEMAS[kind]);
  if (!validate) throw new Error(`schema not loaded: ${kind}`);
  const valid = validate(record) as boolean;
  return {
    valid,
    errors: (validate.errors ?? []).map((e: { instancePath: string; message?: string }) => `${e.instancePath || "/"} ${e.message ?? ""}`.trim()),
  };
}
