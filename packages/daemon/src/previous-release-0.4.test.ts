// 0.4 and this build, the version that adds Artifacts (02-architecture §8 «Each version's upgrade
// kind»): the upgrade from 0.4 stops every process first, for control format 4 to 5, and opening a
// tenant's storage upgrades it from format 6 to 7. What the section says of it, each a case:
//
// - 0.4 running, this build refuses to start (the control format is older, and it does not have
//   the server lock alone), changes nothing, and 0.4 goes on serving;
// - once every process was stopped, this build upgrades the control database and, opening them,
//   the tenants' storages; what 0.4 wrote reads the same;
// - after that there is no going back to 0.4: it refuses to start on control format 5, and
//   refuses an upgraded tenant's storage (format 7) with `format_too_new`, changing nothing;
// - an export holding a `principal.registered` (`v` = 2) or a `principal.scope_changed` (`v` = 3)
//   whose `scopes` contains `saveslot.artifact` says event format 3 in its manifest, and 0.4
//   refuses it at the manifest (`unsupported_format`, `newer_version`), applying nothing; a tenant
//   that never issued such a connection has no such event in its export;
//
// The same on a local store is store-pglite's previous-release-0.4-local.test.ts.
//
// 0.4 is the release as published, installed outside the repository, in the directory
// SAVESLOT_TEST_PREVIOUS_0_4 names (previous-release.fixture.ts). Its `saveslot server` runs as a
// process of its own; its kernel and backends are imported from there. This build runs in the
// test's process. Without the directory the file is skipped, and says so; with
// SAVESLOT_TEST_PREVIOUS_REQUIRED=1 its absence is an error. PostgreSQL only (`pnpm
// test:postgres`). Fictional names.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONTROL_FORMAT, writeUserSession } from "@fluxvita/saveslot-service";
import { openControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { beforeAll, describe, expect, it } from "vitest";
import { testCell, testPostgres } from "../../store-postgres/src/testing/test-postgres.fixture.ts";
import { LEDGER } from "./contract-suite.fixture.ts";
import { CURRENT_FORMAT as STORAGE_FORMAT_VERSION } from "./format-sample-paths.fixture.ts";
import { httpDriver, httpRequest } from "./http-driver.fixture.ts";
import {
  IMPORT_FILE,
  OPEN_TENANT,
  type Previous,
  previousRelease,
  result,
  SESSION_ENDS,
  stopAllPair,
  T,
} from "./previous-release.fixture.ts";
import { testRoot } from "./test-root.fixture.ts";
import { TEXTS } from "./texts.ts";

const ARTIFACT_SCOPES = [
  "saveslot.read",
  "saveslot.write",
  "saveslot.schema",
  "saveslot.artifact",
] as const;

const cell = testCell();
const previous = cell === undefined ? undefined : previousRelease("0.4", { server: true });
// First: its removal runs after every other hook of the file. Made only when the file runs: a
// skipped file runs no `afterAll`, and would leave it behind.
const tmp = previous === undefined ? undefined : testRoot("saveslot-previous-0.4-", T);
/** The file's temporary directory (the file runs). */
const root = (): string => (tmp as NonNullable<typeof tmp>).root;

describe.skipIf(previous === undefined)(
  "0.4 and this build on one control database and one cell",
  () => {
    const pg = testPostgres(cell);
    const pair = stopAllPair({ line: "0.4", dir: previous as string, pg, root });
    const { control, tenants, sessions, listen, thisListen, controlState, controlFormat } = pair;
    let prev: Previous;
    beforeAll(() => {
      prev = pair.prev();
    });

    const storageFormat = async (database: string) =>
      Number(
        (await pg.sql(database, "SELECT value FROM meta WHERE key = 'storage_format'")).rows[0]?.[
          "value"
        ],
      );

    /** A tenant's storage as this build reads it: `meta` but the owner's epoch, its relations. */
    async function tenantState(database: string): Promise<unknown> {
      const meta = await pg.sql(
        database,
        "SELECT key, value FROM meta WHERE key <> 'ownership_epoch' ORDER BY key",
      );
      const relations = await pg.sql(
        database,
        "SELECT n.nspname, c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast') ORDER BY 1, 2",
      );
      return { meta: meta.rows, relations: relations.rows };
    }

    /** `name`'s tenant exported through this build's server, with a session this build writes. */
    async function exportOf(name: string): Promise<string> {
      const database = tenants.get(name) as string;
      const owner = String(
        (await pg.sql(control, "SELECT owner FROM tenants WHERE database = $1", [database]))
          .rows[0]?.["owner"],
      );
      const db = await openControlDatabase(pg.cell, control);
      let token: string;
      try {
        token = await db.write((tx) =>
          writeUserSession(tx, owner as never, { expiresAt: SESSION_ENDS }),
        );
      } finally {
        await db.close();
      }
      const server = await pair.thisServer();
      try {
        const exported = await httpRequest(thisListen(), {
          method: "GET",
          path: "/v1/export",
          token,
        });
        expect(exported.status).toBe(200);
        const file = join(root(), `${name}.export.jsonl`);
        writeFileSync(file, exported.body);
        return file;
      } finally {
        expect(await server.stop()).toBe(0);
      }
    }

    /** 0.4's kernel importing `file` into an empty local staging storage. */
    async function previousImport(
      file: string,
      name: string,
    ): Promise<{ imported?: true; rejected?: Record<string, unknown>; applied: number }> {
      const script = join(root(), "import-file.mjs");
      writeFileSync(script, IMPORT_FILE);
      return (await prev.runFile(script, {
        FILE: file,
        DIR: join(root(), `${name}-staging`),
      })) as { imported?: true; rejected?: Record<string, unknown>; applied: number };
    }

    const manifest = (file: string) =>
      JSON.parse(readFileSync(file, "utf8").split("\n", 1)[0] as string) as Record<string, unknown>;

    it(
      "0.4 running: this build refuses to start and changes nothing; 0.4 goes on serving",
      async () => {
        for (const argv of [
          ["init", "--user", "robin", "--password-file", pair.passwordFile()],
          ["user", "add", "sam", "--password-file", pair.passwordFile()],
          ["user", "add", "kim", "--password-file", pair.passwordFile()],
        ]) {
          const r = await pair.previousCommand(argv);
          expect(r.code, r.err).toBe(0);
        }
        // 0.4's control format: older than this build's.
        const older = await controlFormat();
        expect(older).toBeLessThan(CONTROL_FORMAT);
        for (const name of ["robin", "sam", "kim"]) await pair.session(name);

        const p = await pair.previousServer();
        try {
          const on = httpDriver(listen);
          for (const name of ["robin", "sam", "kim"]) {
            const token = sessions.get(name) as string;
            result(await on(token, "schema_draft", { document: LEDGER }));
            result(
              await on(token, "write", {
                sv: 1,
                ops: [
                  {
                    intent: "insert",
                    table: "ledger.expenses",
                    set: { date: "2026-11-20", note: `tea for ${name}` },
                  },
                ],
              }),
            );
          }
          for (const name of ["robin", "sam", "kim"]) {
            expect(await storageFormat(tenants.get(name) as string)).toBeLessThan(
              STORAGE_FORMAT_VERSION,
            );
          }
          const before = await controlState();

          const refused = await pair.thisStart();
          expect(refused.code).toBe(5);
          expect(refused.err).toContain(TEXTS.server.controlUpgradeNeedsAlone("control"));
          expect(await controlState()).toEqual(before);
          expect(await controlFormat()).toBe(older);

          // Still serving, reads and writes.
          const robin = sessions.get("robin") as string;
          result(
            await on(robin, "write", {
              sv: 1,
              ops: [
                {
                  intent: "insert",
                  table: "ledger.expenses",
                  set: { date: "2026-11-21", note: "coffee" },
                },
              ],
            }),
          );
          expect(
            JSON.stringify(result(await on(robin, "query", { table: "ledger.expenses" }))),
          ).toContain("coffee");
          expect((await httpRequest(listen(), { method: "GET", path: "/ready" })).status).toBe(200);
        } finally {
          expect(await p.stop()).toBe(0);
        }
      },
      T,
    );

    it(
      "every process stopped, this build upgrades the control database and the tenants' storages it opens; what 0.4 wrote reads the same; then 0.4 refuses to start and changes nothing",
      async () => {
        const s = await pair.thisServer();
        try {
          expect(await controlFormat()).toBe(CONTROL_FORMAT);
          const on = httpDriver(thisListen);
          for (const name of ["robin", "sam", "kim"]) {
            const rows = JSON.stringify(
              result(await on(sessions.get(name) as string, "query", { table: "ledger.expenses" })),
            );
            expect(rows).toContain(`tea for ${name}`);
            expect(await storageFormat(tenants.get(name) as string)).toBe(STORAGE_FORMAT_VERSION);
          }
          // Sam issues a connection that may make boards: a `principal.registered` of `v` = 2.
          result(
            await on(sessions.get("sam") as string, "connections.issue", {
              name: "boards",
              scopes: [...ARTIFACT_SCOPES],
            }),
          );
          // Robin's has its slot range changed: a `principal.scope_changed` of `v` = 3.
          const robin = sessions.get("robin") as string;
          const issued = result(
            await on(robin, "connections.issue", {
              name: "boards-ledger",
              scopes: [...ARTIFACT_SCOPES],
              slots: ["ledger"],
            }),
          );
          result(await on(robin, "connections.update", { id: issued["id"], slots: "all" }));
          // Kim issues none: kim's log holds no event of event format version 3.
        } finally {
          expect(await s.stop()).toBe(0);
        }
        const before = await controlState();
        const refused = await pair.previousCommand(["start"]);
        expect(refused.code).toBe(5);
        expect(refused.err).toContain("are of a format this saveslot does not know");
        expect(await controlState()).toEqual(before);
        expect(await controlFormat()).toBe(CONTROL_FORMAT);
      },
      T,
    );

    it.each(["robin", "sam", "kim"])(
      "%s's tenant, upgraded: 0.4 refuses its storage when it opens it (format_too_new), and changes nothing",
      async (name) => {
        const database = tenants.get(name) as string;
        const before = await tenantState(database);
        const opened = (await prev.run(OPEN_TENANT, {
          CELL: JSON.stringify(pg.cell),
          LIVE: database,
        })) as { refused?: { code: string; message: string } };
        expect(opened.refused?.code).toBe("format_too_new");
        expect(opened.refused?.message).toContain("newer than the supported format");
        expect(await tenantState(database)).toEqual(before);
      },
      T,
    );

    it.each([
      ["sam", "principal.registered", 2],
      ["robin", "principal.scope_changed", 3],
    ] as const)(
      "%s's tenant, whose log holds a %s of v %i with saveslot.artifact, exported by this build: event format 3, and 0.4's import refuses it at the manifest (newer_version), applying nothing",
      async (name, type, v) => {
        const database = tenants.get(name) as string;
        const at = (
          await pg.sql(
            database,
            "SELECT header FROM log_events WHERE type = $1 ORDER BY seq DESC LIMIT 1",
            [type],
          )
        ).rows[0];
        expect(JSON.parse(String(at?.["header"]))["v"]).toBe(v);
        const file = await exportOf(name);
        expect(manifest(file)["event_format"]).toBe(3);
        const r = await previousImport(file, name);
        expect(r.rejected).toEqual({
          name: "ImportRejected",
          reason: "unsupported_format",
          kind: "newer_version",
        });
        expect(r.applied).toBe(0);
      },
      T,
    );

    it(
      "kim's tenant, which issued no connection with saveslot.artifact: its export holds no event of event format 3",
      async () => {
        const database = tenants.get("kim") as string;
        const artifactScoped = await pg.sql(
          database,
          "SELECT count(*)::int AS n FROM log_events WHERE (type = 'principal.registered' AND header LIKE '%\"v\":2%') OR (type = 'principal.scope_changed' AND header LIKE '%\"v\":3%')",
        );
        expect(artifactScoped.rows[0]?.["n"]).toBe(0);
        const file = await exportOf("kim");
        expect(manifest(file)["event_format"]).toBeLessThan(3);
        expect(readFileSync(file, "utf8")).not.toContain("saveslot.artifact");
      },
      T,
    );
  },
);
