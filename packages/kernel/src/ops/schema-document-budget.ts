// A draft whose schema document would not fit a result over MCP, where the slot's now does (or the
// draft creates the slot), is refused (04-contract `schema_draft` «too_large», `schema_document`): `slot_definition`
// gives a slot's document whole, so past the budget an Agent with only MCP could not read it back,
// nor change it. By contract-core's fixed measure, the same from every entry; never less than the
// text MCP gives. A slot already over it is not held to it: its drafts pass, larger or smaller.

import {
  type CompiledSchema,
  documentTooLarge,
  type JsonValue,
  RESULT_BUDGET,
  schemaDocumentBytes,
} from "@fluxvita/saveslot-contract-core";
import { ruleTexts, ruleTextsOf } from "../read/documents.ts";
import { documentOf } from "../schema/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { SchemaDraftError } from "./schema-common.ts";

/**
 * The document `slot_definition` gives once the draft is in: its rule texts the draft's own, else
 * those in effect; its `base_version` the larger of the versions it may hold (the slot's now while
 * the draft waits, its own once it took effect): the longer number, so the measure is not the less.
 */
export function documentAfter(
  compiled: CompiledSchema,
  sv: number,
  currentSv: number | undefined,
  texts: (id: string) => string | undefined,
): Record<string, unknown> {
  return documentOf(compiled, Math.max(currentSv ?? 0, sv), texts);
}

/**
 * Refuses the draft when the document it would make is over the budget by the measure, and
 * the slot's now (none for a slot it creates) is not.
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
  },
): Promise<void> {
  const inEffect = o.current !== undefined ? await ruleTextsOf(tx, o.compiled.slot) : new Map();
  const own = ruleTexts(o.draft, o.compiled);
  const after = documentAfter(
    o.compiled,
    o.sv,
    o.current?.sv,
    (id) => own.get(id) ?? inEffect.get(id),
  );
  const actual = schemaDocumentBytes(after);
  if (actual <= RESULT_BUDGET) return;
  const before =
    o.current !== undefined
      ? schemaDocumentBytes(documentOf(o.current.compiled, o.current.sv, (id) => inEffect.get(id)))
      : undefined;
  if (!documentTooLarge(actual, before)) return;
  throw new SchemaDraftError(
    "too_large",
    "the schema document would not fit slot_definition's result",
    {
      reason: "schema_document",
      limit_bytes: RESULT_BUDGET,
      actual_bytes: actual,
    },
  );
}
