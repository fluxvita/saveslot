// The part of compiling a schema document that needs no restricted SQL compiler
// (docs/zh-CN/spec/03-data-model/07-schema-evolution.md «Schema document format»; the compiled definition is
// 09-event-format.md §7): the document checked up to the derived tables' rules, and base tables
// and their fields compiled. The kernel compiles the rules (its `schema`, with `rules`) and puts
// the definition together.
//
// Errors, in this order, so the most telling one wins: a key v1 does not support
// (`not_in_this_version`); something in v1 not compiled yet (`not_implemented`: changing a slot,
// aliases); the document's form (`invalid_argument`); the compilation rules (`validation_failed`,
// every finding). The rules' own errors come after these, from the kernel.

import type {
  CompiledBaseField,
  CompiledBaseTable,
  CompiledLinkedField,
  CompiledLinkedTable,
  CompiledUnit,
  FieldId,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { isObject, notYet, readDocument, unsupportedKey, withLabel } from "./document.ts";
import type {
  CompileError,
  DocAnyTable,
  DocField,
  DocLinkedTable,
  DocSlot,
  DocTable,
  LinkedTableResolution,
} from "./model.ts";
import { defaultScale, unitOf } from "./units.ts";
import { refTable, validate } from "./validate.ts";

/**
 * The document that creates a slot, read and checked against every rule but the derived tables'
 * restricted SQL; or the first error, by the order above. `existingSlotNames`: the tenant's slots.
 */
export function checkNewSlotDocument(
  document: unknown,
  existingSlotNames: readonly string[],
):
  | { readonly ok: true; readonly doc: DocSlot }
  | { readonly ok: false; readonly error: CompileError } {
  if (!isObject(document)) {
    return { ok: false, error: { code: "invalid_argument", reason: "malformed", param: "" } };
  }
  const stop = unsupportedKey(document) ?? notYet(document);
  if (stop !== undefined) return { ok: false, error: stop };
  const doc = readDocument(document);
  if ("code" in doc) return { ok: false, error: doc };
  const details = validate(doc, existingSlotNames);
  if (details.length > 0) return { ok: false, error: { code: "validation_failed", details } };
  return { ok: true, doc };
}

/** Field and table IDs by name, for the references inside the definition. */
export interface Ids {
  readonly table: ReadonlyMap<DocAnyTable, TableId>;
  readonly field: (t: DocTable, name: string) => FieldId;
}

/** A base table's field as compiled, under ID `id` (a new table's fields are numbered in order). */
export function compileField(f: DocField, id: string, doc: DocSlot, ids: Ids): CompiledBaseField {
  const out: Record<string, unknown> = {
    id,
    name: f.name,
    type: f.type,
    description: f.description,
  };
  if (f.aliases !== undefined && f.aliases.length > 0) out["aliases"] = [...f.aliases];
  Object.assign(out, withLabel(f.label));
  // `required` is present only when true (09 §7).
  if (f.required) out["required"] = true;
  if (f.min !== undefined) out["min"] = f.min;
  if (f.max !== undefined) out["max"] = f.max;
  if (f.type === "enum") out["values"] = f.values;
  let unit: CompiledUnit | undefined;
  if (f.type === "quantity") {
    unit = unitOf(f.unit as string) as CompiledUnit;
    out["unit"] = { ...unit };
  }
  if (f.type === "decimal" || f.type === "quantity") {
    // Defaults (10 «Precision and rounding»): a currency's ISO 4217 minor unit, else 6; half_up.
    out["precision"] = {
      scale: f.scale ?? (unit !== undefined ? defaultScale(unit) : 6),
      rounding: f.rounding ?? "half_up",
    };
  }
  if (f.type === "ref" && f.ref !== undefined) {
    const target = refTable(doc, f.ref.table) as DocTable;
    out["ref"] = { table: ids.table.get(target), target: f.ref.target };
  }
  return out as unknown as CompiledBaseField;
}

/** `sv`: the version the table is built in; its physical name carries it (09 §7 physical). */
export function compileTable(t: DocTable, doc: DocSlot, ids: Ids, sv = 1): CompiledBaseTable {
  const id = ids.table.get(t) as TableId;
  const ref = (name: string) => ids.field(t, name);
  const out: Record<string, unknown> = {
    id,
    name: t.name,
    kind: "base",
    description: t.description,
    ...(t.aliases !== undefined && t.aliases.length > 0 ? { aliases: [...t.aliases] } : {}),
    ...withLabel(t.label),
    time: t.time.type === "event" ? { type: "event", field: ref(t.time.field) } : t.time,
    // A new physical table: `since` is this version and left out (09 §7 physical).
    physical: { table: `t_${id}_v${sv}` },
    fields: t.fields.map((f, i) => compileField(f, `f${i + 1}`, doc, ids)),
  };
  if (t.entity_key !== undefined) out["entity_key"] = t.entity_key.map(ref);
  if (t.together !== undefined) out["together"] = t.together.map((g) => g.map(ref));
  if (t.duplicate_keys !== undefined)
    out["duplicate_keys"] = t.duplicate_keys.map((g) => g.map(ref));
  if (t.external_key !== undefined) out["external_key"] = t.external_key.map(ref);
  return out as unknown as CompiledBaseTable;
}

/**
 * A linked table as compiled from its provider's resolution (07 «Changes to linked tables»; 09 §7): its name,
 * description and aliases the document's; its link, time and fields the provider's, each field under
 * the ID `fieldId` gives it; no physical table. The resolution is checked by the caller (a unit the
 * vocabulary does not have is the provider's defect, not the document's): a unit not found here is
 * a mistake of the caller's, thrown.
 */
export function compileLinkedTable(
  t: DocLinkedTable,
  id: TableId,
  r: LinkedTableResolution,
  fieldId: (name: string, position: number) => FieldId,
): CompiledLinkedTable {
  const ids = r.fields.map((f, i) => fieldId(f.name, i));
  const fields = r.fields.map((f, i): CompiledLinkedField => {
    const out: Record<string, unknown> = {
      id: ids[i],
      name: f.name,
      type: f.type,
      description: f.description,
    };
    if (f.aliases !== undefined && f.aliases.length > 0) out["aliases"] = [...f.aliases];
    if (f.type === "enum") out["values"] = [...(f.values ?? [])];
    let unit: CompiledUnit | undefined;
    if (f.type === "quantity") {
      unit = unitOf(f.unit ?? "");
      if (unit === undefined) throw new Error(`a unit not in the vocabulary: ${String(f.unit)}`);
      out["unit"] = { ...unit };
    }
    if (f.type === "decimal" || f.type === "quantity")
      out["precision"] = {
        scale: f.scale ?? (unit !== undefined ? defaultScale(unit) : 6),
        rounding: "half_up",
      };
    return out as unknown as CompiledLinkedField;
  });
  const time = r.time;
  const timeField =
    time.type === "event" ? ids[r.fields.findIndex((f) => f.name === time.field)] : undefined;
  if (time.type === "event" && timeField === undefined)
    throw new Error("a resolution whose time field is not one of its fields");
  return {
    id,
    name: t.name,
    kind: "linked",
    description: t.description as string,
    ...(t.aliases !== undefined && t.aliases.length > 0 ? { aliases: [...t.aliases] } : {}),
    ...withLabel(t.label),
    link: {
      provider: t.link.provider,
      target: t.link.target,
      structure_version: r.structure_version,
      ...(r.default_window_hours !== undefined
        ? { default_window_hours: r.default_window_hours }
        : {}),
    },
    time: time.type === "event" ? { type: "event", field: timeField as FieldId } : { type: "none" },
    fields,
  };
}
