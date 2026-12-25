// The order to cancel several deletions of one row in, as it is said (03-deletion «Cancelling a
// deletion and the grace period», the order of cancelling): from the last confirmed back. By the
// rows each affects, those it only took a candidate from included; whether the ones left would refuse each other is not worked out.

import type { Instant, ItemId } from "@fluxvita/saveslot-contract-core";
import { rowsAffected } from "../pending/pending-targets.ts";
import type { ReadTx } from "../store/ports.ts";

/** A deletion still pending, with when it is carried out. */
export interface PendingDeletionRef {
  readonly deletion: ItemId;
  readonly expires_at: Instant;
}

interface Of {
  /** The confirmation's seq. */
  readonly confirmed: number;
  readonly slot: string;
  readonly now: Instant;
}

type Found = PendingDeletionRef & { readonly confirmed: number };

/** For each row `d` affects, the slot's privacy deletions on it that can still be cancelled. */
async function onEachRow(tx: ReadTx, d: Of): Promise<Found[][]> {
  const r = await tx.query<{ id: string; due_at: string; seq: unknown }>(
    `SELECT d.id, d.due_at, d.confirmed_seq AS seq FROM deletions d
       JOIN log_events e ON e.seq = d.confirmed_seq
       WHERE e.slot = $1 AND d.kind = 'privacy' AND d.state = 'pending'`,
    [d.slot],
  );
  const open = r.rows
    .filter((x) => Date.parse(x.due_at) > Date.parse(d.now))
    .map((x) => ({
      deletion: x.id as ItemId,
      expires_at: x.due_at as Instant,
      confirmed: Number(x.seq),
    }));
  // One alone, itself or another, is never enough to say anything.
  if (open.length < 2) return [];
  const rows = await rowsAffected(tx, [...new Set([d.confirmed, ...open.map((x) => x.confirmed)])]);
  return [...(rows.get(d.confirmed) ?? [])].map((row) =>
    open.filter((x) => rows.get(x.confirmed)?.has(row)),
  );
}

/** Each once, the last confirmed first; undefined: none. */
function listed(xs: readonly Found[]): PendingDeletionRef[] | undefined {
  if (xs.length === 0) return undefined;
  return [...new Map(xs.map((x) => [x.deletion, x])).values()]
    .sort((a, b) => b.confirmed - a.confirmed)
    .map(({ deletion, expires_at }) => ({ deletion, expires_at }));
}

/** The deletions to cancel before `d`, pending itself: where three or more are on one of its rows. */
export async function cancelFirst(tx: ReadTx, d: Of): Promise<PendingDeletionRef[] | undefined> {
  return listed(
    (await onEachRow(tx, d))
      .filter((on) => on.length >= 3)
      .flatMap((on) => on.filter((x) => x.confirmed > d.confirmed)),
  );
}

/** The deletions left on the rows of `d`, cancelled by now, with one confirmed after it among them. */
export async function stillPending(tx: ReadTx, d: Of): Promise<PendingDeletionRef[] | undefined> {
  return listed(
    (await onEachRow(tx, d))
      .map((on) => on.filter((x) => x.confirmed !== d.confirmed))
      .filter((on) => on.length >= 2 && on.some((x) => x.confirmed > d.confirmed))
      .flat(),
  );
}
