// A row's or entity's records as judge reads them after schema switches (07-schema-evolution
// «How deterministic conversions are replayed»; 09-event-format §5.5 `schema.switched`): each item's content in the current
// version's shape, and each switch's constant `backfill` on the row as a record of its own
// (`SwitchRecord`). Events keep the shape of the version they were written in; a value written
// before a switch is converted through every switch since. An item of a field dropped since stays
// as it is: it still decides whether the row exists, and gives no value.

import type {
  CompiledBaseTable,
  FieldId,
  FieldValue,
  OpNumber,
  Seq,
} from "@fluxvita/saveslot-contract-core";
import type { TableMap } from "../apply/convert.ts";
import { filledStretches, fillingSwitches } from "../apply/fills.ts";
import { constsOf } from "../apply/row-items.ts";
import type { SettleContent } from "../apply/settle.ts";
import {
  contentThrough,
  mapsBetween,
  partingSwitches,
  type SlotVersion,
  slotVersions,
  versionAt,
} from "../apply/shapes.ts";
import { storedValid } from "../apply/write-base.ts";
import { fillSources } from "../judge/across.ts";
import { JudgeError } from "../judge/errors.ts";
import type {
  ItemContent,
  ItemRef,
  OpRecord,
  RecordedItem,
  RowCrossing,
  SwitchRecord,
  TableShape,
} from "../judge/index.ts";
import type { FillItem } from "../judge/model.ts";
import { replaySteps } from "../judge/replay-deletion.ts";
import { type RowState, refKey } from "../judge/state.ts";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT, rawContentOf } from "../store/readable-content.ts";
import { takingTurns } from "../store/turns.ts";
import type { IntervalSet } from "../time/index.ts";
import { executedOn, type PriorLog, priorDeletions, rowInputs } from "./deletion-row.ts";
import { WriteError } from "./errors.ts";
import { tableShape } from "./plan.ts";
import { type RowContext, refIn, type StoredEvent } from "./record.ts";

/**
 * What one transaction has read for this file, so that a write judging several rows of a slot that
 * had a schema change reads and parses its versions once (`versionsOf`) and each switch's
 * `backfill/<t>/<f>/*` blocks once (`backfillDeps`). Keyed by the transaction; the versions are
 * read again when the slot's latest switch is not the one they were read at (a switch inside the
 * same transaction).
 */
interface TxCache {
  readonly slotOf: Map<string, string | null>;
  readonly versions: Map<string, { readonly at: string; readonly versions: SlotVersion[] }>;
  readonly blocks: Map<string, Map<string, RecordedItem["deps"]>>;
  /** The filled stretches' blocks without `deps`, by switch and table (`filledStretches`). */
  readonly bare: Map<string, readonly { readonly path: string; readonly body: string }[]>;
}
const caches = new WeakMap<ReadTx, TxCache>();
const cacheOf = (tx: ReadTx): TxCache => {
  let c = caches.get(tx);
  if (c === undefined) {
    c = { slotOf: new Map(), versions: new Map(), blocks: new Map(), bare: new Map() };
    caches.set(tx, c);
  }
  return c;
};

/** The slot a table is in, and its versions that took effect. */
async function versionsOf(
  tx: ReadTx,
  table: string,
): Promise<{ slot: string; versions: SlotVersion[] } | undefined> {
  const cache = cacheOf(tx);
  let slot = cache.slotOf.get(table);
  if (slot === undefined) {
    const r = await tx.query<{ slot_id: string }>(
      "SELECT slot_id FROM catalog WHERE table_id = $1 LIMIT 1",
      [table],
    );
    slot = r.rows[0]?.slot_id ?? null;
    cache.slotOf.set(table, slot);
  }
  if (slot === null) return undefined;
  const latest = await tx.query<{ at: unknown }>(
    `SELECT max(switched_seq) AS at FROM schema_versions
     WHERE slot_id = $1 AND state IN ('current', 'retired')`,
    [slot],
  );
  const at = String(latest.rows[0]?.at ?? "");
  const held = cache.versions.get(slot);
  if (held !== undefined && held.at === at) return { slot, versions: held.versions };
  const versions = await slotVersions(tx, slot);
  cache.versions.set(slot, { at, versions });
  return { slot, versions };
}

const inconsistent = (what: string) => new WriteError("internal", what, { reason: "inconsistent" });

/**
 * `content` of `field` converted through `maps` (null: the field is dropped on the way). A value
 * that does not convert would have failed the build at its switch, so meeting one here is the log
 * at odds with itself: `inconsistent`, never a fall back to the old shape. `what` names it.
 */
export function convertedOrInconsistent(
  maps: readonly TableMap[],
  field: FieldId | "existence",
  content: SettleContent,
  what: string,
): SettleContent | null {
  const c = contentThrough(maps, field, content);
  if (!c.ok) throw inconsistent(`${what} does not convert (${c.why})`);
  return c.content;
}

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
    const items = r.items.map(({ contentAt, ...x }): RecordedItem => {
      const sv = versionAt(v.versions, contentAt ?? r.event);
      if (sv === now) return x;
      const maps = mapsBetween(v.versions, table, sv, now);
      const c = convertedOrInconsistent(
        maps,
        x.target,
        x.content as SettleContent,
        `item ${r.event}/${x.target}/${x.k} to version ${now}`,
      );
      return c === null ? x : { ...x, content: c as ItemContent };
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
     FROM base_sources b JOIN log_events e ON e.seq = b.event_seq
     WHERE b.row_id = $1 AND b.n = 0 AND b.source_kind = 'schema_const' AND e.type = 'schema.switched'
     ORDER BY b.event_seq, b.field_id COLLATE "C", b.k`,
    [row],
  );
  if (r.rows.length === 0) return [];
  const constOf = constsOf(tx, slot);
  const def = versions.at(-1)?.compiled.tables.find((t) => t.id === table);
  if (def?.kind !== "base")
    throw inconsistent(`table ${table} is not a base table of version ${now}`);
  const state = def.time.type === "state";
  const bySwitch = new Map<number, { op: OpNumber; items: RecordedItem[] }>();
  for (const x of r.rows) {
    const event = Number(x.event_seq);
    const value = await constOf(x.schema_const_sv, table, x.field_id);
    if (value === undefined)
      throw inconsistent(`no constant backfill of ${x.field_id} in version ${x.schema_const_sv}`);
    const c = convertedOrInconsistent(
      mapsBetween(versions, table, x.schema_const_sv, now),
      x.field_id as FieldId,
      { kind: "value", value: value as FieldValue },
      `the constant of ${x.field_id} from switch ${event} to version ${now}`,
    );
    // A field dropped since: the item stays as it is, for existence only (as apply/shapes.ts
    // `itemsInShape` keeps it; judge counts it where a state table asks whether a field has a value).
    const content: ItemContent =
      c === null ? { kind: "value", value: value as FieldValue } : (c as ItemContent);
    const deps = state
      ? await backfillDeps(tx, event, table, x.field_id, row, x.valid_from as string)
      : [];
    const entry = bySwitch.get(event) ?? { op: Number(x.op) as OpNumber, items: [] };
    bySwitch.set(event, entry);
    entry.items.push({
      target: x.field_id as FieldId,
      k: x.k,
      status: "applied",
      valid: storedValid(x.valid_from, x.valid_to),
      content,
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
  // The switch's blocks of this field read once a transaction, by entity and start.
  const cache = cacheOf(tx).blocks;
  const key = `${event}/${table}/${field}`;
  let byStretch = cache.get(key);
  if (byStretch === undefined) {
    byStretch = new Map();
    const r = await tx.query<{ body: string }>(
      `SELECT c.body FROM ${READABLE_CONTENT} c WHERE c.seq = $1 AND c.path LIKE $2 AND c.body IS NOT NULL`,
      [event, `backfill/${table}/${field}/%`],
    );
    for (const x of r.rows) {
      const b = JSON.parse(x.body) as {
        entity: string;
        valid: { from: string };
        deps?: { event: Seq; field?: FieldId; existence?: number; k?: number }[];
      };
      byStretch.set(
        JSON.stringify([b.entity, b.valid.from]),
        (b.deps ?? []).map((d) =>
          d.field !== undefined
            ? { event: d.event, target: d.field, k: d.k ?? 0 }
            : { event: d.event, target: "existence" as const, k: d.existence ?? 0 },
        ),
      );
    }
    cache.set(key, byStretch);
  }
  return byStretch.get(JSON.stringify([entity, from])) ?? [];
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
    const c = convertedOrInconsistent(
      mapsBetween(v.versions, table, versionAt(v.versions, event as Seq), now),
      field,
      { kind: "value", value },
      `a value of ${field} from event ${event} to version ${now}`,
    );
    return c !== null && c.kind === "value" ? c.value : value;
  };
}

/**
 * The switches that part what is written on `table` (`partingSwitches`), in order, as a
 * deletion's replay of a row goes through them (03-deletion «Replay rules»). `referable`: of the
 * table by every version (`replayShape`), the same on either side.
 */
export function crossingsOf(
  versions: readonly SlotVersion[],
  table: string,
  referable: boolean | number | undefined,
): RowCrossing[] {
  const shape = (v: SlotVersion): TableShape => ({
    ...tableShape(v.compiled.tables.find((t) => t.id === table) as CompiledBaseTable),
    ...(referable !== undefined ? { referable } : {}),
  });
  return partingSwitches(versions, table).map(({ at, from }) => {
    const maps = mapsBetween(versions, table, from.sv, at.sv);
    return {
      op: at.switchedSeq as OpNumber,
      event: at.switchedSeq,
      from: shape(from),
      to: shape(at),
      convert: (target, content) =>
        (convertedOrInconsistent(
          maps,
          target,
          content as SettleContent,
          `an item of ${target} before switch ${at.switchedSeq}`,
        ) as ItemContent | null) ?? content,
      closes: new Set(
        at.changes.flatMap((c) =>
          c.compatible_with_old_writes === false &&
          c.target["table"] === table &&
          typeof c.target["field"] === "string"
            ? [c.target["field"] as FieldId]
            : [],
        ),
      ),
    };
  });
}

/**
 * `crossings` with each switch's constants on the row, as a deletion's replay goes through them
 * (03-deletion «Other», the row for the constant `backfill`): as the switch's blocks record them,
 * those a pending deletion lists included, not as the source table has them now. `events`: the
 * row's, pending deletions' blocks included. On a row a deletion was carried out on they are not
 * read: the switch may be on writes whose blocks it cleared, and `rowInputs` refuses such a row.
 */
export async function withFills(
  tx: ReadTx,
  ctx: RowContext,
  crossings: readonly RowCrossing[],
  versions: readonly SlotVersion[],
  slot: string,
  row: string,
  events: readonly StoredEvent[],
  prior: PriorLog,
): Promise<RowCrossing[]> {
  if (executedOn(events, prior) !== undefined) return [...crossings];
  const { table } = ctx;
  const rowSeqs = events.map((e) => e.header.seq);
  const constOf = constsOf(tx, slot);
  const filling = new Set(fillingSwitches(versions, table).map((v) => v.at.switchedSeq));
  const out: RowCrossing[] = [];
  for (const x of crossings) {
    const sv = versionAt(versions, x.event);
    if (!filling.has(x.event)) {
      out.push(x);
      continue;
    }
    const item = async (field: FieldId, k: number, valid: IntervalSet, deps: ItemRef[]) => {
      const value = await constOf(sv, table, field);
      if (value === undefined)
        throw inconsistent(`no constant backfill of ${field} in version ${sv}`);
      return {
        target: field,
        k,
        status: "applied",
        valid,
        content: { kind: "value", value: value as FieldValue },
        deps,
        schemaConst: { sv, field },
      } satisfies FillItem;
    };
    const fills: FillItem[] = [];
    if (x.to.kind === "state") {
      const blocks = await filledStretches(tx, x.event, table, row, rowSeqs, cacheOf(tx).bare);
      const at =
        blocks.length === 0
          ? undefined
          : await readAtSwitch(
              tx,
              { ...ctx, crossings: out, shape: x.from },
              x,
              slot,
              events,
              prior,
            );
      for (const b of blocks) {
        // An item of an earlier switch an old block lists stays named: the log's state follows it.
        const named = b.deps.map(refIn);
        const deps = [
          ...(at === undefined ? [] : fillSources(at, b.field, b.valid, named)),
          ...named,
        ];
        fills.push({ ...(await item(b.field, b.k, b.valid, deps)), path: b.path });
      }
    } else {
      // No block of an event or timeless table is ever listed: the source table has them all.
      const r = await tx.query<{ field_id: string }>(
        `SELECT field_id FROM base_sources
         WHERE row_id = $1 AND event_seq = $2 AND n = 0 AND source_kind = 'schema_const'
         ORDER BY field_id COLLATE "C"`,
        [row, x.event],
      );
      for (const f of r.rows)
        fills.push(await item(f.field_id as FieldId, 0, storedValid(null, null), []));
    }
    out.push({ ...x, fills });
  }
  return out;
}

/**
 * The row as it was read when switch `x` was made, where a deletion had touched it by then: with
 * the restatements of the deletions not cancelled then. None otherwise, or where this version does
 * not read such a row (its deletion is refused for that).
 */
async function readAtSwitch(
  tx: ReadTx,
  ctx: RowContext,
  x: RowCrossing,
  slot: string,
  events: readonly StoredEvent[],
  prior: PriorLog,
): Promise<RowState | undefined> {
  if (!prior.events.some((e) => e.header.seq < x.event)) return undefined;
  const then = rowInputs(
    ctx,
    events.filter((e) => e.header.seq < x.event),
    await priorDeletions(tx, slot, x.event),
  );
  if ("kind" in then || then.touchedBy.length === 0) return undefined;
  try {
    return (
      await takingTurns(
        replaySteps(
          x.from,
          then.records,
          then.pendingBefore,
          [],
          then.latest,
          new Set(),
          then.keptEffective,
        ),
      )
    ).state;
  } catch (e) {
    if (e instanceof JudgeError && e.reason === "not_implemented") return undefined;
    throw e;
  }
}
