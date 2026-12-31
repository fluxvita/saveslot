// A switch's constant `backfill` on one row, read from the log (09-event-format.md §5.5
// `backfill/<t>/<f>/<n>`, `backfill_rows/<t>/<f>/<n>`): for a deletion and its cancellation, which
// take a filled stretch away with one of its sources or put it back (03-deletion «Other»).

import type { FieldId, FieldValue, Seq } from "@fluxvita/saveslot-contract-core";
import type { ReadTx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import type { IntervalSet } from "../time/index.ts";
import type { ConstOf } from "./row-items.ts";
import { mapsBetween, rebuildsOf, type SlotVersion } from "./shapes.ts";
import { storedValid } from "./write-base.ts";

/** A stretch a switch filled, as its block records it. */
export interface FilledStretch {
  readonly path: string;
  readonly field: FieldId;
  /** Its item's index: the entity's blocks of the field in order, those a tombstone cleared left out. */
  readonly k: number;
  readonly valid: IntervalSet;
  readonly deps: readonly unknown[];
}

type Block = { readonly path: string; readonly body: string };

/**
 * The stretches switch `event` filled on `entity` of state table `table`, by field and block, those
 * a pending deletion lists included. Read by the dependency index from the row's events
 * (`rowSeqs`); a block an earlier release wrote without `deps` is in no index, and those of the
 * table are read whole, once with a `cache`.
 */
export async function filledStretches(
  tx: ReadTx,
  event: Seq,
  table: string,
  entity: string,
  rowSeqs: readonly number[],
  cache?: Map<string, readonly Block[]>,
): Promise<FilledStretch[]> {
  const key = `${event}/${table}`;
  let bare = cache?.get(key);
  if (bare === undefined) {
    bare = (
      await tx.query<Block>(
        `SELECT c.path, c.body FROM ${rawContentOf("$1")} c
         WHERE c.path LIKE $2 AND c.body IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM block_deps d WHERE d.seq = c.seq AND d.path = c.path)`,
        [[event], `backfill/${table}/%`] as never,
      )
    ).rows;
    cache?.set(key, bare);
  }
  const named = await tx.query<Block>(
    `SELECT c.path, c.body FROM ${rawContentOf("$1")} c
     WHERE c.body IS NOT NULL AND c.path IN (
       SELECT d.path FROM block_deps d
       WHERE d.seq = $2 AND d.path LIKE $3 AND d.dep_event = ANY($4))`,
    [[event], event, `backfill/${table}/%`, [...rowSeqs, event]] as never,
  );
  const next = new Map<string, number>();
  return [...named.rows, ...bare]
    .flatMap((x) => {
      const b = JSON.parse(x.body) as {
        entity: string;
        valid: { from: string; to?: string };
        deps?: unknown[];
      };
      const m = /^backfill\/[^/]+\/(f\d+)\/(\d+)$/.exec(x.path);
      return b.entity !== entity || m === null
        ? []
        : [{ path: x.path, field: m[1] as FieldId, n: Number(m[2]), b }];
    })
    .sort((a, b) => (a.field < b.field ? -1 : a.field > b.field ? 1 : a.n - b.n))
    .map(({ path, field, b }) => {
      const k = next.get(field) ?? 0;
      next.set(field, k + 1);
      return {
        path,
        field,
        k,
        valid: storedValid(b.valid.from, b.valid.to ?? null),
        deps: b.deps ?? [],
      };
    });
}

/** The switches among `versions` that gave a field of `table` a constant, with what they went to. */
export const fillingSwitches = (
  versions: readonly SlotVersion[],
  table: string,
): { readonly at: SlotVersion; readonly from: SlotVersion }[] =>
  rebuildsOf(versions, table).filter(({ at, from }) =>
    mapsBetween(versions, table, from.sv, at.sv).some((m) =>
      [...m.added, ...m.tightened].some((f) => f.backfill !== undefined),
    ),
  );

/** The fields of `table` a switch among `versions` gave a constant, whether or not a row took one. */
export const filledFields = (versions: readonly SlotVersion[], table: string): Set<FieldId> =>
  new Set(
    fillingSwitches(versions, table).flatMap(({ at, from }) =>
      mapsBetween(versions, table, from.sv, at.sv).flatMap((m) =>
        [...m.added, ...m.tightened].flatMap((f) => (f.backfill !== undefined ? [f.field] : [])),
      ),
    ),
  );

/** A constant of a switch on a row, with its value as that switch's version has it. */
export interface RowConstant {
  readonly event: Seq;
  readonly field: FieldId;
  readonly k: number;
  readonly valid: IntervalSet;
  readonly value: FieldValue;
  readonly sv: number;
  /** State tables: the block recording it. */
  readonly path?: string;
}

/**
 * Every constant the switches before event `before` gave row or entity `row`, a pending deletion's
 * taking it away or not. On an event or timeless table the source table has them all: no deletion
 * lists their blocks. `fromLog`: where that table may have lost them, by the switches' blocks.
 */
export async function rowConstants(
  tx: ReadTx,
  versions: readonly SlotVersion[],
  constOf: ConstOf,
  table: string,
  row: string,
  state: boolean,
  rowSeqs: readonly number[],
  before: Seq,
  fromLog = false,
): Promise<RowConstant[]> {
  const out: RowConstant[] = [];
  for (const { at } of fillingSwitches(versions, table)) {
    const event = at.switchedSeq as Seq;
    if (event >= before) continue;
    const found: readonly Pick<FilledStretch, "field" | "k" | "valid" | "path">[] | FieldId[] =
      state
        ? await filledStretches(tx, event, table, row, rowSeqs)
        : (
            await tx.query<{ field_id: string }>(
              fromLog
                ? `SELECT split_part(path, '/', 3) AS field_id FROM log_content
                   WHERE seq = $2 AND path LIKE $3 AND body::jsonb @> to_jsonb($1::text)
                   ORDER BY split_part(path, '/', 3) COLLATE "C"`
                : `SELECT field_id FROM base_sources
               WHERE row_id = $1 AND event_seq = $2 AND n = 0 AND source_kind = 'schema_const'
               ORDER BY field_id COLLATE "C"`,
              fromLog ? [row, event, `backfill_rows/${table}/%`] : [row, event],
            )
          ).rows.map((x) => x.field_id as FieldId);
    for (const x of found) {
      const field = typeof x === "string" ? x : x.field;
      const value = await constOf(at.sv, table, field);
      if (value === undefined)
        throw new Error(`no constant backfill of ${field} of ${table} in version ${at.sv}`);
      out.push({
        event,
        field,
        value,
        sv: at.sv,
        ...(typeof x === "string"
          ? { k: 0, valid: storedValid(null, null) }
          : { k: x.k, valid: x.valid, path: x.path }),
      });
    }
  }
  return out;
}
