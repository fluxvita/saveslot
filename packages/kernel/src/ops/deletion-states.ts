// A privacy deletion's state in each place (04-contract-types §4.8 `DeletionState`; 03-deletion
// «What the preview and the receipt must state»: 逻辑删除 → 物理删除时间 → 备份; 02-architecture §7 «Physical erasure on time»),
// as the receipt gives it, worked out from the store as it is now:
// - store: `logically_deleted` from the confirmation, `due` its expiry (`overdue` once past it and
//   not executed; in local mode `deferred_to_next_start`, the erasure waiting for the next start
//   when the service is not running then); `physically_deleted` from its tombstone;
// - backups: `retained` from the confirmation, `managed: false` and no `due`: saveslot does not know
//   the retention of the backups made of its store, so it gives no expiry;
// - residue: `residueStateOf` (./purge-residue.ts).
// A cancelled deletion lists none: nothing was deleted.

import type { Instant } from "@fluxvita/saveslot-contract-core";
import type { ReadTx, ResidueMode } from "../store/ports.ts";
import {
  type ResidueNotDone,
  type ResiduePlaceState,
  residueDatabaseOf,
  residueProgressOf,
  residueStateOf,
} from "./purge-residue.ts";

export interface StorePlaceState {
  readonly place: "store";
  readonly state: "logically_deleted" | "physically_deleted";
  readonly since: Instant;
  readonly due?: Instant;
  readonly overdue?: true;
  readonly deferred_to_next_start?: true;
}

export interface BackupsPlaceState {
  readonly place: "backups";
  readonly state: "retained";
  readonly since: Instant;
  readonly managed: false;
}

export type PlaceState = StorePlaceState | BackupsPlaceState | ResiduePlaceState;

/** Each place's state of deletion `id` now; empty for a cancelled one or none. */
export async function deletionStatesOf(
  tx: ReadTx,
  o: {
    readonly id: string;
    readonly now: string;
    /** Local mode: the erasure falls to the next start when the service is not running at expiry. */
    readonly local?: boolean;
    readonly residueMode?: ResidueMode;
    /**
     * The last clean-up on this store not done (`residueStatus`), known only to the process that
     * ran it (04-contract-types, "DeletionState"): the residue overdue, or refused for a grant.
     */
    readonly notDone?: ResidueNotDone | undefined;
  },
): Promise<PlaceState[]> {
  const r = await tx.query<{ state: string; due_at: string; confirmed_seq: unknown; at: string }>(
    `SELECT d.state, d.due_at, d.confirmed_seq, e.at FROM deletions d
       JOIN log_events e ON e.seq = d.confirmed_seq WHERE d.id = $1`,
    [o.id],
  );
  const d = r.rows[0];
  if (d === undefined || d.state === "cancelled") return [];
  const confirmedAt = d.at as Instant;
  const executed = await tombstoneOf(tx, o.id, Number(d.confirmed_seq));
  const store: StorePlaceState =
    executed !== null
      ? { place: "store", state: "physically_deleted", since: executed.at }
      : {
          place: "store",
          state: "logically_deleted",
          since: confirmedAt,
          due: d.due_at as Instant,
          ...(Date.parse(o.now) >= Date.parse(d.due_at) ? { overdue: true as const } : {}),
          ...(o.local === true ? { deferred_to_next_start: true as const } : {}),
        };
  const residue = residueStateOf({
    confirmedAt,
    executed,
    progress: await residueProgressOf(tx),
    onDatabase: await residueDatabaseOf(tx),
    ...(o.residueMode !== undefined ? { residueMode: o.residueMode } : {}),
    ...(o.notDone !== undefined ? { notDone: o.notDone } : {}),
  });
  return [
    store,
    { place: "backups", state: "retained", since: confirmedAt, managed: false },
    ...(residue !== undefined ? [residue] : []),
  ];
}

/** The tombstone that carried out deletion `id` (09 §5.9 `deletion.executed`), if written. */
async function tombstoneOf(
  tx: ReadTx,
  id: string,
  confirmed: number,
): Promise<{ readonly seq: number; readonly at: Instant } | null> {
  const r = await tx.query<{ seq: unknown; at: string; body: string }>(
    `SELECT e.seq, e.at, c.body FROM log_events e
       JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
       WHERE e.type = 'deletion.executed' AND e.seq > $1 ORDER BY e.seq`,
    [confirmed],
  );
  for (const x of r.rows) {
    const t = JSON.parse(x.body) as { deletion?: unknown };
    if (t.deletion === id) return { seq: Number(x.seq), at: x.at as Instant };
  }
  return null;
}
