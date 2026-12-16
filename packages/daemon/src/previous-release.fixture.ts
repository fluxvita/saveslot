// A previous release, as published, beside this build: where it is installed, its libraries' code
// run in a Node process of their own, and its `saveslot server` beside this build's on one control
// database and one cell (02-architecture §8 «Each version's upgrade kind»).
//
// Each release line a test is written against is installed outside the repository, in a directory
// of its own named by SAVESLOT_TEST_PREVIOUS_<major>_<minor> (SAVESLOT_TEST_PREVIOUS_0_3 for 0.3.x),
// and is the version SAVESLOT_TEST_PREVIOUS_VERSIONS pins for that line ("0.3.0 0.4.3"), the list
// CI installs them from in its `test-postgres` job. Without the directory the test's file
// is skipped, and says so; with SAVESLOT_TEST_PREVIOUS_REQUIRED=1 its absence is an error.

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openControlDatabase, type PostgresCell } from "@fluxvita/saveslot-store-postgres";
import { afterAll, beforeAll, expect } from "vitest";
import type { Outcome } from "./contract-suite.fixture.ts";
import { serverCommand } from "./server-commands.ts";

export const T = 180_000;
export const SESSION_ENDS = "2099-01-01T00:00:00.000Z";
const PASSWORD = "correct horse battery";

/** The variable naming the install of release line `line` ("0.3"). */
export const previousVariable = (line: string): string =>
  `SAVESLOT_TEST_PREVIOUS_${line.replace(".", "_")}`;

/** The version SAVESLOT_TEST_PREVIOUS_VERSIONS pins for release line `line`, if it pins one. */
export function pinnedVersion(line: string): string | undefined {
  const of = (process.env["SAVESLOT_TEST_PREVIOUS_VERSIONS"] ?? "")
    .split(/\s+/)
    .filter((v) => v.startsWith(`${line}.`));
  return of.length === 1 ? of[0] : undefined;
}

/**
 * Release line `line`'s install directory, or undefined when the file is skipped (said on
 * stderr): none is given, or (`server`) the server's URL is one `saveslot server` does not take.
 * With SAVESLOT_TEST_PREVIOUS_REQUIRED=1 either is an error.
 */
export function previousRelease(
  line: string,
  opts: { readonly server?: boolean } = {},
): string | undefined {
  const name = previousVariable(line);
  const skip = (why: string): undefined => {
    if (process.env["SAVESLOT_TEST_PREVIOUS_REQUIRED"] === "1") {
      throw new Error(`SAVESLOT_TEST_PREVIOUS_REQUIRED=1, but ${why}`);
    }
    process.stderr.write(`skipped: the tests against release ${line} (${why})\n`);
    return undefined;
  };
  const dir = process.env[name];
  if (dir === undefined || dir === "") return skip(`${name} names no install of it`);
  if (pinnedVersion(line) === undefined) {
    return skip(`SAVESLOT_TEST_PREVIOUS_VERSIONS pins no version of ${line}`);
  }
  if (opts.server === true) {
    // Both releases are given it as their control and cell database URLs, which take no
    // parameter but sslmode (server-config.ts): a Unix socket's `?host=<dir>`, which the other
    // PostgreSQL tests accept, is refused there.
    const url = new URL(process.env["SAVESLOT_TEST_POSTGRES_URL"] as string);
    if ([...url.searchParams.keys()].some((k) => k !== "sslmode")) {
      return skip("SAVESLOT_TEST_POSTGRES_URL is to be a TCP one, with no parameter but sslmode");
    }
  }
  return dir;
}

export const result = (o: Outcome): Record<string, unknown> => {
  if (!("result" in o)) throw new Error(`refused: ${JSON.stringify(o.error)}`);
  return o.result;
};

export async function freePort(): Promise<number> {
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
export const OPEN_TENANT = `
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
 * the last event it applied (0 when none).
 */
export const IMPORT_FILE = `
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
// The log's table as that release names it: \`events\` up to format 5, \`log_events\` from 6.
const last = await staging.read(async (tx) => {
  const t = await tx.query("SELECT to_regclass('public.log_events') IS NOT NULL AS l");
  return tx.query(
    t.rows[0].l
      ? "SELECT max(seq)::int8 AS s FROM log_events"
      : "SELECT max(seq)::int8 AS s FROM events",
  );
});
out.applied = Number(last.rows[0]?.s ?? 0);
await staging.close();
process.stdout.write(JSON.stringify(out));
`;

/**
 * The previous release's local backend opening the store in `DIR` (its PGlite data directory's
 * parent), in a Node process of its own: what it says, or that it opened it.
 */
export const OPEN_LOCAL = `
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
export interface Previous {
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

/**
 * Release line `line` as installed in `dir`: an error when what is there is not the version
 * SAVESLOT_TEST_PREVIOUS_VERSIONS pins for that line, or the list pins none.
 */
export function loadPrevious(dir: string, line: string): Previous {
  const pkg = (name: string) => join(dir, "node_modules", "@fluxvita", name);
  const bin = join(pkg("saveslot"), "dist", "bin.js");
  if (!existsSync(bin))
    throw new Error(`${previousVariable(line)}: no saveslot installed in ${dir}`);
  const { version } = JSON.parse(readFileSync(join(pkg("saveslot"), "package.json"), "utf8")) as {
    version: string;
  };
  const wanted = pinnedVersion(line);
  if (wanted === undefined) {
    throw new Error(`SAVESLOT_TEST_PREVIOUS_VERSIONS pins no version of ${line}`);
  }
  if (version !== wanted) {
    throw new Error(`${previousVariable(line)} holds saveslot ${version}, not ${wanted}`);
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

/**
 * The previous release and this build on one control database (`control`, made here) and the cell
 * of `pg`, each its own port: their commands and servers, the control database's state, and user
 * sessions the previous release's library writes. Call it in a `describe`; the previous release
 * is loaded before the describe's tests, and what was started or made is ended when they end.
 */
/** What `stopAllPair` uses of the test-postgres fixture's `testPostgres`. */
export interface PairPostgres {
  readonly cell: PostgresCell;
  name(): string;
  sql(
    database: string,
    text: string,
    params?: readonly (string | number | null)[],
  ): Promise<{ rows: Record<string, unknown>[] }>;
  admin(text: string): Promise<unknown>;
}

export function stopAllPair(o: {
  readonly line: string;
  readonly dir: string;
  readonly pg: PairPostgres;
  readonly root: () => string;
}) {
  const { pg, root } = o;
  const control = pg.name();
  const url = new URL(process.env["SAVESLOT_TEST_POSTGRES_URL"] ?? "postgres://unused/postgres");
  const controlUrl = new URL(url);
  controlUrl.pathname = `/${control}`;
  let prev!: Previous;
  /** The previous release's environment; this build's is the same but for its own port. */
  let env: Record<string, string>;
  let thisEnv: Record<string, string>;
  let passwordFile = "";
  /** Tenants' databases made in the cell, by account name. */
  const tenants = new Map<string, string>();
  const sessions = new Map<string, string>();
  const running = new Set<ChildProcess>();

  beforeAll(async () => {
    prev = loadPrevious(o.dir, o.line);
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

  return {
    control,
    prev: () => prev,
    passwordFile: () => passwordFile,
    tenants,
    sessions,
    /** Where the previous release listens, and where this build does. */
    listen: () => listenOf(env),
    thisListen: () => listenOf(thisEnv),
    previousCommand,
    previousServer,
    thisServer,
    thisStart,
    controlState,
    controlFormat,
    session,
  };
}
