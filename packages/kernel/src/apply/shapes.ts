// A slot's schema versions as a chain of table maps (07-schema-evolution «How deterministic conversions are replayed»):
// content written in one version reaches a later one through each switch in between, one version
// at a time (a value written in version 1 read in version 3 goes 1 → 2 → 3). A switch that keeps a
// table's physical table changes none of its values; one that rebuilds it maps it by
// `tableMapOf`, with the fields that switch tightens.
//
// Which version an event's content is in: the version current at that event, the last one whose
// switch (`schema_versions.switched_seq`) is not after it. A switch's own constant `backfill` is of
// the version it switches to.

import type {
  CompiledBaseTable,
  CompiledSchema,
  FieldId,
  Seq,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import {
  addsOptionalFieldsOnly,
  type ConvertFailure,
  convertFieldValue,
  type TableMap,
  tableMapOf,
  tightenedOf,
} from "./convert.ts";
import type { RowItem } from "./row-items.ts";
import type { SettleContent, SettleItem } from "./settle.ts";

/** A version of a slot that took effect, with what its draft changed. */
export interface SlotVersion {
  readonly sv: number;
  /** `seq` of its `schema.switched`. */
  readonly switchedSeq: Seq;
  readonly compiled: CompiledSchema;
  /** Its `schema.compiled` `changes` (09 §5.5). */
  readonly changes: readonly {
    readonly change: string;
    readonly target: Readonly<Record<string, unknown>>;
    readonly compatible_with_old_writes?: boolean;
  }[];
}

/** The versions of `slot` that took effect (current and retired), in order. */
export async function slotVersions(tx: ReadTx, slot: string): Promise<SlotVersion[]> {
  const r = await tx.query<{
    sv: unknown;
    switched_seq: unknown;
    compiled: string;
    changes: string | null;
  }>(
    `SELECT v.sv, v.switched_seq, c.body AS compiled, ch.body AS changes
     FROM schema_versions v
     JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     LEFT JOIN log_content ch ON ch.seq = v.compiled_seq AND ch.path = 'changes'
     WHERE v.slot_id = $1 AND v.state IN ('current', 'retired') ORDER BY v.sv`,
    [slot],
  );
  return r.rows.map((x) => ({
    sv: Number(x.sv),
    switchedSeq: Number(x.switched_seq) as Seq,
    compiled: JSON.parse(x.compiled) as CompiledSchema,
    changes: x.changes === null ? [] : JSON.parse(x.changes),
  }));
}

/**
 * Table `table` by the last of `versions`, those that took effect, that has it: a table dropped
 * since, as it was then (03-deletion «Rows of a table dropped since»).
 */
export function lastTable(
  versions: readonly CompiledSchema[],
  table: string,
): CompiledSchema["tables"][number] | undefined {
  for (const v of [...versions].reverse()) {
    const t = v.tables.find((x) => x.id === table);
    if (t !== undefined) return t;
  }
  return undefined;
}

/** How a deletion's results name a table: `dropped_table`, its ID, when it was dropped. */
export interface NamedTable {
  readonly table: string;
  readonly dropped_table?: TableId;
}

/** The names of the slot's tables, those dropped by operation `at` (now when not given) told so. */
export async function tableNaming(
  tx: ReadTx,
  slot: string,
  at?: Seq,
): Promise<(table: string) => NamedTable> {
  const versions = await slotVersions(tx, slot);
  const then = versions.filter((v) => at === undefined || v.switchedSeq < at).at(-1);
  return (table) => ({
    table:
      lastTable(
        versions.map((v) => v.compiled),
        table,
      )?.name ?? table,
    ...(then?.compiled.tables.some((t) => t.id === table) === true
      ? {}
      : { dropped_table: table as TableId }),
  });
}

/** The version whose shape an event's content is in: the last switched at or before it. */
export function versionAt(versions: readonly SlotVersion[], seq: Seq): number {
  let sv: number | undefined;
  for (const v of versions) if (v.switchedSeq <= seq) sv = v.sv;
  if (sv === undefined) throw new Error(`no version of the slot at ${seq}`);
  return sv;
}

const baseTable = (c: CompiledSchema, table: string) => {
  const t = c.tables.find((x) => x.id === table);
  return t?.kind === "base" ? t : undefined;
};

/**
 * The switches that rebuilt base table `table` otherwise than by only adding optional fields, in
 * order: what was written before one is in another shape than what was written after.
 */
export const rebuildsOf = (
  versions: readonly SlotVersion[],
  table: string,
): { readonly at: SlotVersion; readonly from: SlotVersion }[] =>
  switchesWhere(
    versions,
    table,
    (was, is) => was.physical.table !== is.physical.table && !addsOptionalFieldsOnly(was, is),
  );

const requiredOf = (t: CompiledBaseTable) =>
  t.fields
    .filter((f) => f.required === true)
    .map((f) => f.id)
    .sort()
    .join();

/**
 * The switches a deletion's replay of a row of `table` judges what came before by the version before
 * (03-deletion «Replay rules», "Across a schema switch"): those that rebuilt it (`rebuildsOf`), and
 * those after which other fields are required, which change where a row has a value and so what is
 * of high impact: a write that awaits a person must not take effect for that.
 */
export const partingSwitches = (
  versions: readonly SlotVersion[],
  table: string,
): { readonly at: SlotVersion; readonly from: SlotVersion }[] =>
  switchesWhere(
    versions,
    table,
    (was, is) =>
      (was.physical.table !== is.physical.table && !addsOptionalFieldsOnly(was, is)) ||
      requiredOf(was) !== requiredOf(is),
  );

/** The switches that changed base table `table` as `parts` says, in order. */
function switchesWhere(
  versions: readonly SlotVersion[],
  table: string,
  parts: (was: CompiledBaseTable, is: CompiledBaseTable) => boolean,
): { at: SlotVersion; from: SlotVersion }[] {
  const out: { at: SlotVersion; from: SlotVersion }[] = [];
  let from: SlotVersion | undefined;
  for (const at of versions) {
    const was = from === undefined ? undefined : baseTable(from.compiled, table);
    const is = baseTable(at.compiled, table);
    if (from !== undefined && was !== undefined && is !== undefined && parts(was, is))
      out.push({ at, from });
    from = at;
  }
  return out;
}

/**
 * The maps of table `table` from version `from` to version `to`, one per switch in between that
 * rebuilt it (a switch keeping its physical table changes none of its values).
 */
export function mapsBetween(
  versions: readonly SlotVersion[],
  table: string,
  from: number,
  to: number,
): TableMap[] {
  const maps: TableMap[] = [];
  let prev: CompiledBaseTable | undefined;
  for (const v of versions) {
    if (v.sv < from || v.sv > to) continue;
    const t = baseTable(v.compiled, table);
    if (prev !== undefined && t !== undefined && prev.physical.table !== t.physical.table)
      maps.push(tableMapOf(prev, t, tightenedOf(v.changes, table)));
    prev = t;
  }
  return maps;
}

/**
 * An item's content through maps: a value converted at each step; `null`: its field was dropped on
 * the way. Existence, `no_value` and `uncovered` pass as they are.
 */
export function contentThrough(
  maps: readonly TableMap[],
  field: FieldId | "existence",
  content: SettleContent,
): { readonly ok: true; readonly content: SettleContent | null } | ConvertFailure {
  if (field === "existence") return { ok: true, content };
  let c = content;
  for (const m of maps) {
    const f = m.fields.get(field);
    if (f?.op === "drop") return { ok: true, content: null };
    if (c.kind !== "value" || f === undefined) continue;
    const r = convertFieldValue(f, c.value);
    if (!r.ok) return { ok: false, field, why: r.why };
    c = { kind: "value", value: r.value };
  }
  return { ok: true, content: c };
}

/** The version an item's content is in. */
export const versionOfItem = (versions: readonly SlotVersion[], x: RowItem): number =>
  x.constSv ?? versionAt(versions, x.shapeSeq);

/**
 * A row's items in the shape of version `to` of table `table`: each one's content converted from the
 * version it was written in. An item of a field dropped on the way stays as it is: it still
 * decides whether the row exists (`SettleTable.gone`) and gives no value. The first item that does
 * not convert is returned as a failure.
 */
export function itemsInShape(
  versions: readonly SlotVersion[],
  table: string,
  to: number,
  items: readonly RowItem[],
):
  | { readonly ok: true; readonly items: SettleItem[] }
  | (ConvertFailure & { readonly item: RowItem }) {
  const out: SettleItem[] = [];
  for (const x of items) {
    const sv = versionOfItem(versions, x);
    const c = contentThrough(mapsBetween(versions, table, sv, to), x.target, x.content);
    if (!c.ok) return { ...c, item: x };
    const { shapeSeq: _, constSv: __, ...item } = x;
    out.push(c.content === null ? item : { ...item, content: c.content });
  }
  return { ok: true, items: out };
}
