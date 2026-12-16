// The previous release and this build on one control database and one cell
// (docs/zh-CN/process/decisions/server-more-than-one-process.md, decision 8; 02-architecture §8
// «控制面库的升级»): this build changes the control database's format, so an upgrade from the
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
// The previous release is the published package, installed outside the repository; its directory
// (the one holding its node_modules) is SAVESLOT_TEST_PREVIOUS, and its version
// SAVESLOT_TEST_PREVIOUS_VERSION. Its `saveslot server` runs as a process of its own; its kernel
// and backend are imported from there. This build runs in the test's process. Without the
// directory the file is skipped, and says so; with SAVESLOT_TEST_PREVIOUS_REQUIRED=1 its absence
// is an error. PostgreSQL only (`pnpm test:postgres`). Tenants' databases are made in the cell
// under their own names, as a deployment's are, and dropped when the file ends. Fictional names.

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { CONTROL_FORMAT, writeUserSession } from "@fluxvita/saveslot-service";
import { PgliteBackend } from "@fluxvita/saveslot-store-pglite";
import { openControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testCell, testPostgres } from "../../store-postgres/src/testing/test-postgres.fixture.ts";
import { LEDGER, type Outcome } from "./contract-suite.fixture.ts";
import { CURRENT_FORMAT } from "./format-sample-paths.fixture.ts";
import { httpDriver, httpRequest } from "./http-driver.fixture.ts";
import { serverCommand } from "./server-commands.ts";
import { testRoot } from "./test-root.fixture.ts";
import { TEXTS } from "./texts.ts";

const T = 180_000;
const SESSION_ENDS = "2099-01-01T00:00:00.000Z";
const PASSWORD = "correct horse battery";

/**
 * The previous release's install directory, or undefined when the file is skipped (said on
 * stderr): none is given, or the server's URL is one `saveslot server` does not take. With
 * SAVESLOT_TEST_PREVIOUS_REQUIRED=1 either is an error.
 */
function previousRelease(): string | undefined {
  const skip = (why: string): undefined => {
    if (process.env["SAVESLOT_TEST_PREVIOUS_REQUIRED"] === "1") {
      throw new Error(`SAVESLOT_TEST_PREVIOUS_REQUIRED=1, but ${why}`);
    }
    process.stderr.write(`skipped: the tests against the previous release (${why})\n`);
    return undefined;
  };
  const dir = process.env["SAVESLOT_TEST_PREVIOUS"];
  if (dir === undefined || dir === "") return skip("SAVESLOT_TEST_PREVIOUS names no install of it");
  // Both releases are given it as their control and cell database URLs, which take no parameter
  // but sslmode (server-config.ts): a Unix socket's `?host=<dir>`, which the other PostgreSQL
  // tests accept, is refused there.
  const url = new URL(process.env["SAVESLOT_TEST_POSTGRES_URL"] as string);
  if ([...url.searchParams.keys()].some((k) => k !== "sslmode")) {
    return skip("SAVESLOT_TEST_POSTGRES_URL is to be a TCP one, with no parameter but sslmode");
  }
  return dir;
}

const cell = testCell();
const previous = cell === undefined ? undefined : previousRelease();
// First: its removal runs after every other hook of the file. Made only when the file runs: a
// skipped file runs no `afterAll`, and would leave it behind.
const tmp = previous === undefined ? undefined : testRoot("saveslot-previous-release-", T);
/** The file's temporary directory (the file runs). */
const root = (): string => (tmp as NonNullable<typeof tmp>).root;

const result = (o: Outcome): Record<string, unknown> => {
  if (!("result" in o)) throw new Error(`refused: ${JSON.stringify(o.error)}`);
  return o.result;
};

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

/**
 * The previous release's server backend opening a tenant's storage (`LIVE`), in a Node process of
 * its own: what it says, or that it opened it.
 */
const OPEN_TENANT = `
const store = await import(process.env.STORE);
const backend = new store.PostgresBackend({ cells: { main: JSON.parse(process.env.CELL) } });
let out;
try {
  const live = await backend.open({ kind: "postgres", cell: "main", database: process.env.LIVE });
  await live.close();
  out = { opened: true };
} catch (e) {
  out = { refused: { name: e.name, code: e.code, message: e.message } };
}
process.stdout.write(JSON.stringify(out));
`;

/** A user session of `USER`'s, written into the control database by the previous release's library. */
const SESSION = `
const [service, store] = await Promise.all([import(process.env.SERVICE), import(process.env.STORE)]);
const db = await store.openControlDatabase(JSON.parse(process.env.CELL), process.env.CONTROL);
try {
  const token = await db.write((tx) =>
    service.writeUserSession(tx, process.env.USER_ID, { expiresAt: process.env.EXPIRES }),
  );
  process.stdout.write(JSON.stringify(token));
} finally {
  await db.close();
}
`;

/**
 * The previous release's kernel importing the export file `FILE` into an empty local staging
 * storage in `DIR` (`importIntoStaging`), in a Node process of its own: how the import ended, and
 * the last event it applied.
 */
const IMPORT_FILE = `
import { createReadStream } from "node:fs";
const [kernel, store] = await Promise.all([import(process.env.KERNEL), import(process.env.PGLITE)]);
const staging = await new store.PgliteBackend().open({ kind: "pglite", dir: process.env.DIR }, { create: true });
let out;
try {
  await kernel.importIntoStaging({ staging, body: createReadStream(process.env.FILE) });
  out = { imported: true };
} catch (e) {
  out = { rejected: { name: e.name, reason: e.reason, kind: e.kind, seq: e.seq } };
}
const last = await staging.read((tx) => tx.query("SELECT max(seq)::int8 AS s FROM events"));
out.applied = Number(last.rows[0]?.s ?? 0);
await staging.close();
process.stdout.write(JSON.stringify(out));
`;

/**
 * The previous release's local backend opening the store in `DIR` (its PGlite data directory's
 * parent), in a Node process of its own: what it says, or that it opened it.
 */
const OPEN_LOCAL = `
const store = await import(process.env.PGLITE);
let out;
try {
  const s = await new store.PgliteBackend().open({ kind: "pglite", dir: process.env.DIR });
  await s.close();
  out = { opened: true };
} catch (e) {
  out = { refused: { name: e.name, code: e.code, message: e.message } };
}
process.stdout.write(JSON.stringify(out));
`;

/** The previous release as installed: its version, its command, and its libraries' code run. */
interface Previous {
  readonly version: string;
  readonly bin: string;
  /** Runs `script` (a module) in a Node process of its own; gives the JSON it writes. */
  run(script: string, env: Record<string, string>): Promise<unknown>;
  /**
   * The same, the module given as a file: needed where the previous release starts a worker
   * thread (its PGlite DB Worker), which inherits the process's flags (`--input-type` is taken
   * only with `-e`).
   */
  runFile(file: string, env: Record<string, string>): Promise<unknown>;
}

function loadPrevious(dir: string): Previous {
  const pkg = (name: string) => join(dir, "node_modules", "@fluxvita", name);
  const bin = join(pkg("saveslot"), "dist", "bin.js");
  if (!existsSync(bin)) throw new Error(`SAVESLOT_TEST_PREVIOUS: no saveslot installed in ${dir}`);
  const { version } = JSON.parse(readFileSync(join(pkg("saveslot"), "package.json"), "utf8")) as {
    version: string;
  };
  const wanted = process.env["SAVESLOT_TEST_PREVIOUS_VERSION"];
  if (wanted !== undefined && wanted !== "" && wanted !== version) {
    throw new Error(`SAVESLOT_TEST_PREVIOUS holds saveslot ${version}, not ${wanted}`);
  }
  const entry = (name: string) => pathToFileURL(join(pkg(name), "dist", "index.js")).href;
  return {
    version,
    bin,
    run: (script, env) => runNode(["--input-type=module", "-e", script], env),
    runFile: (file, env) => runNode([file], env),
  };
  function runNode(argv: readonly string[], env: Record<string, string>): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const c = spawn(process.execPath, argv, {
        env: {
          PATH: process.env["PATH"] ?? "",
          KERNEL: entry("saveslot-kernel"),
          SERVICE: entry("saveslot-service"),
          STORE: entry("saveslot-store-postgres"),
          PGLITE: entry("saveslot-store-pglite"),
          ...env,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      let err = "";
      c.stdout.setEncoding("utf8").on("data", (d: string) => {
        out += d;
      });
      c.stderr.setEncoding("utf8").on("data", (d: string) => {
        err += d;
      });
      c.on("error", reject);
      c.on("close", (code) =>
        code === 0
          ? resolve(JSON.parse(out))
          : reject(new Error(`the previous release's script ended (${code}): ${err}`)),
      );
    });
  }
}

describe.skipIf(previous === undefined)(
  "the previous release and this build on one control database and one cell",
  () => {
    const pg = testPostgres(cell);
    const control = pg.name();
    const url = new URL(process.env["SAVESLOT_TEST_POSTGRES_URL"] ?? "postgres://unused/postgres");
    const controlUrl = new URL(url);
    controlUrl.pathname = `/${control}`;
    let prev: Previous;
    /** The previous release's environment; this build's is the same but for its own port. */
    let env: Record<string, string>;
    let thisEnv: Record<string, string>;
    let passwordFile: string;
    /** Tenants' databases made in the cell, by account name. */
    const tenants = new Map<string, string>();
    const sessions = new Map<string, string>();
    const running = new Set<ChildProcess>();

    beforeAll(async () => {
      prev = loadPrevious(previous as string);
      await (await openControlDatabase(pg.cell, control, { create: true })).close();
      const keys = join(root(), "keys");
      mkdirSync(keys, { mode: 0o700 });
      passwordFile = join(keys, "password");
      writeFileSync(passwordFile, `${PASSWORD}\n`, { mode: 0o600 });
      env = {
        SAVESLOT_CONTROL_DATABASE_URL: controlUrl.href,
        SAVESLOT_CELL_DATABASE_URL: url.href,
        SAVESLOT_PUBLIC_URL: "http://127.0.0.1:8080",
        SAVESLOT_HANDLE_KEY_FILE: join(keys, "handle-key"),
        SAVESLOT_LISTEN: `127.0.0.1:${await freePort()}`,
        SAVESLOT_SHUTDOWN_DRAIN: "0",
      };
      // A port of its own: had this build started where it is to refuse, it is its own refusal
      // or state that fails the case, not the previous release's port being taken.
      thisEnv = { ...env, SAVESLOT_LISTEN: `127.0.0.1:${await freePort()}` };
    }, T);

    afterAll(async () => {
      for (const c of running) c.kill("SIGKILL");
      for (const name of tenants.values()) {
        await pg.admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      }
    }, T);

    const listenOf = (e: Record<string, string>) => {
      const [host, port] = (e["SAVESLOT_LISTEN"] as string).split(":");
      return { host: host as string, port: Number(port) };
    };
    /** Where the previous release listens, and where this build does. */
    const listen = () => listenOf(env);
    const thisListen = () => listenOf(thisEnv);

    /** The previous release's `saveslot server …`, run to its end. */
    function previousCommand(
      argv: readonly string[],
    ): Promise<{ code: number | null; out: string; err: string }> {
      return new Promise((resolve, reject) => {
        const c = spawn(process.execPath, [prev.bin, "server", ...argv], {
          env: { PATH: process.env["PATH"] ?? "", HOME: root(), ...env },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let out = "";
        let err = "";
        c.stdout.setEncoding("utf8").on("data", (d: string) => {
          out += d;
        });
        c.stderr.setEncoding("utf8").on("data", (d: string) => {
          err += d;
        });
        c.on("error", reject);
        c.on("close", (code) => resolve({ code, out, err }));
      });
    }

    /** The previous release's `saveslot server start`, once it listens; `stop` ends it. */
    async function previousServer(): Promise<{ stop: () => Promise<number | null> }> {
      const c = spawn(process.execPath, [prev.bin, "server", "start"], {
        env: { PATH: process.env["PATH"] ?? "", HOME: root(), ...env },
        stdio: ["ignore", "pipe", "pipe"],
      });
      running.add(c);
      let out = "";
      let err = "";
      const closed = new Promise<number | null>((r) => c.on("close", (code) => r(code)));
      await new Promise<void>((resolve, reject) => {
        c.stdout.setEncoding("utf8").on("data", (d: string) => {
          out += d;
          if (out.includes("listens on")) resolve();
        });
        c.stderr.setEncoding("utf8").on("data", (d: string) => {
          err += d;
        });
        void closed.then((code) =>
          reject(new Error(`the previous release's server ended (${code}): ${err}`)),
        );
      });
      return {
        stop: async () => {
          c.kill("SIGTERM");
          const code = await closed;
          running.delete(c);
          return code;
        },
      };
    }

    /** This build's `saveslot server start`, in this process, once it listens. */
    async function thisServer(): Promise<{ stop: () => Promise<number> }> {
      let stop!: () => void;
      const stopped = new Promise<void>((r) => {
        stop = r;
      });
      let listening!: () => void;
      const listens = new Promise<void>((r) => {
        listening = r;
      });
      let err = "";
      const run = serverCommand(["start"], {
        env: thisEnv,
        out: (l) => {
          if (l.includes("listens on")) listening();
        },
        err: (l) => {
          err += `${l}\n`;
        },
        stopped: () => stopped,
        stoppedAgain: () => new Promise(() => {}),
      });
      await Promise.race([
        listens,
        run.then((code) => {
          throw new Error(`this build's server ended (${code}): ${err}`);
        }),
      ]);
      return {
        stop: async () => {
          stop();
          return run;
        },
      };
    }

    /**
     * This build's `saveslot server start` where it is to refuse: the code and what it wrote on
     * stderr. Not told to stop (a stop while it waits for the lock ends it with 0, nothing done):
     * had it started after all, it is stopped after a while and fails the case.
     */
    async function thisStart(): Promise<{ code: number; err: string }> {
      let err = "";
      let listened = false;
      let stop!: () => void;
      const stopped = new Promise<void>((r) => {
        stop = r;
      });
      const timer = setTimeout(stop, 60_000);
      try {
        const code = await serverCommand(["start"], {
          env: thisEnv,
          out: (l) => {
            if (l.includes("listens on")) {
              listened = true;
              stop();
            }
          },
          err: (l) => {
            err += `${l}\n`;
          },
          stopped: () => stopped,
          stoppedAgain: () => new Promise(() => {}),
        });
        expect(listened).toBe(false);
        return { code, err };
      } finally {
        clearTimeout(timer);
      }
    }

    /** The control database's tables and its `control_meta` rows but the server generation. */
    async function controlState(): Promise<unknown> {
      const tables = await pg.sql(
        control,
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
      );
      const meta = await pg.sql(
        control,
        "SELECT key, value FROM control_meta WHERE key <> 'server_generation' ORDER BY key",
      );
      const indexes = await pg.sql(
        control,
        "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1",
      );
      return { tables: tables.rows, meta: meta.rows, indexes: indexes.rows };
    }

    const controlFormat = async () =>
      Number(
        (await pg.sql(control, "SELECT value FROM control_meta WHERE key = 'format'")).rows[0]?.[
          "value"
        ],
      );

    /** A user session of `name`'s, written by the previous release's library, as its server reads it. */
    async function session(name: string): Promise<void> {
      const user = String(
        (await pg.sql(control, "SELECT id FROM accounts WHERE name = $1", [name])).rows[0]?.["id"],
      );
      const t = (await pg.sql(control, "SELECT database FROM tenants WHERE owner = $1", [user]))
        .rows[0]?.["database"];
      tenants.set(name, t as string);
      const token = await prev.run(SESSION, {
        CELL: JSON.stringify(pg.cell),
        CONTROL: control,
        USER_ID: user,
        EXPIRES: SESSION_ENDS,
      });
      sessions.set(name, token as string);
    }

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
        const prev = loadPrevious(previous as string);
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
