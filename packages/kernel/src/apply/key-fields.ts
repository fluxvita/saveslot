// A state table's natural key (03-data-model/05-time «Writing by entity_key»): its fields and the token
// keys compare by. Apart from ./entity-keys.ts so that what plans changes may ask whether a table
// keeps entity keys without importing what reads the store.

import {
  type CompiledBaseField,
  type CompiledBaseTable,
  canonicalize,
  type FieldId,
  type FieldValue,
  type JcsValue,
} from "@fluxvita/saveslot-contract-core";

/** The table's key fields, in the order `entity_key` lists them (none: not a keyed table). */
export function keyFields(t: CompiledBaseTable): CompiledBaseField[] {
  const ids = ("entity_key" in t ? t.entity_key : undefined) ?? [];
  return ids.map((id) => t.fields.find((f) => f.id === id) as CompiledBaseField);
}

/** Whether `entity_keys` keeps the entities of `t`: a state table with `entity_key`. */
export function keyedTable(t: CompiledBaseTable): boolean {
  return t.time.type === "state" && keyFields(t).length > 0;
}

/** A key as a token comparable for equality: its values in the order of `entity_key`, as JCS. */
export function keyToken(t: CompiledBaseTable, key: Readonly<Record<FieldId, FieldValue>>): string {
  return canonicalize(keyFields(t).map((f) => (key[f.id] ?? null) as JcsValue));
}
