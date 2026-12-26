// The order to cancel several deletions of one row in, as it is said (03-deletion «Cancelling a
// deletion and the grace period», the order of cancelling): from the last confirmed back. By the
// rows each affects, those it only took a candidate from included; whether the ones left would refuse
// each other is not worked out.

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

/**
 * The slot's privacy deletions that can still be cancelled, by the rows each affects: `of(x)` gives
 * those on each row of the one confirmed at `x`, itself included while it is pending.
 */
async function byRow(tx: ReadTx, d: Of): Promise<(confirmed: number) => Found[][]> {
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
  if (open.length < 2) return () => [];
  const rows = await rowsAffected(tx, [...new Set([d.confirmed, ...open.map((x) => x.confirmed)])]);
  return (confirmed) =>
    [...(rows.get(confirmed) ?? [])].map((row) =>
      open.filter((x) => rows.get(x.confirmed)?.has(row)),
    );
}

/**
 * The deletions `from` gives and those `next` gives of each, until none is new: one held up on a row
 * can hold up others on its other rows. The last confirmed first; undefined: none.
 */
function followed(
  from: readonly Found[],
  next: (x: Found) => readonly Found[],
): PendingDeletionRef[] | undefined {
  const found = new Map<number, Found>();
  const todo = [...from];
  for (let x = todo.pop(); x !== undefined; x = todo.pop()) {
    if (found.has(x.confirmed)) continue;
    found.set(x.confirmed, x);
    todo.push(...next(x));
  }
  if (found.size === 0) return undefined;
  return [...found.values()]
    .sort((a, b) => b.confirmed - a.confirmed)
    .map(({ deletion, expires_at }) => ({ deletion, expires_at }));
}

/**
 * The deletions to cancel before `d`, pending itself: those confirmed after it where three or more
 * are on one of its rows, and those to cancel before these.
 */
export async function cancelFirst(tx: ReadTx, d: Of): Promise<PendingDeletionRef[] | undefined> {
  const of = await byRow(tx, d);
  const later = (confirmed: number) =>
    of(confirmed)
      .filter((on) => on.length >= 3)
      .flatMap((on) => on.filter((x) => x.confirmed > confirmed));
  return followed(later(d.confirmed), (x) => later(x.confirmed));
}

/**
 * The deletions left on the rows of `d`, cancelled by now, where one confirmed after it is among two
 * or more, and those on the rows of these.
 */
export async function stillPending(tx: ReadTx, d: Of): Promise<PendingDeletionRef[] | undefined> {
  const of = await byRow(tx, d);
  return followed(
    of(d.confirmed)
      .filter((on) => on.length >= 2 && on.some((x) => x.confirmed > d.confirmed))
      .flat(),
    (x) => of(x.confirmed).flat(),
  );
}
