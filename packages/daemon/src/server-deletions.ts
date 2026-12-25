// A whole tenant's deletion on this server's one cell (docs/zh-CN/spec/02-architecture.md §9
// «Deleting a whole tenant (server mode)»): the service's `TenantDeletions` given the PostgreSQL side, for the
// operator's command (`server tenant delete`) and for each server process's scan.

import {
  type CellIdentity,
  type ControlDb,
  cellItem,
  type DiscardDatabase,
  databaseOf,
  type ImportHolders,
  recordedCellItem,
  ServerControlPlane,
  stagingDiscarder,
  TenantDeletions,
  type TenantEntry,
  type TenantPoolOptions,
} from "@fluxvita/saveslot-service";
import {
  addressIdentity,
  clusterIdentityOfStore,
  dropTenantDatabases,
  instanceResidue,
  noAnswer,
  outOfReach,
  PostgresBackend,
  tenantDatabasesOn,
} from "@fluxvita/saveslot-store-postgres";
import type { ServerConfig } from "./server-config.ts";

/** How often each server process scans for whole tenant deletions to carry out (02-architecture §7). */
export const DELETION_SCAN_MS = 5 * 60 * 1000;

/** The deletions over the control database `db` and the one cell's storage. */
export function cellDeletions(o: {
  readonly config: ServerConfig;
  readonly db: ControlDb;
  readonly holders: ImportHolders;
  readonly backend: TenantPoolOptions["backend"];
  readonly external: boolean;
  /** Drops a database of the one cell (run-server.ts's `cellDiscarder`). */
  readonly discardDatabase: DiscardDatabase;
  /** The cell's server as the fingerprint tells it apart (run-server.ts's `cellIdentityOf`). */
  readonly cellIdentity: () => Promise<CellIdentity>;
}): TenantDeletions {
  const { config } = o;
  const inCell = (cell: string) => {
    if (cell !== config.cellName)
      throw new Error("the tenant's database is not in this server's cell");
  };
  /**
   * Whether `now`, a server a connection is on, is `recorded` (a `cellItem`), told apart as that one
   * was: by its address, also when it gives its system identifier by now; by that identifier, not
   * known when it does not give it.
   */
  const compare = (
    recorded: string,
    now: CellIdentity,
  ): "same" | "other_server" | "identity_unreadable" => {
    const byAddress = recorded.startsWith("url:");
    if (!byAddress && now.by === "url") return "identity_unreadable";
    const it = byAddress ? addressIdentity(config.cell) : now;
    return recorded === cellItem(it) ? "same" : "other_server";
  };
  // For the connection ③ acts on, with the server ① recorded. None recorded: another.
  const is = (server: string | undefined) => (now: CellIdentity) =>
    server === undefined ? "other_server" : compare(server, now);
  /**
   * As `is`, and with the server the deployment records too, where it records one: with the instance
   * moved and the servers started on the new one, the cell's address can come to lead to the former one
   * again, still up, and what is dropped there leaves the copy in use. The first that is not the same.
   */
  const inUseToo =
    (server: string | undefined, recorded: string | undefined) => (now: CellIdentity) => {
      const on = is(server)(now);
      return on !== "same" || recorded === undefined ? on : compare(recorded, now);
    };
  /** The databases ③ drops, in this server's cell only. */
  const dropOf = (entry: TenantEntry) => {
    if (entry.ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
    inCell(entry.ref.cell);
    return {
      tenantDatabase: databaseOf(entry.id),
      database: entry.ref.database,
      ...(entry.staging === undefined ? {} : { staging: entry.staging }),
    };
  };
  return new TenantDeletions({
    db: o.db,
    holders: o.holders,
    backend: o.backend,
    identity: { kind: o.external ? "external" : "local" },
    // The server the cell is on, told apart as the configuration fingerprint tells it: only the one
    // the deployment records (06-cli §4.1 «Settings every process shares»).
    recordedServer: async (cell, { tx, store } = {}) => {
      if (cell !== config.cellName || !(o.backend instanceof PostgresBackend)) return undefined;
      const recorded = await recordedCellItem(o.db, tx);
      if (recorded === undefined) return undefined;
      const now =
        store === undefined
          ? await o.cellIdentity()
          : await clusterIdentityOfStore(store, config.cell);
      const on = compare(recorded, now);
      return on === "same" ? { server: recorded } : on;
    },
    dropDatabases: async (entry, server, inUse) => {
      const recorded = await recordedCellItem(o.db);
      let elsewhere = false;
      const r = await dropTenantDatabases(config.cell, dropOf(entry), (now) => {
        if (!inUse) return inUseToo(server, recorded)(now);
        const on = is(server)(now);
        if (on !== "same") return on;
        const deployed = is(recorded)(now);
        elsewhere = deployed === "other_server";
        return deployed;
      });
      return elsewhere ? "not_in_use" : r;
    },
    databasesHere: async (entry, server) => {
      const here = await tenantDatabasesOn(config.cell, dropOf(entry), is(server));
      if (typeof here === "string") return here;
      // Asked of the connection the names were read on, as ① asks: the deployment's own server only.
      const recorded = await recordedCellItem(o.db);
      const on = recorded === undefined ? "other_server" : compare(recorded, here.server);
      if (recorded === undefined || on === "other_server") return "not_in_use";
      return on === "same" ? { ...here, server: recorded } : on;
    },
    storeOn: async (store, server) =>
      compare(server, await clusterIdentityOfStore(store, config.cell)),
    instanceResidue: async (cell, server) => {
      inCell(cell);
      return instanceResidue(config.cell, inUseToo(server, await recordedCellItem(o.db)));
    },
    discardStaging: stagingDiscarder({
      control: ServerControlPlane.over(o.db),
      discardDatabase: o.discardDatabase,
      inFlight: "wait",
    }),
    outOfReach,
    noAnswer,
  });
}
