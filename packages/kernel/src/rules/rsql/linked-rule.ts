// A linked table as a derived rule reads it (06-derived «Time dependence»; 04-contract «Reading linked tables»): its
// compiled fields and time, seen as a base table's so that the rule is analyzed and printed as any
// other, with no physical table. Its rows are fetched from its provider when the rule is evaluated
// (always at read: the rule is `time_dependency: "now"`) and given to the evaluation as a parameter
// row set (evaluate.ts `logicalTable`).

import type {
  CompiledBaseTable,
  CompiledLinkedTable,
  CompiledTable,
} from "@fluxvita/saveslot-contract-core";

/** The name a linked table's view stands under: never a physical table's (`t_…`, `d_…`). */
const VIEW = (id: string) => `linked_${id}`;

/** A linked table seen as a base table by a rule: its fields and time, no physical table. */
export function linkedRuleTable(t: CompiledLinkedTable): CompiledBaseTable {
  return {
    id: t.id,
    name: t.name,
    kind: "base",
    description: t.description,
    physical: { table: VIEW(t.id) },
    time: t.time,
    fields: t.fields,
  } as unknown as CompiledBaseTable;
}

/** The linked tables of a slot as a rule sees them. */
export function linkedRuleTables(tables: readonly CompiledTable[]): CompiledBaseTable[] {
  return tables.filter((t): t is CompiledLinkedTable => t.kind === "linked").map(linkedRuleTable);
}

/** Whether a table a rule reads is a linked table's view. */
export function isLinkedView(t: { readonly physical: { readonly table: string } }): boolean {
  return /^linked_t[1-9][0-9]{0,8}$/.test(t.physical.table);
}
