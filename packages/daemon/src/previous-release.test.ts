// The previous release and this build on one control database and one cell
// (docs/zh-CN/process/decisions/server-more-than-one-process.md, decision 8; 02-architecture §8
// «The control database's upgrade»): this build changes the control database's format, so an upgrade from the
// previous release stops every process first. What keeps the two apart, either way round:
//
// - the previous release running, this build refuses to start (the control format is older, and
//   it does not have the server lock alone), changes nothing, and the previous release goes on
//   serving;
// - once every process was stopped and this build upgraded the control database, the previous
//   release refuses to start, and changes nothing;
// - a tenant whose log holds an event shape this build added (`principal.scope_changed`, a
//   `schema.compiled` of `v` = 2) is refused by the previous release when it opens the tenant's
//   storage, before any replay could meet that event: this build's storage format is newer
//   (02-architecture §8). An export's manifest carries no storage format but the lowest event
//   format version covering its events (09-event-format §1.7, §8): 2 for such a tenant, and the
//   previous release's kernel, which knows only 1, refuses this build's export of it at the
//   manifest as a file of a newer saveslot, before it reads any event.
//
// The previous release is 0.3 as published, installed outside the repository, in the directory
// SAVESLOT_TEST_PREVIOUS_0_3 names (previous-release.fixture.ts). Its `saveslot server` runs as a
// process of its own; its kernel and backend are imported from there. This build runs in the
// test's process. Without the directory the file is skipped, and says so; with
// SAVESLOT_TEST_PREVIOUS_REQUIRED=1 its absence is an error. PostgreSQL only (`pnpm test:postgres`). Tenants' databases are made in the cell
// under their own names, as a deployment's are, and dropped when the file ends. Fictional names.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONTROL_FORMAT, writeUserSession } from "@fluxvita/saveslot-service";
import { PgliteBackend } from "@fluxvita/saveslot-store-pglite";
import { openControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { beforeAll, describe, expect, it } from "vitest";
import { testCell, testPostgres } from "../../store-postgres/src/testing/test-postgres.fixture.ts";
import { LEDGER } from "./contract-suite.fixture.ts";
import { CURRENT_FORMAT } from "./format-sample-paths.fixture.ts";
import { httpDriver, httpRequest } from "./http-driver.fixture.ts";
import {
  IMPORT_FILE,
  loadPrevious,
  OPEN_LOCAL,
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

const cell = testCell();
const previous = cell === undefined ? undefined : previousRelease("0.3", { server: true });
// First: its removal runs after every other hook of the file. Made only when the file runs: a
// skipped file runs no `afterAll`, and would leave it behind.
const tmp = previous === undefined ? undefined : testRoot("saveslot-previous-release-", T);
/** The file's temporary directory (the file runs). */
const root = (): string => (tmp as NonNullable<typeof tmp>).root;

describe.skipIf(previous === undefined)(
  "the previous release and this build on one control database and one cell",
  () => {
    const pg = testPostgres(cell);
    const pair = stopAllPair({ line: "0.3", dir: previous as string, pg, root });
    const {
      control,
      tenants,
      sessions,
      listen,
      thisListen,
      previousCommand,
      previousServer,
      thisServer,
      thisStart,
      controlState,
      controlFormat,
      session,
    } = pair;
    let prev: Previous;
    let passwordFile: string;
    beforeAll(() => {
      prev = pair.prev();
      passwordFile = pair.passwordFile();
    });

    it(
      "the previous release running: this build refuses to start and changes nothing; the previous release goes on serving",
      async () => {
        const init = await previousCommand([
          "init",
          "--user",
          "robin",
          "--password-file",
          passwordFile,
        ]);
        expect(init.code, init.err).toBe(0);
        const added = await previousCommand([
          "user",
          "add",
          "sam",
          "--password-file",
          passwordFile,
        ]);
        expect(added.code, added.err).toBe(0);
        // The previous release's control format: older than this build's.
        const older = await controlFormat();
        expect(older).toBeLessThan(CONTROL_FORMAT);
        for (const name of ["robin", "sam"]) await session(name);

        const p = await previousServer();
        try {
          const on = httpDriver(listen);
          result(await on(sessions.get("robin") as string, "schema_draft", { document: LEDGER }));
          const before = await controlState();

          const refused = await thisStart();
          expect(refused.code).toBe(5);
          expect(refused.err).toContain(TEXTS.server.controlUpgradeNeedsAlone("control"));
          expect(await controlState()).toEqual(before);
          expect(await controlFormat()).toBe(older);

          // Still serving, reads and writes.
          result(
            await on(sessions.get("robin") as string, "write", {
              sv: 1,
              ops: [
                {
                  intent: "insert",
                  table: "ledger.expenses",
                  set: { date: "2026-11-20", note: "tea" },
                },
              ],
            }),
          );
          expect(
            JSON.stringify(
              result(
                await on(sessions.get("robin") as string, "query", { table: "ledger.expenses" }),
              ),
            ),
          ).toContain("tea");
          expect((await httpRequest(listen(), { method: "GET", path: "/ready" })).status).toBe(200);
        } finally {
          expect(await p.stop()).toBe(0);
        }
      },
      T,
    );

    it(
      "every process stopped, this build upgrades the control database; then the previous release refuses to start and changes nothing",
      async () => {
        const s = await thisServer();
        try {
          expect(await controlFormat()).toBe(CONTROL_FORMAT);
          const on = httpDriver(thisListen);
          // Robin's slot gets a description: a `schema.compiled` of `v` = 2.
          result(
            await on(sessions.get("robin") as string, "schema_draft", {
              document: {
                ...LEDGER,
                slot: "notes",
                description: "what robin jots down",
                tables: [{ ...LEDGER.tables[0], name: "jottings" }],
              },
            }),
          );
          // Sam's connection has its slot range changed: a `principal.scope_changed`.
          result(await on(sessions.get("sam") as string, "schema_draft", { document: LEDGER }));
          const issued = result(
            await on(sessions.get("sam") as string, "connections.issue", {
              name: "ledger-only",
              slots: ["ledger"],
            }),
          );
          result(
            await on(sessions.get("sam") as string, "connections.update", {
              id: issued["id"],
              slots: "all",
            }),
          );
        } finally {
          expect(await s.stop()).toBe(0);
        }
        const before = await controlState();
        const refused = await previousCommand(["start"]);
        expect(refused.code).toBe(5);
        expect(refused.err).toContain("are of a format this saveslot does not know");
        expect(await controlState()).toEqual(before);
        expect(await controlFormat()).toBe(CONTROL_FORMAT);
      },
      T,
    );

    // The previous release does not get as far as these events: it refuses the tenant's storage,
    // of a newer format, when it opens it.
    it.each([
      ["robin", "schema.compiled", 2],
      ["sam", "principal.scope_changed", 2],
    ] as const)(
      "%s's tenant, whose log holds a %s of v %i: the previous release refuses its storage when it opens it (format_too_new), before any replay meets that event",
      async (name, type, v) => {
        const database = tenants.get(name) as string;
        const at = (
          await pg.sql(
            database,
            "SELECT seq, header FROM log_events WHERE type = $1 ORDER BY seq DESC LIMIT 1",
            [type],
          )
        ).rows[0];
        expect(at).toBeDefined();
        expect(JSON.parse(String(at?.["header"]))["v"]).toBe(v);
        const format = async () =>
          (await pg.sql(database, "SELECT value FROM meta WHERE key = 'storage_format'")).rows[0]?.[
            "value"
          ];
        const before = await format();
        const opened = (await prev.run(OPEN_TENANT, {
          CELL: JSON.stringify(pg.cell),
          LIVE: database,
        })) as { refused?: { code: string; message: string } };
        expect(opened.refused?.code).toBe("format_too_new");
        expect(opened.refused?.message).toContain("newer than the supported format");
        expect(await format()).toBe(before);
      },
      T,
    );

    // An export carries no storage format in its manifest, but its event format: the lowest
    // version covering its events (09-event-format §1.7, §8). Whether the new shape is a version
    // of a type the previous release knows or a type it does not know at all, the file says 2, and
    // the previous release, which knows only 1, refuses it at the manifest as a file of a newer
    // saveslot (`unsupported_format`, `newer_version`), before it reads any event.
    it.each([
      ["robin", "schema.compiled"],
      ["sam", "principal.scope_changed"],
    ] as const)(
      "%s's tenant exported by this build, holding a %s it added: the previous release's import refuses it at the manifest (newer_version)",
      async (name, type) => {
        const database = tenants.get(name) as string;
        const seq = Number(
          (
            await pg.sql(
              database,
              "SELECT min(seq)::int8 AS s FROM log_events WHERE type = $1 AND (type <> 'schema.compiled' OR header LIKE '%\"v\":2%')",
              [type],
            )
          ).rows[0]?.["s"],
        );
        // Exported as a user exports a tenant: through this build's server, with a session of the
        // owner's written by this build.
        const file = join(root(), `${name}.export.jsonl`);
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
        const server = await thisServer();
        try {
          const exported = await httpRequest(thisListen(), {
            method: "GET",
            path: "/v1/export",
            token,
          });
          expect(exported.status).toBe(200);
          writeFileSync(file, exported.body);
        } finally {
          expect(await server.stop()).toBe(0);
        }
        const script = join(root(), "import-file.mjs");
        writeFileSync(script, IMPORT_FILE);
        const r = (await prev.runFile(script, {
          FILE: file,
          DIR: join(root(), `${name}-staging`),
        })) as { rejected?: Record<string, unknown>; applied: number };
        expect(seq).toBeGreaterThan(0);
        expect(readFileSync(file, "utf8").split("\n", 1)[0]).toContain('"event_format":2');
        expect(r.rejected).toEqual({
          name: "ImportRejected",
          reason: "unsupported_format",
          kind: "newer_version",
        });
        // Refused at the first line: no event of the file is taken.
        expect(r.applied).toBe(0);
      },
      T,
    );
  },
);

describe.skipIf(previous === undefined)(
  "the previous release and a local store this build wrote",
  () => {
    it(
      "the previous release refuses a store of this build's format when it opens it, and changes nothing",
      async () => {
        const prev = loadPrevious(previous as string, "0.3");
        const dir = join(root(), "local-store");
        // PgliteBackend itself: in the run on PostgreSQL the tests' backend is PostgreSQL.
        const made = await new PgliteBackend().open({ kind: "pglite", dir }, { create: true });
        await made.close();
        /** The store as this build reads it: `meta` but for the owner's epoch, its relations and functions. */
        const state = async () => {
          const s = await new PgliteBackend().open({ kind: "pglite", dir });
          try {
            return await s.read(async (tx) => ({
              meta: (
                await tx.query(
                  "SELECT key, value FROM meta WHERE key <> 'ownership_epoch' ORDER BY key",
                )
              ).rows,
              relations: (
                await tx.query(
                  "SELECT relname, relkind FROM pg_class WHERE relnamespace = 'public'::regnamespace ORDER BY 1",
                )
              ).rows,
              functions: (
                await tx.query(
                  "SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace ORDER BY 1",
                )
              ).rows,
            }));
          } finally {
            await s.close();
          }
        };
        const before = await state();
        expect(before.meta).toContainEqual({
          key: "storage_format",
          value: String(CURRENT_FORMAT),
        });
        // From a file, not `-e`: the previous release's DB Worker is a thread of that process, and
        // inherits its flags (`--input-type` is taken only with `-e`).
        const script = join(root(), "open-local.mjs");
        writeFileSync(script, OPEN_LOCAL);
        const r = (await prev.runFile(script, { DIR: dir })) as {
          refused?: { code: string; message: string };
        };
        expect(r.refused?.code).toBe("format_too_new");
        expect(r.refused?.message).toContain(`storage format ${CURRENT_FORMAT} is newer`);
        expect(await state()).toEqual(before);
      },
      T,
    );
  },
);
