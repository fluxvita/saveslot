// The server mode's import holders (02-architecture §8 «Format versions, export, import and restore», the import's
// hold across processes): an import holds its tenant by a session advisory lock on a control
// database connection of its own, and says so in the tenant directory (`tenants.import_holder`,
// written after the lock is taken and cleared before it is released). A use of the tenant that
// finds the mark asks whether another session holds the lock: held, the tenant is being imported
// into; free, the import's process ended, and the finder, once it holds the lock itself, finishes
// it by the re-entry rules.
//
// The lock's key is the first 8 bytes of the tenant ID's SHA-256, as a bigint (02-architecture §5
// `tenants`). Two tenants' keys alike is not ruled out: then an import of one is taken for one of
// the other (`busy`), or the other's holder for alive; nothing is lost either way.

import { createHash } from "node:crypto";
import type { AnchorStore, ReadTx, Tx } from "@fluxvita/saveslot-kernel";
import type { TenantId } from "./control-plane.ts";
import { type ControlDb, controlAnchorsOn } from "./server-control-plane.ts";

/**
 * A control database connection of the holder's own: closing it releases its session locks, and
 * so does its going away, told by `onLost`, whether or not the process lives on.
 */
export interface HolderConnection extends ControlDb {
  close(): Promise<void>;
  onLost(listener: () => void): void;
}

/**
 * The hold is no longer this import's: its connection went away (the lock with it) or the mark is
 * another's. The import stops where it is: no seal, no swap. Another process may have taken the
 * tenant up meanwhile, as it would for a holder that died.
 */
export class ImportHoldLost extends Error {
  override readonly name = "ImportHoldLost";
  readonly code = "import_hold_lost";
}

/**
 * An import's mark not written: the tenant is not active (a whole tenant's deletion started, 02-
 * architecture §9 «Deleting a whole tenant (server mode)»). Nothing done: the import is answered
 * `busy`.
 */
export class ImportNotMarked extends Error {
  override readonly name = "ImportNotMarked";
  readonly code = "import_not_marked";
}

/**
 * TCP keepalive on a connection that holds a lock (02-architecture §8 «The hold across processes»): a holder
 * whose host crashed or lost the network is found gone within about a minute (30 s idle, then 3
 * probes 10 s apart) rather than after the server's default (two hours on Linux). Each set on its
 * own and best effort: a database that refuses one falls back to its own keepalive. Ignored by
 * PostgreSQL on a Unix socket, where no network sits between.
 */
export const HOLD_KEEPALIVE: readonly string[] = [
  "SET tcp_keepalives_idle = 30",
  "SET tcp_keepalives_interval = 10",
  "SET tcp_keepalives_count = 3",
];

/** The holder lock's key of a tenant: its ID's SHA-256, the first 8 bytes, signed. */
export function holderLockKey(tenant: string): bigint {
  return createHash("sha256").update(tenant, "utf8").digest().readBigInt64BE(0);
}

/** The key as `pg_locks` shows a bigint advisory lock: its high and low 32 bits. */
function lockParts(key: bigint): [string, string] {
  const u = BigInt.asUintN(64, key);
  return [(u >> 32n).toString(), (u & 0xffff_ffffn).toString()];
}

/** An import's hold of a tenant: the lock, on a connection of its own. */
export interface ImportHold {
  /** Writes the tenant's mark: this import holds it. */
  mark(importId: string): Promise<void>;
  /**
   * Confirms the hold, on its own connection: the connection still there, the lock held by its
   * session, and, once a mark was written (an import's hold), the mark this import's. A finisher's
   * hold writes no mark: the lock is all it confirms. Else `ImportHoldLost`. Asked right before a
   * seal is written or lifted.
   */
  confirm(): Promise<void>;
  /**
   * Runs `fn` in a transaction on the hold's connection after confirming the hold in it, the mark
   * row locked: what the import writes to the control database from ① on (①'s staging database,
   * ④'s marker, ⑤'s swap) is written only by the import that holds the tenant at that moment.
   */
  confirmed<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** The hold's connection as a control database whose every write is `confirmed`. */
  readonly fenced: ControlDb;
  /**
   * The anchor store over `fenced`: each marker it writes (④'s, an abort's, ⑥'s end) is written
   * only while this hold holds the tenant, in one transaction with the confirmation.
   */
  readonly anchors: AnchorStore;
  /**
   * Clears the tenant's mark if it is still `importId`'s: last, before `release`. A mark another
   * import wrote since is left.
   */
  clear(importId: string): Promise<void>;
  /** Releases the lock and closes the connection. */
  release(): Promise<void>;
}

export interface ImportHolders {
  /** Whether a session other than the control database's own holds the tenant's holder lock. */
  held(tenant: TenantId): Promise<boolean>;
  /** The holder lock taken on a connection of its own; undefined when another session holds it. */
  take(tenant: TenantId): Promise<ImportHold | undefined>;
}

/** The holders over the control database `db`, each hold on a connection `open` gives. */
export function controlImportHolders(o: {
  readonly db: ControlDb;
  readonly open: () => Promise<HolderConnection>;
  /**
   * Told the first time the database refuses a keepalive setting (HOLD_KEEPALIVE), once for these
   * holders, with the refusal's SQLSTATE when it gave one: the connections then keep the server's
   * own keepalive (two hours by default on Linux), which an operator should know.
   */
  readonly onKeepaliveRefused?: (sqlState: string | undefined) => void;
}): ImportHolders {
  let keepaliveTold = false;
  const keepaliveRefused = (e: unknown) => {
    if (keepaliveTold) return;
    keepaliveTold = true;
    const s = (e as { sqlState?: unknown } | null)?.sqlState;
    try {
      o.onKeepaliveRefused?.(typeof s === "string" ? s : undefined);
    } catch {
      // A report that fails is not the hold's failure.
    }
  };
  return {
    held: async (tenant) => {
      const [hi, lo] = lockParts(holderLockKey(tenant));
      const r = await o.db.read((tx) =>
        tx.query<{ held: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM pg_locks
             WHERE locktype = 'advisory' AND granted AND classid = $1::oid AND objid = $2::oid
               AND objsubid = 1 AND pid <> pg_backend_pid()
               AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
           ) AS held`,
          [hi, lo],
        ),
      );
      return r.rows[0]?.held === true;
    },
    take: async (tenant) => {
      const key = holderLockKey(tenant).toString();
      const conn = await o.open();
      let got = false;
      // Ready only once the lock is held and the timeout turned off: anything short of that,
      // a failure of either statement included, closes the connection (and the lock with it).
      let ready = false;
      try {
        const r = await conn.write((tx) =>
          tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1::bigint) AS got", [key]),
        );
        got = r.rows[0]?.got === true;
        // The connection idles while its holder waits (a replay, a database's drop): a server's
        // idle_session_timeout must not end it, and the lock with it (02-architecture §8).
        if (got) await conn.write((tx) => tx.query("SET idle_session_timeout = 0"));
        ready = got;
      } finally {
        if (!ready) await conn.close().catch(() => {});
      }
      if (!got) return undefined;
      for (const sql of HOLD_KEEPALIVE) {
        await conn.write((tx) => tx.query(sql)).catch(keepaliveRefused);
      }
      // Gone, the lock goes with it, though this process lives on: the hold is lost for good.
      let lost = false;
      conn.onLost(() => {
        lost = true;
      });
      let marked: string | undefined;
      const [hi, lo] = lockParts(BigInt(key));
      const check = async (tx: Tx) => {
        if (lost) throw new ImportHoldLost("the import's hold is lost");
        // Unmarked (a finisher's hold), the mark is not this hold's to vouch for: the lock alone.
        const r = await tx.query<{ mine: boolean; held: boolean }>(
          `SELECT
             ($2::text IS NULL OR
              (SELECT import_holder FROM tenants WHERE id = $1 FOR UPDATE) IS NOT DISTINCT FROM $2)
               AS mine,
             EXISTS (
               SELECT 1 FROM pg_locks
               WHERE locktype = 'advisory' AND granted AND classid = $3::oid AND objid = $4::oid
                 AND objsubid = 1 AND pid = pg_backend_pid()
             ) AS held`,
          [tenant, marked ?? null, hi, lo],
        );
        if (r.rows[0]?.mine !== true || r.rows[0]?.held !== true) {
          throw new ImportHoldLost("the import's hold is lost");
        }
      };
      // What fails on the hold's connection once it is gone is the hold lost, for a read as for a
      // write: the connection tells it gone (`onLost`) before it fails a statement for that.
      const lostOr = (e: unknown): unknown =>
        lost && !(e instanceof ImportHoldLost)
          ? new ImportHoldLost("the import's hold is lost", { cause: e })
          : e;
      const onConn = async <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => {
        try {
          return await conn.write(fn);
        } catch (e) {
          throw lostOr(e);
        }
      };
      const readOn = async <T>(fn: (tx: ReadTx) => Promise<T>): Promise<T> => {
        try {
          return await conn.read(fn);
        } catch (e) {
          throw lostOr(e);
        }
      };
      const confirmed = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
        onConn(async (tx) => {
          await check(tx);
          return await fn(tx);
        });
      const fenced: ControlDb = { read: readOn, write: confirmed };
      return {
        mark: async (importId) => {
          // Only on an active tenant, or one whose deletion waits to be confirmed and was active
          // before: a deletion started first is not taken over (§8 «The hold across processes»).
          const r = await onConn((tx) =>
            tx.query(
              `UPDATE tenants SET import_holder = $2 WHERE id = $1
                 AND (state = 'active' OR (state = 'unconfirmed' AND deletion_prior = 'active'))
               RETURNING id`,
              [tenant, importId],
            ),
          );
          if (r.rows.length === 0) throw new ImportNotMarked("the tenant is not active");
          marked = importId;
        },
        confirm: () => onConn(check),
        confirmed,
        fenced,
        anchors: controlAnchorsOn(fenced),
        clear: async (importId) => {
          // Through `onConn`: the connection gone at this moment is the hold lost (importing), the
          // mark left for the next use to finish, not the driver's error.
          await onConn((tx) =>
            tx.query(
              "UPDATE tenants SET import_holder = NULL WHERE id = $1 AND import_holder = $2",
              [tenant, importId],
            ),
          );
        },
        release: async () => {
          // Closing the connection releases it; unlocked first for a connection the host keeps.
          await conn
            .write((tx) => tx.query("SELECT pg_advisory_unlock($1::bigint)", [key]))
            .catch(() => {});
          await conn.close().catch(() => {});
        },
      };
    },
  };
}
