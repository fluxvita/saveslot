// A draft whose schema document would not fit a result over MCP, and is larger than the slot's
// now, is refused (04-contract `schema_draft` «too_large», `schema_document`): `slot_definition`
// gives a slot's document whole, so past the budget an Agent with only MCP could not read it back,
// nor change it. By contract-core's fixed measure, the same from every entry; never less than the
// text MCP gives. A slot already over it can still be trimmed: a draft no larger than now passes.

import {
  type CompiledSchema,
  type JsonValue,
  RESULT_BUDGET,
  schemaDocumentBytes,
} from "@fluxvita/saveslot-contract-core";
import { ruleTexts, ruleTextsOf } from "../read/documents.ts";
import { actors } from "../read/timeline.ts";
import { documentOf } from "../schema/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { SchemaDraftError } from "./schema-common.ts";

/** The name `slot_definition` shows for who set the slot's policy: its name, else its ID. */
async function nameOf(tx: ReadTx, principal: string): Promise<string> {
  const a = (await actors(tx, [principal])).get(principal) as { name?: string } | undefined;
  return a?.name ?? principal;
}

/**
 * Refuses the draft when the document it would make is over the budget by the measure, and
 * larger than the slot's now (none for a slot it creates).
 */
export async function refuseTooLargeDocument(
  tx: ReadTx,
  o: {
    /** The definition the draft compiled to, its version, and the draft as submitted. */
    readonly compiled: CompiledSchema;
    readonly sv: number;
    readonly draft: JsonValue;
    /** The slot's current definition and version; none when the draft creates the slot. */
    readonly current?: { readonly compiled: CompiledSchema; readonly sv: number };
    /** Who set the slot's policy (the creator, for a slot the draft creates). */
    readonly policySetBy: string;
  },
): Promise<void> {
  const names = [await nameOf(tx, o.policySetBy)];
  const inEffect = o.current !== undefined ? await ruleTextsOf(tx, o.compiled.slot) : new Map();
  const own = ruleTexts(o.draft, o.compiled);
  // Its `base_version` the larger of the versions it may give (the slot's now while the draft
  // waits, its own once it took effect): the longer number, so the measure is not the less.
  const after = documentOf(
    o.compiled,
    Math.max(o.current?.sv ?? 0, o.sv),
    (id) => own.get(id) ?? inEffect.get(id),
  );
  const actual = schemaDocumentBytes(after, names);
  if (actual <= RESULT_BUDGET) return;
  if (o.current !== undefined) {
    const before = documentOf(o.current.compiled, o.current.sv, (id) => inEffect.get(id));
    if (actual <= schemaDocumentBytes(before, names)) return;
  }
  throw new SchemaDraftError(
    "too_large",
    "the schema document would not fit slot_definition's result",
    { reason: "schema_document", limit_bytes: RESULT_BUDGET, actual_bytes: actual } as never,
  );
}
