// A tenant whose storage format upgrade fails in server mode (02-architecture §8 «The upgrade mechanism», its
// failures): the step is not run again until the back-off has passed. Over the server's API, on
// PostgreSQL: a tenant taken back to format 5, the process given the kernel's step from 5 with a
// fault in its log tables' part, so that the step's proof fails as it would on a real mismatch.
// Its uses within the minute are answered as the failure was, without running the step, and the
// service log has the failure once and, at the first refusal, `upgrade_failed` marked backing off
// with the next try; past the minute the step runs again, and failing, waits two.
//
// PostgreSQL only (`pnpm test:postgres`): the back-off is the server mode's; without a server the
// file is skipped. The tenant's database is made in the cell under its own name, and dropped when
// the file ends. Fictional names.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  addLocalUser,
  CursorKeys,
  databaseOf,
  initControlPlane,
  initLocalAccounts,
  initOAuthTables,
  type LocalAccounts,
  type ServerControlPlane,
  type TenantId,
  writeUserSession,
} from "@fluxvita/saveslot-service";
import { type ControlDatabase, openControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toFormat5 } from "../../store-postgres/src/testing/format-5.fixture.ts";
import { testCell, testPostgres } from "../../store-postgres/src/testing/test-postgres.fixture.ts";
import { httpDriver } from "./http-driver.fixture.ts";
import { cellBackend, type RunningServer, runServer } from "./run-server.ts";
import type { ServerConfig } from "./server-config.ts";
import { testRoot } from "./test-root.fixture.ts";

const T = 120_000;
const CELL = "main";
const SESSION_ENDS = "2099-01-01T00:00:00.000Z";
const NOW = "2026-12-07T10:00:00.000Z";

const cell = testCell();
// First: its removal runs after every other hook of the file. Made only when the file runs.
const tmp = cell === undefined ? undefined : testRoot("saveslot-upgrade-backoff-", T);

describe.skipIf(cell === undefined)(
  "server mode: a tenant's failed format upgrade backs off",
  () => {
    const pg = testPostgres(cell);
    const control = pg.name();
    let db: ControlDatabase;
    let accounts: LocalAccounts;
    let cp: ServerControlPlane;
    let config: ServerConfig;
    const made: string[] = [];
    const servers: RunningServer[] = [];

    beforeAll(async () => {
      db = await openControlDatabase(pg.cell, control, { create: true });
      cp = await initControlPlane(db);
      await initOAuthTables(db);
      accounts = await initLocalAccounts(db);
      const keys = join((tmp as NonNullable<typeof tmp>).root, "keys");
      mkdirSync(keys, { mode: 0o700 });
      config = {
        control: { cell: pg.cell, database: control },
        cell: pg.cell,
        cellName: CELL,
        publicUrl: "http://127.0.0.1:8080",
        handleKeyFile: join(keys, "handle-key"),
        listen: { host: "127.0.0.1", port: 0 },
        trustedProxies: [],
        allowedOrigins: [],
        shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
        tenants: { maxOpen: 50, idleSeconds: 300 },
        residueRewriteLimitMb: 64,
      };
      await CursorKeys.createFile(config.handleKeyFile);
    }, T);

    afterAll(async () => {
      for (const s of servers.splice(0)) await s.close();
      await db?.close();
      for (const name of made) await pg.admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    }, T);

    const formatOf = async (tenant: TenantId) =>
      Number(
        (await pg.sql(databaseOf(tenant), "SELECT value FROM meta WHERE key = 'storage_format'"))
          .rows[0]?.["value"],
      );

    it(
      "the step's proof failing: answered alike within the minute without running the step, logged once and once backing off; past it, run again, then two minutes",
      async () => {
        const backend = cellBackend(config, () => {});
        const { user, tenant } = await addLocalUser(accounts, {
          control: cp,
          backend,
          name: "robin",
          password: "correct horse battery",
          cell: CELL,
          cells: new Set([CELL]),
          now: NOW,
        });
        made.push(databaseOf(tenant));
        const session = await db.write((tx) =>
          writeUserSession(tx, user, { expiresAt: SESSION_ENDS }),
        );
        const F = await formatOf(tenant);
        // Back to format 5, as a store the previous release wrote.
        await toFormat5(
          await backend.open({ kind: "postgres", cell: CELL, database: databaseOf(tenant) }, {}),
        );
        expect(await formatOf(tenant)).toBe(5);

        let clock = NOW;
        const seen: { event: string; fields: Readonly<Record<string, string>> }[] = [];
        const server = await runServer({
          config,
          version: "0.0.0-test",
          now: () => clock,
          warn: (event, fields) => seen.push({ event, fields }),
          testing: {
            // The step to 6 with a fault, and no step after it.
            formatUpgrade: {
              format: 6,
              steps: [{ from: 5, logTablesFault: { kind: "alter_header", seq: 1 } }],
            },
          },
        });
        servers.push(server);
        const call = httpDriver(() => server.address);
        const of = (event: string) => seen.filter((x) => x.event === event);

        // Answered `internal`, each with an incident of its own.
        const internal = { error: expect.objectContaining({ code: "internal" }) };
        expect(await call(session, "catalog", {})).toEqual(internal);
        expect(of("upgrade_step")).toHaveLength(1);
        expect(of("upgrade_failed")).toEqual([
          {
            event: "upgrade_failed",
            fields: { database: databaseOf(tenant), step: "5->6", mismatch: "header", seq: "1" },
          },
        ]);
        // Within the minute: answered alike, the step not run; told backing off once.
        clock = "2026-12-07T10:00:30.000Z";
        expect(await call(session, "catalog", {})).toEqual(internal);
        clock = "2026-12-07T10:00:59.000Z";
        expect(await call(session, "catalog", {})).toEqual(internal);
        expect(of("upgrade_step")).toHaveLength(1);
        expect(of("upgrade_failed").slice(1)).toEqual([
          {
            event: "upgrade_failed",
            fields: {
              tenant,
              database: databaseOf(tenant),
              step: "5->6",
              mismatch: "header",
              seq: "1",
              backoff: "true",
              next_at: "2026-12-07T10:01:00.000Z",
            },
          },
        ]);
        // Past the minute: the step runs again, fails again, and the next wait is two minutes.
        clock = "2026-12-07T10:01:00.000Z";
        expect(await call(session, "catalog", {})).toEqual(internal);
        expect(of("upgrade_step")).toHaveLength(2);
        clock = "2026-12-07T10:01:01.000Z";
        expect(await call(session, "catalog", {})).toEqual(internal);
        expect(of("upgrade_failed").at(-1)?.fields).toMatchObject({
          backoff: "true",
          next_at: "2026-12-07T10:03:00.000Z",
        });
        expect(of("upgrade_failed")).toHaveLength(4);
        expect(await formatOf(tenant)).toBe(5);
      },
      T,
    );
  },
);
