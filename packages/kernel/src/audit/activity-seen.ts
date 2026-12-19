// `activity_last_seen` (02-architecture §7 «Durability of read_log», §8 (c), from storage format 8):
// the moment each principal last called `activity`, shown as a connection's `last_activity_at`. It
// is not a read record (K10), and is written differently: once `activity` has answered, the moment
// is noted in this process. A store with `recordReads` (server mode) writes it at once, at most
// once every 60 seconds per principal in a process, in that kind of transaction (no tenant lock,
// no seal looked at), and a failure to write it does not change the answer: the next call writes
// it again. A store without (local mode) keeps it with its read buffer, written when the reads are
// flushed (../ops/flush-reads.ts).

import type { TenantStore, Tx } from "../store/ports.ts";
import { storeIdentity } from "./store-identity.ts";

/** How long a principal's moment is not written again in one process, in server mode. */
export const SEEN_INTERVAL_MS = 60_000;

const pending = new WeakMap<object, Map<string, string>>();
const written = new WeakMap<object, Map<string, number>>();

const mapOf = <V>(m: WeakMap<object, Map<string, V>>, store: object): Map<string, V> => {
  // Kept by the store's own identity, as its read buffer is (./store-identity.ts).
  const at = storeIdentity(store);
  let x = m.get(at);
  if (x === undefined) {
    x = new Map();
    m.set(at, x);
  }
  return x;
};

/** Writes `moments` (principal → instant), a later instant kept over an earlier one. */
async function writeSeen(
  tx: Pick<Tx, "query">,
  moments: readonly (readonly [string, string])[],
): Promise<void> {
  for (const [actor, at] of moments)
    await tx.query(
      `INSERT INTO activity_last_seen (actor, at) VALUES ($1, $2)
       ON CONFLICT (actor) DO UPDATE SET at = GREATEST(activity_last_seen.at, EXCLUDED.at)`,
      [actor, at],
    );
}

/** Notes that `actor` called `activity` at `at` (an instant; its milliseconds pace the writes). */
export async function noteActivitySeen(
  store: TenantStore,
  actor: string,
  at: string,
): Promise<void> {
  if (store.recordReads === undefined) {
    mapOf(pending, store).set(actor, at);
    return;
  }
  const w = mapOf(written, store);
  const now = Date.parse(at);
  const last = w.get(actor);
  // A clock set back since is no reason to wait for it to catch up: written again.
  if (last !== undefined && now >= last && now - last < SEEN_INTERVAL_MS) return;
  try {
    await store.recordReads((tx) => writeSeen(tx, [[actor, at]]));
    w.set(actor, now);
  } catch {
    // Not written: the answer stands, and the next call writes it again.
  }
}

/** How many moments `store` keeps, not written yet (local mode). */
export const seenPending = (store: object): number => pending.get(storeIdentity(store))?.size ?? 0;

/**
 * Writes the moments `store` keeps in `tx`, the flush's transaction; gives a way to put them back
 * should that transaction not commit.
 */
export async function flushSeen(tx: Pick<Tx, "query">, store: object): Promise<() => void> {
  const m = pending.get(storeIdentity(store));
  if (m === undefined || m.size === 0) return () => {};
  const taken = [...m];
  m.clear();
  await writeSeen(tx, taken);
  return () => {
    for (const [actor, at] of taken) if (!m.has(actor)) m.set(actor, at);
  };
}
