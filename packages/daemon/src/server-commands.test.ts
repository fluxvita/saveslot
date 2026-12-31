// `saveslot server init` and `start` (06-cli §4.1 «Operations commands for self-hosted servers», «Server mode configuration», §6.2) on
// a real control database, on either backend (`pnpm test:postgres` runs this file on PostgreSQL):
// the key file and the tables made once (the identity provider's chosen by the settings), nothing
// changed the second time, `start` running until it is stopped, and each refusal with its exit code
// and without the configuration's values.

import { EventEmitter } from "node:events";
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { join } from "node:path";
import {
  ACCOUNTS_FORMAT,
  CONTROL_FORMAT,
  FINGERPRINT_ITEMS,
  initWebTables,
  OAUTH_FORMAT,
  serverGeneration,
  type TableFormatOverrides,
  WEB_FORMAT,
  WEB_TABLES,
} from "@fluxvita/saveslot-service";
import { type ControlDatabase, openControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AS_CONTROL_FORMAT_1 } from "../../service/src/control-format.fixture.ts";
import { TEST_KEY } from "../../service/src/external-assertion.fixture.ts";
import { cellFromEnv } from "../../store-postgres/src/testing/server.fixture.ts";
import { testPostgres } from "../../store-postgres/src/testing/test-postgres.fixture.ts";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import type { ServerCommandIO } from "./server-command-io.ts";
import { serverCommand, stopSignal } from "./server-commands.ts";
import { SERVER_LOCK } from "./server-lock.ts";
import type { ServerRestoreIO } from "./server-restore-command.ts";
import { testRoot } from "./test-root.fixture.ts";
import { TEXTS } from "./texts.ts";

/** A store the test backend opens: the control database of these tests. */
type TenantStore = Awaited<ReturnType<ReturnType<typeof testBackend>["open"]>>;

const T = 120_000;
// First: its removal runs after every other hook of the file.
const tmp = testRoot("saveslot-server-cmd-", T);
const root = tmp.root;

/** A password no output may hold. */
const SECRET = "pw-9c1e-must-not-show";

let n = 0;
const stores: TenantStore[] = [];
afterAll(async () => {
  for (const s of stores) await tmp.closeWarned("a control database", s);
}, T);

/** A control database of its own; `close` from the command leaves it open for the test. */
async function controlDb(): Promise<{
  store: TenantStore;
  dir: string;
  open: () => Promise<ControlDatabase>;
}> {
  const dir = join(root, `db${n++}`);
  const store = tmp.track(
    `the control database ${dir}`,
    await testBackend().open({ kind: "pglite", dir }, { create: true }),
  );
  stores.push(store);
  return {
    store,
    dir,
    open: async () => ({
      read: store.read.bind(store),
      write: store.write.bind(store),
      close: async () => {},
      onLost: () => {},
    }),
  };
}

function env(keyFile: string): Record<string, string> {
  return {
    SAVESLOT_CONTROL_DATABASE_URL: `postgres://saveslot:${SECRET}@db.internal/saveslot_control`,
    SAVESLOT_CELL_DATABASE_URL: `postgres://saveslot:${SECRET}@db.internal/postgres`,
    SAVESLOT_PUBLIC_URL: "https://saveslot.example.com",
    SAVESLOT_HANDLE_KEY_FILE: keyFile,
  };
}

async function server(
  argv: string[],
  o: Partial<ServerRestoreIO> & { env: Record<string, string> },
): Promise<{ code: number; out: string; err: string; opened: number }> {
  let out = "";
  let err = "";
  let opened = 0;
  const code = await serverCommand(argv, {
    out: (l) => {
      out += `${l}\n`;
    },
    err: (l) => {
      err += `${l}\n`;
    },
    ...o,
    ...(o.openControl !== undefined
      ? {
          openControl: (at) => {
            opened++;
            return (o.openControl as NonNullable<ServerCommandIO["openControl"]>)(at);
          },
        }
      : {}),
  });
  return { code, out, err, opened };
}

const keyDir = () => {
  const d = join(root, `keys${n++}`);
  mkdirSync(d, { mode: 0o700 });
  return d;
};

const tables = (store: TenantStore) =>
  store.read(async (tx) =>
    (
      await tx.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1",
      )
    ).rows.map((r) => r["table_name"]),
  );

describe("saveslot server init", () => {
  let db: Awaited<ReturnType<typeof controlDb>>;
  beforeAll(async () => {
    db = await controlDb();
  }, T);

  it(
    "makes the key file (0600) and the control database's tables; run again, changes nothing",
    async () => {
      const keyFile = join(keyDir(), "handle-key");
      const first = await server(["init"], { env: env(keyFile), openControl: db.open });
      expect(first).toMatchObject({ code: 0, err: "" });
      expect(first.out).toContain("Made the handle key file");
      expect(statSync(keyFile).mode & 0o777).toBe(0o600);
      const key = readFileSync(keyFile, "utf8");
      const made = await tables(db.store);
      expect(made).toEqual(
        expect.arrayContaining([
          "anchor_deletions",
          "anchor_principals",
          "anchors",
          "control_meta",
          "credentials",
          "tenants",
          // The authorization server's.
          "oauth_clients",
          "oauth_codes",
          "oauth_device_codes",
          "oauth_grants",
          "oauth_refresh_tokens",
          "web_forms",
          // The local accounts': no external login settings are given.
          "accounts",
          "web_logins",
        ]),
      );
      expect(made).not.toContain("external_users");
      const again = await server(["init"], { env: env(keyFile), openControl: db.open });
      expect(again).toMatchObject({ code: 0, err: "" });
      expect(again.out).toContain("left as it is");
      expect(readFileSync(keyFile, "utf8")).toBe(key);
      expect(await tables(db.store)).toEqual(made);
    },
    T,
  );

  it(
    "a control database of another format: refused with 5, nothing changed",
    async () => {
      const other = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      expect((await server(["init"], { env: env(keyFile), openControl: other.open })).code).toBe(0);
      await other.store.write((tx) =>
        tx.query("UPDATE control_meta SET value = '99' WHERE key = 'format'"),
      );
      const r = await server(["init"], { env: env(keyFile), openControl: other.open });
      expect(r.code).toBe(5);
      expect(r.err).toContain("a format this SaveSlot does not know");
      // What to do next, for someone who went back to an earlier version.
      expect(r.err).toContain("Run that version or a later one on this database");
      const format = await other.store.read(
        async (tx) =>
          (await tx.query("SELECT value FROM control_meta WHERE key = 'format'")).rows[0]?.[
            "value"
          ],
      );
      expect(format).toBe("99");
    },
    T,
  );
});

// `saveslot server web revoke-all` (06-cli 4.1; 13-web-viewer/02-sessions §2.3).
describe("saveslot server web revoke-all", () => {
  it(
    "voids every web session and one-time code; a deployment without the viewer's tables has none",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      expect((await server(["init"], { env: env(keyFile), openControl: db.open })).code).toBe(0);
      const none = await server(["web", "revoke-all"], { env: env(keyFile), openControl: db.open });
      expect(none).toMatchObject({
        code: 0,
        err: "",
        out: `${TEXTS.server.webRevoked({ sessions: 0, codes: 0, pending: 0, public: 0 })}\n`,
      });
      await initWebTables(db.store);
      const user = `u_${"1".repeat(26)}`;
      await db.store.write((tx) =>
        tx.exec(`INSERT INTO web_codes (code_hash, user_id, login, code_challenge, expires_at)
            VALUES ('c1', '${user}', 'l1', 'x', '2099-01-01T00:00:00.000Z');
          INSERT INTO web_sessions
              (token_hash, user_id, login, name, code_hash, established_at, expires_at)
            VALUES ('t1', '${user}', 'l1', 'robin', 'c0', '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z'),
              ('t2', '${user}', 'l2', 'robin', 'c2', '2026-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z');`),
      );
      const r = await server(["web", "revoke-all"], { env: env(keyFile), openControl: db.open });
      expect(r).toMatchObject({
        code: 0,
        err: "",
        out: `${TEXTS.server.webRevoked({ sessions: 2, codes: 1, pending: 0, public: 0 })}\n`,
      });
      const left = await db.store.read(async (tx) => [
        (await tx.query("SELECT count(*)::int AS n FROM web_sessions")).rows[0]?.["n"],
        (await tx.query("SELECT count(*)::int AS n FROM web_codes")).rows[0]?.["n"],
      ]);
      expect(left).toEqual([0, 0]);
    },
    T,
  );

  it(
    "anything after revoke-all, or another word: the usage, 2; the database unreachable: 7; a format unknown: 5",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      expect((await server(["init"], { env: env(keyFile), openControl: db.open })).code).toBe(0);
      for (const argv of [
        ["web"],
        ["web", "revoke"],
        ["web", "revoke-all", "--all"],
        ["web", "revoke-all", "x"],
      ]) {
        const r = await server(argv, { env: env(keyFile), openControl: db.open });
        expect(r, argv.join(" ")).toMatchObject({ code: 2, out: "", opened: 0 });
        expect(r.err).toContain(TEXTS.server.webUsage);
      }
      const unreachable = await server(["web", "revoke-all"], {
        env: env(keyFile),
        openControl: async () => {
          throw new Error("connection refused");
        },
      });
      expect(unreachable).toMatchObject({ code: 7, out: "" });
      expect(unreachable.err).toContain(TEXTS.server.controlUnreachable);
      await initWebTables(db.store);
      await db.store.write((tx) =>
        tx.query("UPDATE control_meta SET value = '99' WHERE key = 'web_format'"),
      );
      const unknown = await server(["web", "revoke-all"], {
        env: env(keyFile),
        openControl: db.open,
      });
      expect(unknown).toMatchObject({ code: 5, out: "" });
    },
    T,
  );
});

// The web viewer's tables: made by `server init` only with the viewer turned on (06-cli §4.1;
// 13-web-viewer/02-sessions §4); `server start` with it on and none made: 5, init first.
describe("saveslot server: the web viewer's tables", () => {
  const WEB = { SAVESLOT_WEB: "on", SAVESLOT_WEB_ORIGIN: "https://view.saveslot.example.com" };
  it(
    "init makes them only with the viewer on, and records its format and version; start with it on and none made: 5",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      expect((await server(["init"], { env: env(keyFile), openControl: db.open })).code).toBe(0);
      expect(await tables(db.store)).not.toContain("web_sessions");
      // Started with it on, by a build that carries no viewer files (this one): refused, 5.
      const start = await server(["start"], {
        env: { ...env(keyFile), ...WEB },
        openControl: db.open,
      });
      expect(start.code).toBe(5);
      expect(start.err).toContain("the web viewer's files are not in");
      const on = await server(["init"], { env: { ...env(keyFile), ...WEB }, openControl: db.open });
      expect(on).toMatchObject({ code: 0, err: "" });
      expect(await tables(db.store)).toEqual(expect.arrayContaining(["web_codes", "web_sessions"]));
      const meta = await db.store.read(
        async (tx) =>
          (
            await tx.query<{ key: string; value: string }>(
              "SELECT key, value FROM control_meta WHERE key LIKE 'web\\_%' ESCAPE '\\' ORDER BY key",
            )
          ).rows,
      );
      expect(meta).toEqual([
        { key: "web_format", value: String(WEB_FORMAT) },
        { key: "web_since", value: WEB_TABLES.since },
      ]);
    },
    T,
  );
});

describe("saveslot server downgrade (06-cli §4.1)", () => {
  const formatsOf = async (store: TenantStore) =>
    (
      await store.read((tx) =>
        tx.query(
          "SELECT value FROM control_meta WHERE key IN ('format', 'server_generation') ORDER BY key",
        ),
      )
    ).rows.map((r) => r["value"]);
  const asking = (answer: string | undefined) => {
    const asked: string[] = [];
    return {
      asked,
      terminal: () => ({
        readHidden: async (q: string) => {
          asked.push(q);
          if (answer === undefined) throw new Error("interrupted");
          return answer;
        },
        close: () => {},
      }),
    };
  };

  it(
    "says what is lost and asks; not confirmed, changes nothing; confirmed, takes the tables back",
    async () => {
      const db = await controlDb();
      const e = env(join(keyDir(), "handle-key"));
      const o = { env: e, openControl: db.open };
      expect((await server(["init"], o)).code).toBe(0);
      const before = await formatsOf(db.store);
      const none = await server(["downgrade"], { ...o, terminal: () => undefined });
      expect(none.code).toBe(8);
      expect(none.err).toContain("pass --yes");
      expect(none.out).toContain(`control: format ${CONTROL_FORMAT} to ${CONTROL_FORMAT - 1}`);
      expect(none.out).toContain("0 shares the other person has not opened yet");
      expect(none.out).toContain("0 links to Artifacts: every one of them stops working for good");
      const no = asking("n");
      expect((await server(["downgrade"], { ...o, terminal: no.terminal })).code).toBe(8);
      expect(no.asked).toHaveLength(1);
      expect(
        (await server(["downgrade"], { ...o, terminal: asking(undefined).terminal })).code,
      ).toBe(130);
      expect(await formatsOf(db.store)).toEqual(before);
      const yes = await server(["downgrade"], { ...o, terminal: asking("y").terminal });
      expect(yes).toMatchObject({ code: 0, err: "" });
      expect(yes.out).toContain("Start SaveSlot 0.7.0 now");
      expect((await formatsOf(db.store))[0]).toBe(String(CONTROL_FORMAT - 1));
      const again = await server(["downgrade", "--yes"], o);
      expect(again).toMatchObject({ code: 0, err: "" });
      expect(again.out).toContain("nothing to do");
      // This version's init upgrades them again.
      expect((await server(["init"], o)).code).toBe(0);
      expect((await formatsOf(db.store))[0]).toBe(String(CONTROL_FORMAT));
    },
    T,
  );

  it(
    "refuses a format it does not take back and a database without tables (5), and arguments it does not know (2)",
    async () => {
      const db = await controlDb();
      const o = { env: env(join(keyDir(), "handle-key")), openControl: db.open };
      expect((await server(["init"], o)).code).toBe(0);
      await db.store.write((tx) => tx.exec(AS_CONTROL_FORMAT_1));
      const r = await server(["downgrade", "--yes"], o);
      expect(r.code).toBe(5);
      expect(r.err).toContain("control tables are of a format this version does not take back");
      expect((await formatsOf(db.store))[0]).toBe("1");
      const empty = await controlDb();
      const none = await server(["downgrade", "--yes"], { ...o, openControl: empty.open });
      expect([none.code, none.out]).toEqual([5, ""]);
      expect(none.err).toContain("none of SaveSlot's tables");
      const usage = await server(["downgrade", "--now"], o);
      expect(usage).toMatchObject({ code: 2, opened: 0 });
    },
    T,
  );

  // PGlite has one connection to a database: a server holding the lock exists on PostgreSQL only.
  it.runIf(TEST_BACKEND === "postgres")(
    "while a server holds the lock: refused with 7, nothing changed",
    async () => {
      const db = await controlDb();
      const o = { env: env(join(keyDir(), "handle-key")), openControl: db.open };
      expect((await server(["init"], o)).code).toBe(0);
      const before = await formatsOf(db.store);
      const holder = await secondConnection(db.dir);
      try {
        await holder.write((tx) =>
          tx.query("SELECT pg_try_advisory_lock_shared($1)", [SERVER_LOCK.toString()]),
        );
        const r = await server(["downgrade", "--yes"], o);
        expect(r.code).toBe(7);
        expect(r.err).toContain("stop every process first");
        expect(await formatsOf(db.store)).toEqual(before);
      } finally {
        await holder.close();
      }
    },
    T,
  );
});

describe("saveslot server init: a control database of an older format (06-cli §4.1)", () => {
  const formatOf = async (store: TenantStore) =>
    (await store.read((tx) => tx.query("SELECT value FROM control_meta WHERE key = 'format'")))
      .rows[0]?.["value"];
  const asFormat1 = (store: TenantStore) => store.write((tx) => tx.exec(AS_CONTROL_FORMAT_1));

  it(
    "with no server running: upgraded, and said so; run again, nothing more",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      expect((await server(["init"], { env: env(keyFile), openControl: db.open })).code).toBe(0);
      await asFormat1(db.store);
      const r = await server(["init"], { env: env(keyFile), openControl: db.open });
      expect(r).toMatchObject({ code: 0, err: "" });
      expect(r.out).toContain(
        `Upgraded the control database's control plane tables from format 1 to ${CONTROL_FORMAT}`,
      );
      expect(await formatOf(db.store)).toBe(String(CONTROL_FORMAT));
      const again = await server(["init"], { env: env(keyFile), openControl: db.open });
      expect(again.code).toBe(0);
      expect(again.out).not.toContain("Upgraded");
    },
    T,
  );

  // PGlite has one connection to a database: a server holding the lock exists on PostgreSQL only.
  it.runIf(TEST_BACKEND === "postgres")(
    "while a server holds the lock: refused with 5, nothing changed; of this format, init goes on",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      expect((await server(["init"], { env: env(keyFile), openControl: db.open })).code).toBe(0);
      await asFormat1(db.store);
      const holder = await secondConnection(db.dir);
      try {
        const got = await holder.write((tx) =>
          tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [
            SERVER_LOCK.toString(),
          ]),
        );
        expect(got.rows[0]?.got).toBe(true);
        const r = await server(["init"], { env: env(keyFile), openControl: db.open });
        expect(r.code).toBe(5);
        expect(r.err).toContain(
          "upgraded only by a process that has the server lock alone, and this one did not",
        );
        expect(await formatOf(db.store)).toBe("1");
        await holder.write((tx) =>
          tx.query("SELECT pg_advisory_unlock($1)", [SERVER_LOCK.toString()]),
        );
        expect((await server(["init"], { env: env(keyFile), openControl: db.open })).code).toBe(0);
        expect(await formatOf(db.store)).toBe(String(CONTROL_FORMAT));
        // Of this format, a running server does not stop init.
        await holder.write((tx) =>
          tx.query("SELECT pg_try_advisory_lock($1)", [SERVER_LOCK.toString()]),
        );
        expect((await server(["init"], { env: env(keyFile), openControl: db.open })).code).toBe(0);
      } finally {
        await holder.close();
      }
    },
    T,
  );
});

// The server generation (02-architecture §7 «Break of the control database»): raised by server init each time it gets
// the "server is running" lock alone, first, before any group is upgraded or made; not while a
// server holds it. A new database, with no control tables yet, has none to raise.
describe("saveslot server init: the server generation", () => {
  it(
    "is raised by one each time init gets the lock alone; a new database's first init makes it at 0",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      const io = { env: env(keyFile), openControl: db.open };
      expect((await server(["init"], io)).code).toBe(0);
      expect(await serverGeneration(db.store)).toBe(0n);
      expect((await server(["init"], io)).code).toBe(0);
      expect(await serverGeneration(db.store)).toBe(1n);
      expect((await server(["init"], io)).code).toBe(0);
      expect(await serverGeneration(db.store)).toBe(2n);
    },
    T,
  );

  it(
    "is not raised by an init that refuses a group of a format it does not know (5): refused before anything is written",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      const io = { env: env(keyFile), openControl: db.open };
      expect((await server(["init"], io)).code).toBe(0);
      await db.store.write((tx) =>
        tx.query("UPDATE control_meta SET value = '9' WHERE key = 'accounts_format'"),
      );
      const before = await serverGeneration(db.store);
      expect((await server(["init"], io)).code).toBe(5);
      expect(await serverGeneration(db.store)).toBe(before);
    },
    T,
  );

  // PGlite has one connection to a database: a server holding the lock exists on PostgreSQL only.
  it.runIf(TEST_BACKEND === "postgres")(
    "is left as it is while a server holds the lock shared",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      const io = { env: env(keyFile), openControl: db.open };
      expect((await server(["init"], io)).code).toBe(0);
      const holder = await secondConnection(db.dir);
      try {
        await holder.write((tx) =>
          tx.query("SELECT pg_advisory_lock_shared($1)", [SERVER_LOCK.toString()]),
        );
        expect((await server(["init"], io)).code).toBe(0);
        // As the new database's first init made it.
        expect(await serverGeneration(db.store)).toBe(0n);
      } finally {
        await holder.close();
      }
    },
    T,
  );
});

// The control database's groups of tables (02-architecture §8 «The control database's upgrade»; 06-cli §4.1):
// no group but the control plane's has an earlier format in this version, so each case puts a
// made-up next format and its step in place of a group's own.
describe("saveslot server: the control database's groups of tables, an older or unknown format", () => {
  const meta = async (store: TenantStore, key: string) =>
    (
      await store.read((tx) =>
        tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = $1", [key]),
      )
    ).rows[0]?.value;
  const nextOAuth: TableFormatOverrides = {
    oauth: {
      current: OAUTH_FORMAT + 1,
      steps: [{ from: OAUTH_FORMAT, run: "CREATE TABLE oauth_extra (id text PRIMARY KEY)" }],
    },
  };
  const nextAccounts: TableFormatOverrides = {
    accounts: {
      current: ACCOUNTS_FORMAT + 1,
      steps: [{ from: ACCOUNTS_FORMAT, run: "CREATE TABLE accounts_extra (id text PRIMARY KEY)" }],
    },
  };

  it(
    "server init, with no server running: every group made is upgraded, and said so; one of a format it does not know: 5, nothing changed",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      const io = { env: env(keyFile), openControl: db.open };
      expect((await server(["init"], io)).code).toBe(0);
      const r = await server(["init"], { ...io, tableFormats: nextOAuth });
      expect(r).toMatchObject({ code: 0, err: "" });
      expect(r.out).toContain(
        `Upgraded the control database's remote authorization tables from format ${OAUTH_FORMAT} to ${OAUTH_FORMAT + 1}`,
      );
      expect(await meta(db.store, "oauth_format")).toBe(String(OAUTH_FORMAT + 1));
      // The local accounts of a format no version knows: refused before the older OAuth tables
      // are touched.
      await db.store.write(async (tx) => {
        await tx.query("UPDATE control_meta SET value = '9' WHERE key = 'accounts_format'");
        await tx.query("UPDATE control_meta SET value = $1 WHERE key = 'oauth_format'", [
          String(OAUTH_FORMAT),
        ]);
      });
      const refused = await server(["init"], { ...io, tableFormats: nextOAuth });
      expect(refused.code).toBe(5);
      expect(refused.err).toContain(TEXTS.server.startRefused("accounts", "format"));
      expect(await meta(db.store, "oauth_format")).toBe(String(OAUTH_FORMAT));
      expect(await meta(db.store, "accounts_format")).toBe("9");
    },
    T,
  );

  it(
    "server init prints each step's counts under the group it upgraded, as the step's log line has them",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      const io = { env: env(keyFile), openControl: db.open };
      expect((await server(["init"], io)).code).toBe(0);
      const counting: TableFormatOverrides = {
        oauth: {
          current: OAUTH_FORMAT + 2,
          steps: [
            {
              from: OAUTH_FORMAT,
              run: async (tx) => {
                await tx.query("CREATE TABLE oauth_counted (id text PRIMARY KEY)");
                return { grants_voided: 2, credentials_deleted: 3 };
              },
            },
            { from: OAUTH_FORMAT + 1, run: "CREATE TABLE oauth_uncounted (id text PRIMARY KEY)" },
          ],
        },
      };
      const r = await server(["init"], { ...io, tableFormats: counting });
      expect(r).toMatchObject({ code: 0, err: "" });
      const lines = r.out.split("\n");
      const at = lines.indexOf(
        `Upgraded the control database's remote authorization tables from format ${OAUTH_FORMAT} to ${OAUTH_FORMAT + 2}`,
      );
      expect(at).toBeGreaterThanOrEqual(0);
      expect(lines.slice(at + 1, at + 3)).toEqual([
        `  ${OAUTH_FORMAT}->${OAUTH_FORMAT + 1}: grants_voided 2, credentials_deleted 3`,
        `  ${OAUTH_FORMAT + 1}->${OAUTH_FORMAT + 2}`,
      ]);
    },
    T,
  );

  it(
    "server user and server restore: a group of an older format is 5, named, and not upgraded",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      const io = { env: env(keyFile), openControl: db.open };
      expect((await server(["init"], io)).code).toBe(0);
      for (const argv of [
        ["user", "list"],
        ["restore", "--tenant", "tn_99999999999999999999999999"],
      ]) {
        const r = await server(argv, { ...io, tableFormats: nextAccounts });
        expect(r.code).toBe(5);
        expect(r.err).toContain(TEXTS.server.controlTablesOld("accounts"));
        expect(await meta(db.store, "accounts_format")).toBe(String(ACCOUNTS_FORMAT));
      }
      // Of this version's format, the same command goes on.
      expect((await server(["user", "list"], io)).code).toBe(0);
    },
    T,
  );

  it(
    "a group of tables this saveslot does not know (a later version's): every command that opens the control database is 5, naming it and the version, nothing changed",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      const io = { env: env(keyFile), openControl: db.open };
      expect((await server(["init"], io)).code).toBe(0);
      const later = (since?: string) =>
        db.store.write(async (tx) => {
          await tx.query("DELETE FROM control_meta WHERE key LIKE 'sharing\\_%' ESCAPE '\\'");
          await tx.query("INSERT INTO control_meta (key, value) VALUES ('sharing_format', '1')");
          if (since !== undefined) {
            await tx.query("INSERT INTO control_meta (key, value) VALUES ('sharing_since', $1)", [
              since,
            ]);
          }
        });
      await later("99.0.0");
      const before = await tables(db.store);
      const generation = await serverGeneration(db.store);
      for (const argv of [
        ["start"],
        ["init"],
        ["restore", "--tenant", "tn_99999999999999999999999999"],
        ["user", "list"],
        ["web", "revoke-all"],
      ]) {
        const r = await server(argv, io);
        expect(r.code, argv.join(" ")).toBe(5);
        expect(r.err, argv.join(" ")).toContain(
          TEXTS.server.unknownTableGroup("sharing", "99.0.0"),
        );
        expect(r.err).toContain("saveslot 99.0.0 or later");
      }
      expect(await tables(db.store)).toEqual(before);
      expect(await meta(db.store, "format")).toBe(String(CONTROL_FORMAT));
      // Refused before anything is written: not even the server generation is raised.
      expect(await serverGeneration(db.store)).toBe(generation);
      // A group that recorded no version: said to be a later saveslot's.
      await later();
      const r = await server(["user", "list"], io);
      expect(r.code).toBe(5);
      expect(r.err).toContain(TEXTS.server.unknownTableGroup("sharing", undefined));
      expect(r.err).not.toContain("or later)");
      // Gone, the commands go on.
      await db.store.write((tx) =>
        tx.query("DELETE FROM control_meta WHERE key LIKE 'sharing\\_%' ESCAPE '\\'"),
      );
      expect((await server(["user", "list"], io)).code).toBe(0);
    },
    T,
  );

  // PGlite has one connection to a database: a server holding the lock exists on PostgreSQL only.
  it.runIf(TEST_BACKEND === "postgres")(
    "server init while a server holds the lock: a group of an older format is 5, named, nothing changed",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      const io = { env: env(keyFile), openControl: db.open };
      expect((await server(["init"], io)).code).toBe(0);
      const holder = await secondConnection(db.dir);
      try {
        await holder.write((tx) =>
          tx.query("SELECT pg_try_advisory_lock($1)", [SERVER_LOCK.toString()]),
        );
        const r = await server(["init"], { ...io, tableFormats: nextOAuth });
        expect(r.code).toBe(5);
        expect(r.err).toContain(TEXTS.server.controlUpgradeNeedsAlone("oauth"));
        expect(await meta(db.store, "oauth_format")).toBe(String(OAUTH_FORMAT));
      } finally {
        await holder.close();
      }
    },
    T,
  );
});

/** A port nothing listens on now: the system's pick for a listener closed again. */
const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const l = createServer();
    l.once("error", reject);
    l.listen(0, "127.0.0.1", () => {
      const { port } = l.address() as AddressInfo;
      l.close(() => resolve(port));
    });
  });

/** The external login's three settings, its key file holding `keys`. */
function externalEnv(keys: unknown[]): Record<string, string> {
  const keysFile = join(keyDir(), "platform-keys.json");
  writeFileSync(keysFile, JSON.stringify({ keys }), { mode: 0o600 });
  return {
    SAVESLOT_IDENTITY_ISSUER: "https://platform.example",
    SAVESLOT_IDENTITY_LOGIN_URL: "https://platform.example/login",
    SAVESLOT_IDENTITY_KEYS_FILE: keysFile,
  };
}

describe("saveslot server init: the identity provider's tables", () => {
  it(
    "the external login's settings given: its tables, not the local accounts'",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      const r = await server(["init"], {
        env: { ...env(keyFile), ...externalEnv([TEST_KEY.public]) },
        openControl: db.open,
      });
      expect(r).toMatchObject({ code: 0, err: "" });
      const made = await tables(db.store);
      expect(made).toEqual(
        expect.arrayContaining([
          "external_jti",
          "external_logins",
          "external_states",
          "external_users",
        ]),
      );
      expect(made).not.toContain("accounts");
      expect(made).not.toContain("web_logins");
    },
    T,
  );

  it("a key file it cannot use: 5, the reason named, nothing made", async () => {
    const keyFile = join(keyDir(), "handle-key");
    let opened = 0;
    const r = await server(["init"], {
      env: { ...env(keyFile), ...externalEnv([{ ...TEST_KEY.public, d: TEST_KEY.d }]) },
      openControl: async () => {
        opened++;
        throw new Error("the control database was opened");
      },
    });
    expect(r.code).toBe(5);
    expect(r.err).toContain("private key");
    expect(r.err).not.toContain(TEST_KEY.d);
    expect(opened).toBe(0);
    expect(() => statSync(keyFile)).toThrow();
  });

  it("some of the external login's settings: 5, the missing ones named", async () => {
    const keyFile = join(keyDir(), "handle-key");
    const r = await server(["init"], {
      env: { ...env(keyFile), SAVESLOT_IDENTITY_ISSUER: "https://platform.example" },
    });
    expect(r.code).toBe(5);
    expect(r.err).toContain("SAVESLOT_IDENTITY_LOGIN_URL is not set");
    expect(r.err).toContain("SAVESLOT_IDENTITY_KEYS_FILE is not set");
  });
});

describe("saveslot server start: refused with the lock had only shared", () => {
  it("each refusal names the causes, a server running, one still stopping and another start at the same moment, and what to do for each", () => {
    for (const text of [
      TEXTS.server.controlUpgradeNeedsAlone("control"),
      TEXTS.server.configNotRecorded,
      TEXTS.server.configDiffers([{ item: "allowed_origins" }]),
    ]) {
      expect(text).toContain("another SaveSlot server runs on this control database");
      expect(text).toContain("another saveslot server start was starting at the same moment");
      // A server still stopping holds the lock until it exits (#1039): said, with what to do.
      expect(text).toContain("one is still stopping");
      expect(text).toContain("wait for it to exit, then start");
      expect(text).toContain("With no other server running, try again");
      expect(text).toContain("with other servers running");
      expect(text).toContain("Nothing was changed");
    }
  });
});

describe("saveslot server start: refused for a setting that differs from the other processes'", () => {
  it.each(FINGERPRINT_ITEMS)("%s: the setting is named", (item) => {
    expect(TEXTS.server.configDiffers([{ item }])).toMatch(
      /recorded for this deployment: [^.]*SAVESLOT_[A-Z_]+/,
    );
  });
});

describe("saveslot server start: the stop signals", () => {
  it("the first stops it; a second while it starts ends it at once; once closing, a later one cuts the closing short", async () => {
    const from = new EventEmitter();
    const ended: string[] = [];
    const s = stopSignal({ from, end: (signal) => ended.push(signal) });
    let stopped = false;
    void s.stopped.then(() => {
      stopped = true;
    });
    from.emit("SIGTERM", "SIGTERM");
    await Promise.resolve();
    expect(stopped).toBe(true);
    expect(ended).toEqual([]);
    from.emit("SIGINT", "SIGINT");
    expect(ended).toEqual(["SIGINT"]);
    let hurried = 0;
    s.whileClosing(() => {
      hurried++;
    });
    from.emit("SIGTERM", "SIGTERM");
    expect(ended).toEqual(["SIGINT"]);
    expect(hurried).toBe(1);
    s.cancel();
    expect(from.listenerCount("SIGTERM") + from.listenerCount("SIGINT")).toBe(0);
  });
});

describe("saveslot server start", () => {
  it(
    "after init: listens, and on the stop signal closes and exits 0; a second signal cuts the drain short",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      const e = {
        ...env(keyFile),
        SAVESLOT_LISTEN: `127.0.0.1:${await freePort()}`,
        // Long enough that the test would time out had the second signal not cut it short.
        SAVESLOT_SHUTDOWN_DRAIN: "3600",
      };
      expect((await server(["init"], { env: e, openControl: db.open })).code).toBe(0);
      // Stopped once it listens: a stop before then ends its wait for the lock instead.
      let stop!: () => void;
      const stopped = new Promise<void>((r) => {
        stop = r;
      });
      let out = "";
      const run = server(["start"], {
        env: e,
        openControl: db.open,
        backend: { open: () => Promise.reject(new Error("no tenant is opened")) },
        out: (l) => {
          out += `${l}\n`;
          if (l.includes("listens on")) stop();
        },
        stopped: () => stopped,
        stoppedAgain: () => Promise.resolve(),
      });
      const r = { ...(await run), out };
      expect(r.code).toBe(0);
      // On standard error only the steps of going down, as event lines (02-architecture §9
      // «The service log»), in order; nothing else.
      const events = r.err
        .split("\n")
        .filter((l) => l !== "")
        .map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(events.map((e) => [e["event"], e["step"], e["v"]])).toEqual([
        ["shutdown_step", "drain", 1],
        ["shutdown_step", "in_flight", 1],
        ["shutdown_step", "close", 1],
      ]);
      expect(r.out).toMatch(/listens on 127\.0\.0\.1:\d+/);
      expect(r.out).toContain("has stopped");
    },
    T,
  );

  it(
    "before init: 5, telling to run server init; nothing made",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      const before = await tables(db.store);
      const r = await server(["start"], { env: env(keyFile), openControl: db.open });
      expect(r.code).toBe(5);
      expect(r.err).toContain("run saveslot server init first");
      expect(await tables(db.store)).toEqual(before);
    },
    T,
  );

  it(
    "init for the local accounts, start with the external login's settings: 5, nothing made",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      expect((await server(["init"], { env: env(keyFile), openControl: db.open })).code).toBe(0);
      const before = await tables(db.store);
      const r = await server(["start"], {
        env: { ...env(keyFile), ...externalEnv([TEST_KEY.public]) },
        openControl: db.open,
      });
      expect(r.code).toBe(5);
      expect(r.err).toContain(
        "external login tables are not there; run saveslot server init first",
      );
      expect(await tables(db.store)).toEqual(before);
    },
    T,
  );

  it("an argument: a usage error, 2", async () => {
    const keyFile = join(keyDir(), "handle-key");
    expect((await server(["start", "--now"], { env: env(keyFile) })).code).toBe(2);
  });

  it.skipIf(process.getuid?.() === 0)(
    "a key file this process may not read: 5, the reason said, no stack and no path",
    async () => {
      const db = await controlDb();
      const keyFile = join(keyDir(), "handle-key");
      expect((await server(["init"], { env: env(keyFile), openControl: db.open })).code).toBe(0);
      chmodSync(keyFile, 0o000);
      try {
        for (const sub of ["start", "init"]) {
          const r = await server([sub], { env: env(keyFile), openControl: db.open });
          expect(r.code).toBe(5);
          expect(r.err).toBe(
            "error: the file SAVESLOT_HANDLE_KEY_FILE names cannot be read: give this process's user read permission, and check the path (a loop of links, a name too long, a part that is not a directory)\n",
          );
        }
      } finally {
        chmodSync(keyFile, 0o600);
      }
    },
    T,
  );
});

// The server lock is its control database connection's (06 §4.1): PostgreSQL only, which can end a
// connection from outside.
describe.skipIf(TEST_BACKEND !== "postgres")("saveslot server start: the connection lost", () => {
  const pg = testPostgres(cellFromEnv());

  it(
    "and not got back (the lock taken alone by another meanwhile): exits 7 saying so, for the process manager to start it again",
    async () => {
      const name = pg.name();
      // Opening again is held back until the lock is taken from outside (02-architecture §7
      // «Break of the control database»): the server then finds it held alone, and gives up. Init and start open it
      // once each; any later opening is the server getting back to it.
      let opened = 0;
      let reopen = false;
      const open = async () => {
        opened++;
        if (opened > 2 && !reopen) throw new Error("not reachable now");
        return await openControlDatabase(pg.cell, name, { create: true });
      };
      const keyFile = join(keyDir(), "handle-key");
      const e = { ...env(keyFile), SAVESLOT_LISTEN: `127.0.0.1:${await freePort()}` };
      expect((await server(["init"], { env: e, openControl: open })).code).toBe(0);
      let listening!: () => void;
      const up = new Promise<void>((r) => {
        listening = r;
      });
      let out = "";
      const run = server(["start"], {
        env: e,
        openControl: open,
        backend: { open: () => Promise.reject(new Error("no tenant is opened")) },
        out: (l) => {
          out += `${l}\n`;
          if (l.includes("listens on")) listening();
        },
        // Not stopped: what ends it is the connection.
        stopped: () => new Promise<void>(() => {}),
      });
      await up;
      // The server's sessions, ended, then waited for until none is left: the ended session may
      // still hold the server lock (a session lock) when the next statement runs. Not judged by
      // what pg_terminate_backend answers: it answers false for a session already gone (the server
      // may close its other connection once one is ended), which is what is waited for anyway.
      const pids = (
        await pg.admin(
          "SELECT pid FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
          [name],
        )
      ).rows.map((x) => Number(x["pid"]));
      expect(pids.length).toBeGreaterThan(0);
      const listed = pids.join(", ");
      await pg.admin(
        `SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE pid IN (${listed})`,
      );
      const left = async () =>
        Number(
          (await pg.admin(`SELECT count(*) AS n FROM pg_stat_activity WHERE pid IN (${listed})`))
            .rows[0]?.["n"],
        );
      for (let i = 0; i < 200 && (await left()) > 0; i++)
        await new Promise((r) => setTimeout(r, 50));
      expect(await left()).toBe(0);
      // The lock is free now: another takes it alone; then the server may open the database again.
      const other = await openControlDatabase(pg.cell, name);
      try {
        const got = await other.write((tx) =>
          tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [
            SERVER_LOCK.toString(),
          ]),
        );
        expect(got.rows[0]?.got).toBe(true);
        reopen = true;
        const r = await run;
        expect(r.code).toBe(7);
        expect(r.err).toContain("the connection to the control database");
        expect(r.err).toContain("went away");
        expect(out).not.toContain("has stopped");
      } finally {
        await other.close();
      }
    },
    T,
  );

  it(
    "SIGTERM or SIGINT while it waits for the lock: it ends at once, 0, having started nothing",
    async () => {
      const name = pg.name();
      const open = () => openControlDatabase(pg.cell, name, { create: true });
      const keyFile = join(keyDir(), "handle-key");
      const e = { ...env(keyFile), SAVESLOT_LISTEN: `127.0.0.1:${await freePort()}` };
      expect((await server(["init"], { env: e, openControl: open })).code).toBe(0);
      // Held alone, as a restore holds it: the start waits.
      const holder = await openControlDatabase(pg.cell, name);
      try {
        const got = await holder.write((tx) =>
          tx.query<{ got: boolean }>("SELECT pg_try_advisory_lock($1) AS got", [
            SERVER_LOCK.toString(),
          ]),
        );
        expect(got.rows[0]?.got).toBe(true);
        let stop!: () => void;
        const stopped = new Promise<void>((r) => {
          stop = r;
        });
        const started = performance.now();
        const run = server(["start"], {
          env: e,
          openControl: open,
          backend: { open: () => Promise.reject(new Error("no tenant is opened")) },
          stopped: () => stopped,
        });
        setTimeout(stop, 300);
        const r = await run;
        // Well within the 30 seconds it would otherwise wait.
        expect(performance.now() - started).toBeLessThan(10_000);
        expect(r).toMatchObject({ code: 0, err: "" });
        expect(r.out).not.toContain("listens on");
      } finally {
        await holder.close();
      }
    },
    T,
  );
});

describe("saveslot server init: what it refuses before the database", () => {
  const never = async (): Promise<ControlDatabase> => {
    throw new Error("the control database was opened");
  };

  it("no configuration: 5, every required variable named, nothing opened", async () => {
    const r = await server(["init"], { env: {}, openControl: never });
    expect(r.code).toBe(5);
    for (const v of [
      "SAVESLOT_CONTROL_DATABASE_URL",
      "SAVESLOT_CELL_DATABASE_URL",
      "SAVESLOT_PUBLIC_URL",
      "SAVESLOT_HANDLE_KEY_FILE",
    ]) {
      expect(r.err).toContain(`${v} is not set`);
    }
    expect(r.opened).toBe(0);
  });

  it("a URL refused: its password does not show", async () => {
    const e = { ...env("/k"), SAVESLOT_CONTROL_DATABASE_URL: `mysql://saveslot:${SECRET}@db/x` };
    const r = await server(["init"], { env: e, openControl: never });
    expect(r.code).toBe(5);
    expect(r.err).toContain("SAVESLOT_CONTROL_DATABASE_URL is not valid");
    expect(r.err + r.out).not.toContain(SECRET);
  });

  it("an allowed origin that is not one: start refuses, 5, naming the entry, nothing opened", async () => {
    const e = {
      ...env("/k"),
      SAVESLOT_ALLOWED_ORIGINS: "https://console.example,https://app.example/",
    };
    const r = await server(["start"], { env: e, openControl: never });
    expect([r.code, r.opened]).toEqual([5, 0]);
    expect(r.err).toContain(
      'error: SAVESLOT_ALLOWED_ORIGINS is not valid: the entry "https://app.example/" is not an origin',
    );
  });

  it("the key file's directory missing: 5, nothing opened", async () => {
    const r = await server(["init"], {
      env: env(join(root, "nowhere", "handle-key")),
      openControl: never,
    });
    expect([r.code, r.opened]).toEqual([5, 0]);
    expect(r.err).toContain("directory of SAVESLOT_HANDLE_KEY_FILE is not there");
  });

  it(
    "a key file open to others: 5, nothing opened, the file left as it is",
    async () => {
      const keyFile = join(keyDir(), "handle-key");
      const db = await controlDb();
      expect((await server(["init"], { env: env(keyFile), openControl: db.open })).code).toBe(0);
      chmodSync(keyFile, 0o644);
      const before = readFileSync(keyFile, "utf8");
      const r = await server(["init"], { env: env(keyFile), openControl: never });
      expect([r.code, r.opened]).toEqual([5, 0]);
      expect(r.err).toContain("is open to others");
      expect(readFileSync(keyFile, "utf8")).toBe(before);
    },
    T,
  );

  it("the control database cannot be reached: 7, the driver's message not shown", async () => {
    const r = await server(["init"], {
      env: env(join(keyDir(), "handle-key")),
      openControl: async () => {
        throw new Error(`connect failed for saveslot:${SECRET}@db.internal`);
      },
    });
    expect(r.code).toBe(7);
    expect(r.err).toContain("SAVESLOT_CONTROL_DATABASE_URL) could not be reached");
    expect(r.err).not.toContain(SECRET);
  });

  it.each([[[]], [["user"]], [["restore"]], [["init", "--force"]], [["init", "extra"]]])(
    "usage error %j: 2",
    async (argv) => {
      expect((await server(argv, { env: {}, openControl: never })).code).toBe(2);
    },
  );
});
