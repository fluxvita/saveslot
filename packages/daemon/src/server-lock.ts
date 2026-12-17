// "The server is running" (docs/zh-CN/spec/06-cli.md §4.1 `saveslot server start`, `server restore`;
// 02-architecture §9): a session-level advisory lock on the control database, held in one of two
// modes. Any number of `server start` processes hold it shared while they run; `server restore`
// and an upgrade of the control database hold it alone, and only when no process runs. A starting
// process first tries it alone: had, no other process runs, and it upgrades the control database
// and records the settings' fingerprint before it goes down to shared, without a gap (shared taken,
// then alone released, both on its own session). Not had, it waits, at most SHARED_WAIT_MS, each
// try alone first and then shared: had alone, it goes on as above. The lock goes with the
// connection: a process that dies releases it.

import type { ControlDatabase } from "@fluxvita/saveslot-store-postgres";

/** The lock's key, fixed: "SaveSrv1". */
export const SERVER_LOCK = 0x5361_7665_5372_7631n;

/** How long a starting process waits for the lock, while another holds it alone. */
export const SHARED_WAIT_MS = 30_000;

/** The polling interval while waiting for it: at least this, plus as much again at random. */
const SHARED_POLL_MS = 100;

const key = SERVER_LOCK.toString();

/** Takes the lock alone on `db`'s connection if no other session holds it in either mode; whether it did. */
export async function takeServerLock(db: ControlDatabase): Promise<boolean> {
  const r = await db.write((tx) =>
    tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [key]),
  );
  return r.rows[0]?.got === true;
}

/** Releases the lock held alone on `db`'s connection. */
export async function releaseServerLock(db: ControlDatabase): Promise<void> {
  await db.write((tx) => tx.query("SELECT pg_advisory_unlock($1)", [key]));
}

/**
 * Goes from holding the lock alone to holding it shared, on `db`'s connection, with no moment
 * holding neither: shared taken first (the session's own hold alone does not stand in its way),
 * then alone released. Another session trying it alone meanwhile never gets it.
 */
export async function shareServerLock(db: ControlDatabase): Promise<void> {
  await db.write(async (tx) => {
    await tx.query("SELECT pg_advisory_lock_shared($1)", [key]);
    await tx.query("SELECT pg_advisory_unlock($1)", [key]);
  });
}

/**
 * Waits for the lock on `db`'s connection, trying again every SHARED_POLL_MS or so, for at most
 * `ms`: each try alone first, then shared. How it was had, or undefined when the wait ended without
 * it; had shared while no other session holds it, it is had alone. Waiting takes no other
 * connection, and `signal` aborted ends it at once (undefined), before any try. A session holding
 * it alone (a restore, an upgrade, another process starting) is what is waited out; of two waiting
 * once it is let go, one has it alone, and the other goes on waiting until that one is down to
 * shared.
 */
export async function awaitServerLock(
  db: ControlDatabase,
  o: { readonly ms?: number; readonly signal?: AbortSignal } = {},
): Promise<"alone" | "shared" | undefined> {
  const until = performance.now() + (o.ms ?? SHARED_WAIT_MS);
  for (;;) {
    if (o.signal?.aborted === true) return undefined;
    if (await takeServerLock(db)) return "alone";
    // Had shared, it is tried alone once more on this session (its own hold does not stand in the
    // way): let go between the two tries, nobody else holds it, and it is had alone, the shared
    // hold given back so that alone is all this session holds.
    const r = await db.write(async (tx) => {
      const shared = await tx.query<{ got: boolean }>(
        "SELECT pg_try_advisory_lock_shared($1) AS got",
        [key],
      );
      if (shared.rows[0]?.got !== true) return undefined;
      const alone = await tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [
        key,
      ]);
      if (alone.rows[0]?.got !== true) return "shared" as const;
      await tx.query("SELECT pg_advisory_unlock_shared($1)", [key]);
      return "alone" as const;
    });
    if (r !== undefined) return r;
    const left = until - performance.now();
    if (left <= 0) return undefined;
    const pause = Math.min(left, SHARED_POLL_MS * (1 + Math.random()));
    await new Promise<void>((resolve) => {
      const t = setTimeout(done, pause);
      function done() {
        clearTimeout(t);
        o.signal?.removeEventListener("abort", done);
        resolve();
      }
      o.signal?.addEventListener("abort", done, { once: true });
    });
  }
}

/**
 * Takes the lock shared on `db`'s connection if no other session holds it alone; whether it did.
 * What a server does once connected again after a break of its control database's connection
 * (02-architecture §7 «Break of the control database»): others running hold it shared too, and do not stand in the way.
 */
export async function tryShareServerLock(db: ControlDatabase): Promise<boolean> {
  const r = await db.write((tx) =>
    tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock_shared($1) AS got", [key]),
  );
  return r.rows[0]?.got === true;
}

/** Releases the lock held shared on `db`'s connection. */
export async function releaseSharedServerLock(db: ControlDatabase): Promise<void> {
  await db.write((tx) => tx.query("SELECT pg_advisory_unlock_shared($1)", [key]));
}
