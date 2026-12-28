// The periodic clean-up of the Artifacts' idempotency records (02-architecture §8 «Application-layer
// storage»; 12-artifacts/04-lifecycle §4): records past their window physically deleted. A tenant
// that is open has it every hour (so within a day of expiry), when it is opened and before it is
// closed; one that is closed keeps its records until it is opened again, which cleans them first.
// The records hold no text (only IDs, numbers and hashes), so waiting for an opening costs nothing.
//
// The shares withdrawn longer ago than they are kept go with them (12-artifacts/06-sharing
// «5. Listing and withdrawing»).
//
// Never in the way: a clean-up that fails is reported, and the opening, the close or the timer goes
// on; the next one deletes what this one did not.

import type { AppTx } from "./app-storage.ts";
import { APP_SCHEMA, withAppStorage } from "./app-storage.ts";
import { deleteOldShares } from "./artifacts/share-storage.ts";

/** How often a tenant that is open is cleaned up. */
export const REQUESTS_CLEANUP_MS = 60 * 60 * 1000;

/** Physically deletes the idempotency records expired by `now`, in `tx`: how many. */
export async function deleteExpiredRequests(a: AppTx, now: string): Promise<number> {
  // `expires_at` is a canonical instant (`toISOString()`), so ordering it as text orders the instants.
  const r = await a.query<{ n: number | string }>(
    `WITH gone AS (DELETE FROM ${APP_SCHEMA}.artifact_requests WHERE expires_at <= $1 RETURNING 1)
     SELECT count(*) AS n FROM gone`,
    [now],
  );
  return Number(r.rows[0]?.n ?? 0);
}

/**
 * Cleans up the tenant's expired idempotency records in a write transaction of its own: how many
 * were deleted, or undefined when it failed (`onFailed` told; it never throws).
 */
export async function cleanUpArtifactRequests(
  store: { write<T>(fn: (tx: AppTx) => Promise<T>): Promise<T> },
  role: string,
  now: string,
  onFailed: (error: unknown) => void,
): Promise<number | undefined> {
  try {
    return await store.write((tx) =>
      withAppStorage(tx, role, async (a) => {
        await deleteOldShares(a, now);
        return deleteExpiredRequests(a, now);
      }),
    );
  } catch (e) {
    try {
      onFailed(e);
    } catch {
      // A report that fails is not the clean-up's failure.
    }
    return undefined;
  }
}
