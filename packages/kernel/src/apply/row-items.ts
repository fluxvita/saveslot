// The items in effect on a row or entity, as the source table (`base_sources`) and their blocks
// give them (09-event-format §5.7 `write.base` apply): the input of `settle`, for a write, a
// deletion and a switch rebuilding the table alike.
//
// An item's content is in its own block (`fields/<f>/<k>`, `existence/<k>`), or, once a deletion
// restated it with a new content (a carried item's value, `no_value`, `uncovered`), in that
// deletion's `restated/<k>` (`given_seq`, `given_path`). An item whose block a deletion removed is
// not in effect. A constant `backfill` of a switch (09 §5.5) has no block: its value is the
// constant the version switched to gives its field.
//
// Each item says where its content was written (`shapeSeq`): the content is in the shape of the
// schema version current at that event (07-schema-evolution «How deterministic conversions are replayed»), which a caller
// converts to the version it settles for.

import type { CompiledSchema, FieldValue, JsonValue, Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import type { SettleItem } from "./settle.ts";
import { storedValid } from "./write-base.ts";

type Obj = Readonly<Record<string, JsonValue>>;

/** Whether a restated block gives the item a content (not only its status or interval). */
export const givesContent = (r: Obj) => "value" in r || "no_value" in r || "uncovered" in r;

/** The constant `backfill` of field `field` of table `table` in version `sv`, if it has one. */
export type ConstOf = (sv: number, table: string, field: string) => Promise<FieldValue | undefined>;

/** An item in effect, with where its content was written. */
export interface RowItem extends SettleItem {
  /** The event whose block gives the content: the item's own, or the restating deletion. */
  readonly shapeSeq: Seq;
  /** A switch's constant `backfill`: the version that switch went to. */
  readonly constSv?: number;
}

/**
 * The items in effect on row `rowId` of table `table`, in log order. `constOf`: the constant
 * `backfill` of a field of the table in a version of its slot, for a switch's constant. `before`:
 * the event being applied, when the log may already hold later ones (a replay); absent, the whole
 * log.
 */
export async function rowItems(
  tx: ReadTx,
  table: string,
  rowId: string,
  constOf: ConstOf,
  before?: Seq,
): Promise<RowItem[]> {
  const stored = await tx.query<{
    event_seq: unknown;
    field_id: string;
    k: number;
    status: "applied" | "corroborated";
    valid_from: string | null;
    valid_to: string | null;
    reverted: string;
    body: string | null;
    given: string | null;
    given_seq: unknown;
    source_kind: string;
    schema_const_sv: number | null;
    type: string;
    slot: string | null;
  }>(
    // The restating block is read by a scalar subquery, not a second join of `log_content`: it is at
    // most one row (the key of `log_content`), null when `given_seq` is, and as a join it made the
    // planner, without statistics, read the whole key of `base_sources` for one row's sources.
    `SELECT b.event_seq, b.field_id, b.k, b.status, b.valid_from, b.valid_to, b.reverted, c.body,
       CASE WHEN b.given_seq IS NULL THEN NULL ELSE
         (SELECT g.body FROM log_content g WHERE g.seq = b.given_seq AND g.path = b.given_path) END
         AS given,
       b.given_seq, b.source_kind, b.schema_const_sv, e.type, e.slot
     FROM base_sources b JOIN log_events e ON e.seq = b.event_seq
     LEFT JOIN log_content c ON c.seq = b.event_seq AND c.path =
       CASE WHEN b.field_id = 'existence' THEN 'existence/' || b.k ELSE 'fields/' || b.field_id || '/' || b.k END
     WHERE b.row_id = $1 AND b.n = 0 ORDER BY b.event_seq, b.field_id COLLATE "C", b.k`,
    [rowId],
  );
  const existence = stored.rows.filter((r) => r.field_id === "existence");
  const restatedExistence = await lastExistenceRestated(
    tx,
    // The row's slot: a deletion restates only items of its own slot's events.
    existence.find((r) => r.slot !== null)?.slot ?? null,
    existence.map((r) => Number(r.event_seq)),
    before,
  );
  const items: RowItem[] = [];
  for (const r of stored.rows) {
    const event = Number(r.event_seq);
    const common = {
      event,
      target: r.field_id as SettleItem["target"],
      k: r.k,
      status: r.status,
      valid: storedValid(r.valid_from, r.valid_to),
      reverted: (
        JSON.parse(r.reverted) as { op: Seq; valid: { from: string | null; to: string | null }[] }[]
      ).map((x) => ({ op: x.op, valid: x.valid as never })),
    };
    // A switch's constant: the value its version gives the field.
    if (r.type === "schema.switched") {
      const sv = r.schema_const_sv;
      const value = sv === null ? undefined : await constOf(sv, table, r.field_id);
      if (sv === null || value === undefined)
        throw new Error(
          `no constant backfill of ${r.field_id} for item ${event}/${r.k} of ${rowId}`,
        );
      items.push({
        ...common,
        content: { kind: "value", value },
        shapeSeq: event as Seq,
        constSv: sv,
        constant: true,
      });
      continue;
    }
    const given = r.given === null ? undefined : (JSON.parse(r.given) as Obj);
    const own = r.body === null ? undefined : (JSON.parse(r.body) as Obj);
    const restated = given !== undefined && givesContent(given);
    const b = restated ? given : own;
    if (b === undefined) continue; // the block was removed (a deletion's tombstone)
    const existence = r.field_id === "existence";
    // An existence item is a restore or a revoke as its latest restatement says: a deletion's
    // replay may turn a write-back that restored existence when written into a revoke, or back
    // (03-deletion «Definition of the result of a deletion»; apply/deletion.ts reads the same).
    const said = existence ? (restatedExistence.get(`${event}/${r.k}`) ?? b) : b;
    items.push({
      ...common,
      content: existence
        ? said["restored"] === true
          ? { kind: "restore" }
          : { kind: "revoke" }
        : "value" in b
          ? { kind: "value", value: b["value"] as never }
          : "no_value" in b
            ? { kind: "no_value" }
            : { kind: "uncovered" },
      shapeSeq: (restated ? Number(r.given_seq) : event) as Seq,
    });
  }
  return items;
}

/**
 * The latest restatement of each existence item of events `events` (`<event>/<k>`) of slot `slot`,
 * of the deletion confirmations not cancelled and the cancellations before `before` (all, when
 * absent). A restatement of existence gives no content block (`given_seq` stays null), so the source
 * table does not say where it is.
 *
 * Read by the row's slot, as apply.ts reads a deletion's own restatements: the index
 * `log_events_slot (slot, seq)` does not hold the event type, so the read walks the slot's events
 * before `before` (all of them, when absent) and keeps its deletion confirmations and cancellations,
 * whose `restated/*` blocks it then reads and parses. Its cost grows with the slot's events and its
 * deletions' restatements, not with the other slots'. A deletion restates only items of its own
 * slot's events, so no other is missed.
 */
async function lastExistenceRestated(
  tx: ReadTx,
  slot: string | null,
  events: readonly number[],
  before: Seq | undefined,
): Promise<Map<string, Obj>> {
  const out = new Map<string, Obj>();
  if (events.length === 0 || slot === null) return out;
  const r = await tx.query<{ body: string }>(
    `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.slot = $1 AND e.type IN ('deletion.confirmed', 'deletion.cancelled')
       AND c.path LIKE 'restated/%' AND c.body IS NOT NULL
       AND (c.body::jsonb ->> 'event')::bigint = ANY($2)
       ${before === undefined ? "" : "AND e.seq < $3"}
       AND NOT (e.type = 'deletion.confirmed'
         AND e.seq IN (SELECT confirmed_seq FROM deletions WHERE state = 'cancelled'))
     ORDER BY e.seq, c.path`,
    (before === undefined
      ? [slot, [...new Set(events)]]
      : [slot, [...new Set(events)], before]) as never,
  );
  for (const x of r.rows) {
    const b = JSON.parse(x.body) as Obj;
    if (!("existence" in b)) continue;
    out.set(`${b["event"] as number}/${b["existence"] as number}`, b);
  }
  return out;
}

/**
 * The constant `backfill` of a field in a version of a slot, read from its compiled definition:
 * `constOf` for {@link rowItems}, caching each version read.
 */
export function constsOf(tx: ReadTx, slot: string): ConstOf {
  const cache = new Map<number, Promise<CompiledSchema | undefined>>();
  return async (sv, table, field) => {
    let c = cache.get(sv);
    if (c === undefined) {
      c = tx
        .query<{ body: string }>(
          `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
           WHERE v.slot_id = $1 AND v.sv = $2`,
          [slot, sv],
        )
        .then((r) =>
          r.rows[0] === undefined ? undefined : (JSON.parse(r.rows[0].body) as CompiledSchema),
        );
      cache.set(sv, c);
    }
    const compiled = await c;
    const t = compiled?.tables.find((x) => x.id === table);
    const f = t?.kind === "base" ? t.fields.find((x) => x.id === field) : undefined;
    return f?.backfill !== undefined && "const" in f.backfill
      ? (f.backfill.const as FieldValue)
      : undefined;
  };
}
