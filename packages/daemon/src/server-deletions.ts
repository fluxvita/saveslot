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
  type TenantPoolOptions,
} from "@fluxvita/saveslot-service";
import {
  clusterIdentityOfStore,
  dropTenantDatabases,
  instanceResidue,
  noAnswer,
  outOfReach,
  PostgresBackend,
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
  // Whether the connection ③ acts on is to the server ① recorded. None recorded: no server is it.
  const is = (server: string | undefined) => (now: CellIdentity) => server === cellItem(now);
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
      return recorded === cellItem(now) ? recorded : undefined;
    },
    dropDatabases: async (entry, server) => {
      if (entry.ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
      inCell(entry.ref.cell);
      return dropTenantDatabases(
        config.cell,
        {
          tenantDatabase: databaseOf(entry.id),
          database: entry.ref.database,
          ...(entry.staging === undefined ? {} : { staging: entry.staging }),
        },
        is(server),
      );
    },
    instanceResidue: async (cell, server) => {
      inCell(cell);
      return instanceResidue(config.cell, is(server));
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
