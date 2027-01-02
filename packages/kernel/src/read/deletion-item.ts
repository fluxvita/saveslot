// A `deletion` item (04-contract «pending», 04-contract-types §4.8 `DeletionDetail`): the deletion
// itself (the deletion table and its events), not a row of `pending_items`. About its slot as a
// whole, so within the visible range only with every table of the slot in it, as a
// `schema_change` item.
// - open while pending: `cancel` while in its grace period, unless it can no longer be cancelled
//   (`uncancellable`); past it and not carried out, no decision and `overdue`;
// - resolved once cancelled (`resolution` by the decision `cancel`) or carried out (`resolution`
//   `executed`, the tombstone's seq, time and reason; no actor);
// - its version: the latest of its confirmation, cancellation and tombstone (as the cancellation's
//   receipt gives `item_ver`); its `sv` the slot's version when it was last open;
// - its states as the receipt gives them (../ops/deletion-states.ts, which the caller passes in:
//   the residue's part is the operations' to work out).
// Its details also name what it deletes (`sources`, `rows`): the first 50 of each, IDs only, from
// its confirmation's metadata blocks, which its execution keeps; a list does not read them.
// Its `totals.derived` is the number of derived writes its confirmation appended (one for each
// derived partition, `derivedWritesOf`), as a replayed receipt gives it: the values they changed
// are not in the log (a derived write is recomputed, not copied), so the first receipt's count of
// derived values changed is not rebuilt, and the two are not to be compared.

import type {
  EntityId,
  Instant,
  ItemId,
  RowId,
  SourceId,
  TableId,
  TombstoneReason,
} from "@fluxvita/saveslot-contract-core";
import { type CancelLimit, cancelLimit, cancelLimits } from "../pending/cancellable-until.ts";
import { itemVer } from "../pending/detail.ts";
import { slotVersions } from "../schema/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { cancelFirst, type PendingDeletionRef } from "./deletion-order.ts";
import { closedItemVersion } from "./item-version.ts";
import { type VisibleSlot, wholeSlot } from "./slots.ts";
import { actors } from "./timeline.ts";
import { type Actor, ReadError } from "./types.ts";

/** A place's state (04-contract-types §4.8 `DeletionState`), as ../ops/deletion-states.ts gives it. */
export interface PlaceStateOut {
  readonly place: "store" | "backups" | "residue";
  readonly state: "logically_deleted" | "physically_deleted" | "retained" | "expired";
  readonly since: Instant;
  readonly due?: Instant;
  readonly overdue?: true;
  readonly deferred_to_next_start?: true;
  readonly managed?: boolean;
  readonly missing?: readonly ("pg_maintain" | "pg_checkpoint" | "pg_switch_wal" | "wal_recycle")[];
}

/** Each place's state of deletion `id` now. */
export type DeletionStates = (tx: ReadTx, id: string) => Promise<readonly PlaceStateOut[]>;

export interface DeletionItemOut {
  readonly id: ItemId;
  readonly item_ver: string;
  readonly type: "deletion";
  readonly status: "open" | "resolved";
  readonly slot: string;
  readonly sv: number;
  readonly reason: "request";
  readonly opened_at: Instant;
  readonly opened_by: Actor;
  readonly decisions: "cancel"[];
  readonly resolution?:
    | { decision: "cancel"; seq: number; at: Instant; actor: Actor }
    | { executed: true; seq: number; at: Instant; reason: TombstoneReason };
  readonly kind: "privacy";
  readonly expires_at: Instant;
  readonly overdue?: true;
  readonly totals: { sources: number; rows: number; derived: number };
  readonly states: readonly PlaceStateOut[];
}

/** A deletion item's details: with what it deletes (`extent`). */
export interface DeletionDetailOut extends DeletionItemOut, CancelLimit {
  /** The sources in the order of its confirmation's `target`; at most 50. */
  readonly sources: readonly SourceId[];
  /** The rows by `results/<k>`, `k` ascending as numbers; at most 50. */
  readonly rows: readonly RowRef[];
  /** The deletions to cancel before it (./deletion-order.ts), each with its own limit; absent: none. */
  readonly cancel_first?: readonly (PendingDeletionRef & CancelLimit)[];
}

/** A row or entity a deletion lists (04-contract-types `TargetRef`), by IDs only. */
export type RowRef = { readonly table: string; readonly dropped_table?: TableId } & (
  | { readonly row: RowId }
  | { readonly entity: EntityId }
);

/** A row or entity as a deletion's confirmation lists it (`results/<k>/target`), with its `k`. */
type Listed = { k: number; table: string; row?: RowId; entity?: EntityId };

/** At most this many sources and rows in a deletion item's details (04-contract-types `DeletionDetail`). */
const EXTENT_LIMIT = 50;

/**
 * The number of derived writes (`write.derived`, one for each derived partition) of the operation
 * the event at `seq` is in: what a deletion's replayed receipt and its item give as
 * `totals.derived`. Their headers stay through the deletion's execution.
 */
export async function derivedWritesOf(tx: ReadTx, seq: number): Promise<number> {
  const r = await tx.query<{ n: unknown }>(
    `SELECT count(*) AS n FROM log_events
       WHERE type = 'write.derived' AND op = (SELECT op FROM log_events WHERE seq = $1)`,
    [seq],
  );
  return Number(r.rows[0]?.n ?? 0);
}

/** The deletion item `id` as the caller sees it, with its version's operation; undefined: none. */
export async function deletionItemOf<E extends boolean = false>(
  tx: ReadTx,
  o: {
    readonly id: string;
    readonly slots: readonly VisibleSlot[];
    readonly restore: number;
    readonly now: Instant;
    readonly states: DeletionStates;
    /** The details: with `sources` and `rows`. */
    readonly extent?: E;
  },
): Promise<
  | {
      readonly out: E extends true ? DeletionDetailOut : DeletionItemOut;
      readonly versionOp: number;
      readonly slotId: string;
    }
  | undefined
> {
  const r = await tx.query<{
    state: string;
    due_at: string;
    confirmed_seq: unknown;
    at: string;
    actor: string;
    slot: string;
  }>(
    `SELECT d.state, d.due_at, d.confirmed_seq, e.at, e.actor, e.slot FROM deletions d
       JOIN log_events e ON e.seq = d.confirmed_seq WHERE d.id = $1 AND d.kind = 'privacy'`,
    [o.id],
  );
  const d = r.rows[0];
  if (d === undefined) return undefined;
  const slot = o.slots.find((s) => s.slot === d.slot);
  if (slot === undefined || !wholeSlot(slot)) return undefined;
  const confirmed = Number(d.confirmed_seq);
  // Its confirmation's metadata blocks (`target`: the sources; `results/<k>/target`: each row),
  // and what closed it, by its `target` naming the deletion.
  const blocks = await tx.query<{ path: string; body: string }>(
    `SELECT path, body FROM log_content WHERE seq = $1 AND body IS NOT NULL
       AND (path = 'target' OR path LIKE 'results/%/target')`,
    [confirmed],
  );
  let sourceSeqs: number[] = [];
  const results: Listed[] = [];
  for (const b of blocks.rows) {
    if (b.path === "target") {
      sourceSeqs = (JSON.parse(b.body) as { sources?: number[] }).sources ?? [];
    } else {
      const t = JSON.parse(b.body) as Omit<Listed, "k">;
      results.push({ k: Number(b.path.split("/")[1]), ...t });
    }
  }
  const sources = sourceSeqs.length;
  const rows = results.length;
  const closing = await tx.query<{
    seq: unknown;
    type: string;
    at: string;
    actor: string;
    body: string;
  }>(
    `SELECT e.seq, e.type, e.at, e.actor, c.body FROM log_events e
       JOIN log_content c ON c.seq = e.seq AND c.path = 'target' AND c.body IS NOT NULL
       WHERE e.type IN ('deletion.cancelled', 'deletion.executed') AND e.seq > $1
         AND (c.body::jsonb ->> 'deletion') = $2
       ORDER BY e.seq LIMIT 1`,
    [confirmed, o.id],
  );
  const c = closing.rows[0];
  const who = await actors(tx, [d.actor, ...(c !== undefined ? [c.actor] : [])]);
  const actorOf = (p: string): Actor =>
    who.get(p) ?? { kind: p === "system" ? "system" : "user", id: p, name: p };
  const versionOp = c !== undefined ? Number(c.seq) : confirmed;
  const open = c === undefined;
  const versions = open ? undefined : await slotVersions(tx, slot.slot);
  const inVersion = versions === undefined ? undefined : closedItemVersion(versions, versionOp);
  const sv = inVersion?.sv ?? slot.sv;
  const inGrace = Date.parse(o.now) < Date.parse(d.due_at);
  const resolution =
    c === undefined
      ? undefined
      : c.type === "deletion.cancelled"
        ? {
            decision: "cancel" as const,
            seq: Number(c.seq),
            at: c.at as Instant,
            actor: actorOf(c.actor),
          }
        : {
            executed: true as const,
            seq: Number(c.seq),
            at: c.at as Instant,
            reason: (JSON.parse(c.body) as { reason: TombstoneReason }).reason,
          };
  // A list says nothing of until when.
  const limit = o.extent === true && open && inGrace ? await cancelLimit(tx, o.id, o.now) : {};
  const first =
    o.extent === true && open && inGrace && limit.uncancellable === undefined
      ? await cancelFirst(tx, { confirmed, slot: slot.slot, now: o.now })
      : undefined;
  // Each has to be cancelled itself: what limits it on a row `o.id` does not touch counts too.
  const limits =
    first === undefined
      ? undefined
      : await cancelLimits(
          tx,
          first.map((x) => x.deletion),
          o.now,
        );
  const out: DeletionItemOut | DeletionDetailOut = {
    id: o.id as ItemId,
    item_ver: itemVer(o.id, versionOp, o.restore),
    type: "deletion",
    status: open ? "open" : "resolved",
    slot: slot.name,
    sv,
    reason: "request",
    opened_at: d.at as Instant,
    opened_by: actorOf(d.actor),
    decisions: open && inGrace && limit.uncancellable === undefined ? ["cancel"] : [],
    ...(resolution !== undefined ? { resolution } : {}),
    kind: "privacy",
    expires_at: d.due_at as Instant,
    ...limit,
    ...(open && !inGrace ? { overdue: true as const } : {}),
    totals: { sources, rows, derived: await derivedWritesOf(tx, confirmed) },
    ...(o.extent === true
      ? await extentOf(tx, sourceSeqs, results, slot, inVersion?.compiled ?? slot.compiled)
      : {}),
    ...(first !== undefined
      ? { cancel_first: first.map((x) => ({ ...x, ...limits?.get(x.deletion) })) }
      : {}),
    states: await o.states(tx, o.id),
  };
  return {
    versionOp,
    slotId: slot.slot,
    out: out as E extends true ? DeletionDetailOut : DeletionItemOut,
  };
}

/**
 * What a deletion deletes, by IDs only (04-contract-types `DeletionDetail`): its sources in the
 * order of its confirmation's `target`, its rows by `k` ascending as numbers, the first 50 of each;
 * the rows only on tables in the caller's range (`rangeTables`, by table ID). A table by its name in
 * the item's version (`compiled`); one dropped since, by the last name it had, with its ID.
 */
async function extentOf(
  tx: ReadTx,
  sourceSeqs: readonly number[],
  results: readonly Listed[],
  slot: VisibleSlot,
  compiled: VisibleSlot["compiled"],
): Promise<{ sources: SourceId[]; rows: RowRef[] }> {
  const seqs = sourceSeqs.slice(0, EXTENT_LIMIT);
  const ids = new Map<number, SourceId>();
  if (seqs.length > 0) {
    const r = await tx.query<{ seq: unknown; source_id: SourceId }>(
      "SELECT seq, source_id FROM sources WHERE seq = ANY($1)",
      [[...seqs]] as never,
    );
    for (const x of r.rows) ids.set(Number(x.seq), x.source_id);
  }
  const sources = seqs.map((seq) => {
    const id = ids.get(seq);
    if (id === undefined)
      throw new ReadError("internal", `a deletion's source ${seq} not in the register`, {
        reason: "inconsistent",
      });
    return id;
  });
  // Only the rows of tables in the caller's range: a table judged by its ID, one a switch dropped
  // since included (03-data-model/04-write-and-read «Visible scope»), as `placeOf` judges an item's.
  const range = slot.rangeTables;
  const listed = [...results]
    .filter((x) => range === undefined || range.has(x.table))
    .sort((a, b) => a.k - b.k)
    .slice(0, EXTENT_LIMIT);
  const inCatalog = (table: string) => slot.compiled.tables.some((t) => t.id === table);
  // The versions that took effect, the latest first: read only when a table was dropped since.
  const earlier = listed.every((x) => inCatalog(x.table))
    ? []
    : (await slotVersions(tx, slot.slot)).map((v) => v.compiled).reverse();
  const nameOf = (table: string) => {
    const dropped = !inCatalog(table);
    const name = (dropped ? earlier : [compiled, slot.compiled])
      .flatMap((v) => v.tables)
      .find((t) => t.id === table)?.name;
    if (name === undefined)
      throw new ReadError("internal", `a deletion's table ${table} in no version of its slot`, {
        reason: "inconsistent",
      });
    return {
      table: `${slot.name}.${name}`,
      ...(dropped ? { dropped_table: table as TableId } : {}),
    };
  };
  const rows: RowRef[] = [];
  for (const x of listed) {
    const table = nameOf(x.table);
    if (x.entity !== undefined) rows.push({ ...table, entity: x.entity });
    else if (x.row !== undefined) rows.push({ ...table, row: x.row });
    else
      throw new ReadError("internal", "a deletion's result names no row", {
        reason: "inconsistent",
      });
  }
  return { sources, rows };
}
