// A row's or entity's records as judge reads them after schema switches (07-schema-evolution
// «确定性转换怎么重放»; 09-event-format §5.5 `schema.switched`): each item's content in the current
// version's shape, and each switch's constant `backfill` on the row as a record of its own
// (`SwitchRecord`). Events keep the shape of the version they were written in; a value written
// before a switch is converted through every switch since. An item of a field dropped since stays
// as it is: it still decides whether the row exists, and gives no value.

import type { FieldId, FieldValue, OpNumber, Seq } from "@fluxvita/saveslot-contract-core";
import { constsOf } from "../apply/row-items.ts";
import {
  contentThrough,
  mapsBetween,
  type SlotVersion,
  slotVersions,
  versionAt,
} from "../apply/shapes.ts";
import type { ItemContent, OpRecord, RecordedItem, SwitchRecord } from "../judge/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT } from "../store/readable-content.ts";
import { interval, WHOLE } from "../time/index.ts";
import { WriteError } from "./errors.ts";

/** The slot a table is in, and its versions that took effect. */
async function versionsOf(
  tx: ReadTx,
  table: string,
): Promise<{ slot: string; versions: SlotVersion[] } | undefined> {
  const r = await tx.query<{ slot_id: string }>(
    "SELECT slot_id FROM catalog WHERE table_id = $1 LIMIT 1",
    [table],
  );
  const slot = r.rows[0]?.slot_id;
  return slot === undefined ? undefined : { slot, versions: await slotVersions(tx, slot) };
}

const inconsistent = (what: string) => new WriteError("internal", what, { reason: "inconsistent" });

/**
 * `records` (decoded from the row's events) in the current version's shape, with the constants of
 * every switch on the row. A slot with one version is returned as it is.
 */
export async function recordsInShape(
  tx: ReadTx,
  table: string,
  row: string,
  records: readonly OpRecord[],
): Promise<OpRecord[]> {
  const v = await versionsOf(tx, table);
  if (v === undefined || v.versions.length <= 1) return [...records];
  const now = (v.versions.at(-1) as SlotVersion).sv;
  const shaped = records.map((r): OpRecord => {
    if (!("items" in r)) return r;
    const sv = versionAt(v.versions, r.event);
    if (sv === now) return r;
    const maps = mapsBetween(v.versions, table, sv, now);
    const items = r.items.map((x): RecordedItem => {
      const c = contentThrough(maps, x.target, x.content as never);
      if (!c.ok)
        throw inconsistent(`item ${r.event}/${x.target}/${x.k} does not convert to version ${now}`);
      return c.content === null ? x : { ...x, content: c.content as ItemContent };
    });
    return { ...r, items } as OpRecord;
  });
  const switches = await switchRecords(tx, table, row, v.slot, v.versions, now);
  return [...shaped, ...switches].sort((a, b) => a.op - b.op || a.event - b.event);
}

/**
 * The constants each switch gave the row (`base_sources` rows of kind `schema_const` whose event is
 * a `schema.switched`), one record per switch, each value converted to version `now`. On a state
 * table each item's interval is its source row's, and its `deps` those of the switch's
 * `backfill/<t>/<f>/<n>` block giving it (the entity's blocks of the field, in order, are its items
 * in order, 09 §5.5).
 */
async function switchRecords(
  tx: ReadTx,
  table: string,
  row: string,
  slot: string,
  versions: readonly SlotVersion[],
  now: number,
): Promise<SwitchRecord[]> {
  const r = await tx.query<{
    event_seq: unknown;
    op: unknown;
    field_id: string;
    k: number;
    valid_from: string | null;
    valid_to: string | null;
    schema_const_sv: number;
  }>(
    `SELECT b.event_seq, coalesce(e.op, e.seq) AS op, b.field_id, b.k, b.valid_from, b.valid_to,
       b.schema_const_sv
     FROM base_sources b JOIN events e ON e.seq = b.event_seq
     WHERE b.row_id = $1 AND b.n = 0 AND b.source_kind = 'schema_const' AND e.type = 'schema.switched'
     ORDER BY b.event_seq, b.field_id COLLATE "C", b.k`,
    [row],
  );
  if (r.rows.length === 0) return [];
  const constOf = constsOf(tx, slot);
  const bySwitch = new Map<number, { op: OpNumber; items: RecordedItem[] }>();
  for (const x of r.rows) {
    const event = Number(x.event_seq);
    const value = await constOf(x.schema_const_sv, table, x.field_id);
    if (value === undefined)
      throw inconsistent(`no constant backfill of ${x.field_id} in version ${x.schema_const_sv}`);
    const c = contentThrough(
      mapsBetween(versions, table, x.schema_const_sv, now),
      x.field_id as FieldId,
      { kind: "value", value: value as FieldValue },
    );
    if (!c.ok || c.content === null) continue; // a field dropped since: no value to give
    const state = x.valid_from !== null;
    const deps = state
      ? await backfillDeps(tx, event, table, x.field_id, row, x.valid_from as string)
      : [];
    const entry = bySwitch.get(event) ?? { op: Number(x.op) as OpNumber, items: [] };
    bySwitch.set(event, entry);
    entry.items.push({
      target: x.field_id as FieldId,
      k: x.k,
      status: "applied",
      valid: state ? interval(x.valid_from as never, x.valid_to as never) : [WHOLE],
      content: c.content as ItemContent,
      deps,
      schemaConst: { sv: x.schema_const_sv, field: x.field_id as FieldId },
    });
  }
  return [...bySwitch].map(([event, x]) => ({
    kind: "schema_switch",
    op: x.op,
    index: 0,
    event: event as Seq,
    ruleset: 1,
    items: x.items,
  }));
}

/**
 * The `deps` of the `backfill/<t>/<f>/<n>` block of switch `event` giving `entity` its stretch from
 * `from`, as readable (a block a pending deletion lists gives none).
 */
async function backfillDeps(
  tx: ReadTx,
  event: number,
  table: string,
  field: string,
  entity: string,
  from: string,
): Promise<RecordedItem["deps"]> {
  const r = await tx.query<{ body: string }>(
    `SELECT c.body FROM ${READABLE_CONTENT} c WHERE c.seq = $1 AND c.path LIKE $2 AND c.body IS NOT NULL`,
    [event, `backfill/${table}/${field}/%`],
  );
  const block = r.rows
    .map((x) => JSON.parse(x.body) as { entity: string; valid: { from: string }; deps?: unknown[] })
    .find((b) => b.entity === entity && b.valid.from === from);
  const deps = (block?.deps ?? []) as {
    event: Seq;
    field?: FieldId;
    existence?: number;
    k?: number;
  }[];
  return deps.map((d) =>
    d.field !== undefined
      ? { event: d.event, target: d.field, k: d.k ?? 0 }
      : { event: d.event, target: "existence" as const, k: d.existence ?? 0 },
  );
}

/**
 * A value written by event `event` in field `field` of `table`, in the current version's shape: for
 * a reader comparing a value from a block with the current version's cells (`SourceOptions.held`).
 * A slot with one version gives the identity.
 */
export async function heldInShape(
  tx: ReadTx,
  table: string,
): Promise<((event: number, field: FieldId, value: FieldValue) => FieldValue) | undefined> {
  const v = await versionsOf(tx, table);
  if (v === undefined || v.versions.length <= 1) return undefined;
  const now = (v.versions.at(-1) as SlotVersion).sv;
  return (event, field, value) => {
    if (value === null) return value;
    const c = contentThrough(
      mapsBetween(v.versions, table, versionAt(v.versions, event as Seq), now),
      field,
      { kind: "value", value },
    );
    return c.ok && c.content !== null && c.content.kind === "value" ? c.content.value : value;
  };
}
