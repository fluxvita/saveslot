// A whole slot's deletion on the hosts as they run (03-deletion «Deleting a whole slot», «Import
// into an empty tenant»): the local service and the server, over HTTP and MCP, with nothing given in
// a kernel's or a service's place: confirmed and frozen, cancelled, carried out when due by the
// host's own scan, carried out immediately, exported and imported both ways; and, on the server, a
// tenant's database put back from a backup (`saveslot server restore`). Fictional data.

import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  addLocalUser,
  CursorKeys,
  initControlPlane,
  initLocalAccounts,
  initLocalHome,
  initOAuthTables,
  type ServerControlPlane,
  sessionFile,
  type TenantId,
  writeUserSession,
} from "@fluxvita/saveslot-service";
import { useScryptForTests } from "@fluxvita/saveslot-service/testing";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMigrationForTests } from "../../service/src/testing/start-migration.fixture.ts";
import {
  databaseOf,
  dropTestStorage,
  TEST_BACKEND,
  testBackend,
} from "../../test-backend/src/index.fixture.ts";
import { maintenanceSql } from "../../test-backend/src/second-connection.fixture.ts";
import type { Outcome } from "./contract-suite.fixture.ts";
import { httpDriver, httpRequest, type Target } from "./http-driver.fixture.ts";
import { mcpClient, mcpDriver, observer, textOnly } from "./mcp-driver.fixture.ts";
import { runServer } from "./run-server.ts";
import { serverCommand } from "./server-commands.ts";
import { runService } from "./service.ts";
import { testRoot } from "./test-root.fixture.ts";

type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const DAY = 86_400_000;
const HOUR = 3_600_000;
const START = Date.parse("2026-12-01T09:00:00.000Z");
const { root } = testRoot("ssd-hosts-", T);
let n = 0;
beforeAll(() => useScryptForTests({ N: 2 ** 10, r: 8, p: 1 }));
afterAll(() => useScryptForTests(undefined));

/** A tenant on a running host: where it listens, and its user session. */
interface Place {
  readonly at: Target;
  readonly session: string;
}
interface Host {
  /** A tenant with nothing in it. */
  tenant(): Promise<Place>;
  readonly obs: ReturnType<typeof observer>;
  /** The host's clock, moved by a test. */
  readonly clock: { ms: number };
  stop(): Promise<void>;
}
/** The server, with what its operator does to it while it is stopped. */
interface ServerHost extends Host {
  /** The server's process ends; the control database stays. */
  down(): Promise<unknown>;
  /** Started again, on the port it had. */
  up(): Promise<void>;
  /** The storage of the tenant of `p`. */
  storageOf(p: Place): Promise<string>;
  /** `saveslot server restore --tenant` of the tenant of `p`. */
  restore(p: Place): Promise<{ code: number; out: string; err: string }>;
}

async function localHost(): Promise<Host> {
  const obs = observer();
  const clock = { ms: START };
  const stops: (() => Promise<unknown>)[] = [];
  return {
    obs,
    clock,
    tenant: async () => {
      const home = join(root, `h${n++}`);
      await initLocalHome({
        home,
        backend: testBackend(),
        lock: osFileLock,
        now: new Date(clock.ms).toISOString(),
      });
      const s = await runService({
        home,
        version: "t",
        signals: false,
        clock: () => new Date(clock.ms).toISOString(),
        dueDeletionsMs: 50,
        onToolResult: obs.onToolResult,
        testing: { backend: (o) => testBackend(o) },
      });
      stops.push(() => s.stop());
      expect(s.state).toBe("ready");
      return { at: home, session: readFileSync(sessionFile(home), "utf8").trim() };
    },
    stop: async () => {
      for (const s of stops) await s();
    },
  };
}

async function serverHost(): Promise<ServerHost> {
  const obs = observer();
  const clock = { ms: START };
  const now = () => new Date(clock.ms).toISOString();
  const dir = join(root, `s${n++}`);
  const store = await testBackend().open(
    { kind: "pglite", dir: join(dir, "control") },
    { create: true },
  );
  const control = (await initControlPlane(store)) as ServerControlPlane;
  await initOAuthTables(store);
  const accounts = await initLocalAccounts(store);
  const at = (cell: string, database: string) => join(dir, "tenants", cell, database);
  const backend: NonNullable<Parameters<typeof runServer>[0]["backend"]> = {
    open: (ref, opts) => {
      if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
      return testBackend().open({ kind: "pglite", dir: at(ref.cell, ref.database) }, opts);
    },
  };
  mkdirSync(join(dir, "keys"), { mode: 0o700 });
  const handleKeyFile = join(dir, "keys", "handle-key");
  await CursorKeys.createFile(handleKeyFile);
  const tenants = new Map<string, TenantId>();
  const openControl = async () => ({
    read: store.read.bind(store),
    write: store.write.bind(store),
    close: async () => {},
    onLost: () => {},
  });
  const start = (port: number) =>
    runServer({
      config: {
        control: { cell: { host: "unused", user: "unused" }, database: "unused" },
        cell: { host: "unused", user: "unused" },
        cellName: "main",
        publicUrl: "http://127.0.0.1:8080",
        handleKeyFile,
        listen: { host: "127.0.0.1", port },
        trustedProxies: [],
        allowedOrigins: [],
        shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
        tenants: { maxOpen: 50, idleSeconds: 300 },
        residueRewriteLimitMb: 64,
      },
      version: "0.0.0-test",
      openControl,
      backend,
      discardDatabase: async (d) => dropTestStorage(at(d.cell, d.database)),
      onToolResult: obs.onToolResult,
      now,
      testing: { dueScanMs: 50 },
    });
  let s = await start(0);
  const { port } = s.address;
  return {
    obs,
    clock,
    tenant: async () => {
      const { user } = await addLocalUser(accounts, {
        control,
        backend,
        name: `user${n++}`,
        password: "correct horse battery",
        cell: "main",
        cells: new Set(["main"]),
        now: now(),
      });
      const session = await store.write((tx) =>
        writeUserSession(tx, user, { expiresAt: "2099-01-01T00:00:00.000Z" }),
      );
      const id = (await control.tenantOf(user))?.id;
      if (id === undefined) throw new Error("the user has no tenant");
      tenants.set(session, id);
      return { at: s.address, session };
    },
    stop: async () => {
      await s.close();
      await store.close();
    },
    down: () => s.close(),
    up: async () => {
      s = await start(port);
    },
    storageOf: async (p) => {
      const ref = (await control.tenant(tenants.get(p.session) as TenantId))?.ref;
      if (ref?.kind !== "postgres") throw new Error("the tenant has no database");
      return at(ref.cell, ref.database);
    },
    restore: async (p) => {
      const said = { out: "", err: "" };
      const code = await serverCommand(
        ["restore", "--tenant", tenants.get(p.session) as TenantId],
        {
          out: (l) => {
            said.out += `${l}\n`;
          },
          err: (l) => {
            said.err += `${l}\n`;
          },
          env: {
            SAVESLOT_CONTROL_DATABASE_URL: "postgres://unused@db.internal/unused",
            SAVESLOT_CELL_DATABASE_URL: "postgres://unused@db.internal/postgres",
            SAVESLOT_PUBLIC_URL: "https://saveslot.example.com",
            SAVESLOT_HANDLE_KEY_FILE: handleKeyFile,
          },
          openControl,
          backend,
          now,
        },
      );
      return { code, ...said };
    },
  };
}

const result = (o: Outcome): Loose => {
  if (!("result" in o)) throw new Error(`refused: ${JSON.stringify(o.error)}`);
  return o.result;
};

/** A tenant with two slots, `diary` (to be deleted) and `home`, a row in each, and a connection. */
async function filledOn(host: Host) {
  const p = await host.tenant();
  const http = httpDriver(() => p.at);
  const mcp = mcpDriver(() => p.at, "modern", host.obs);
  const user = async (op: Parameters<typeof http>[1], params: Record<string, unknown>) =>
    result(await http(p.session, op, params));
  const slot = async (name: string) =>
    (
      await user("schema_draft", {
        document: {
          slot: name,
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: `${name}_notes`,
              kind: "base",
              description: "one row per note",
              time: { type: "none" },
              fields: [{ name: "what", type: "text", required: true, description: "what" }],
            },
          ],
        },
      })
    ).slot_id as string;
  const diary = await slot("diary");
  const home = await slot("home");
  for (const name of ["diary", "home"])
    await user("write", {
      sv: 1,
      evidence: [{ kind: "user_message", text: `${name}: saffron` }],
      ops: [{ intent: "insert", table: `${name}.${name}_notes`, set: { what: `${name} tea` } }],
    });
  const scopes = ["saveslot.read", "saveslot.write", "saveslot.delete"];
  const desk = (await user("connections.issue", { name: "desk", scopes })).token as string;
  /** The rows of `diary` as each surface gives them, or the code each is refused with. */
  const reads = async () => {
    const q = { table: "diary.diary_notes" };
    const said = (o: Outcome) => ("result" in o ? (o.result as Loose).rows.length : o.error.code);
    return [
      said(await http(p.session, "query", q)),
      said(await http(desk, "query", q)),
      said(await mcp(desk, "query", q)),
    ];
  };
  const slots = async (who = p.session) =>
    (result(await http(who, "catalog", {})).slots as Loose[]).map((s) => s.slot);
  const confirm = async (more: Record<string, unknown> = {}, slot_id = diary) => {
    const v = await user("deletion_preview", { kind: "slot", slot_id });
    return user("delete", { confirm: v.confirm, ...more });
  };
  /** `GET /v1/deletions/{id}`, the status by its ID. */
  const status = async (id: string, token = p.session) => {
    const r = await httpRequest(p.at, { method: "GET", path: `/v1/deletions/${id}`, token });
    return { http: r.status, ...(JSON.parse(r.body) as Loose) };
  };
  return { ...p, http, mcp, user, diary, home, desk, reads, slots, confirm, status };
}
const ALL = [1, 1, 1];
const GONE = ["unknown_table", "unknown_table", "unknown_table"];

// The local service keeps its store on PGlite only: a run on PostgreSQL is the server's.
describe.each(
  [
    { name: "the local service", open: localHost, on: TEST_BACKEND === "pglite" },
    { name: "the server", open: serverHost, on: true },
  ].filter((h) => h.on),
)("a whole slot's deletion on $name", ({ open }) => {
  let host: Host;
  beforeAll(async () => {
    host = await open();
  }, T);
  afterAll(async () => {
    await host?.stop();
  }, T);

  const filled = () => filledOn(host);

  it(
    "previewed over MCP, which hands no confirmation; confirmed by the user: frozen on every surface; cancelled: back as it was",
    async () => {
      const t = await filled();
      expect(await t.reads()).toEqual(ALL);
      const client = await mcpClient(t.at, t.desk, "modern");
      try {
        const text = textOnly(
          await client.callTool({ name: "deletion_preview", arguments: { slot_id: t.diary } }),
        );
        expect(text).toContain("Only the user can confirm this");
        expect(text).not.toMatch(/dc_/);
      } finally {
        await client.close();
      }
      // A connection cannot confirm it, whatever handle it has.
      const theirs = result(
        await t.http(t.desk, "deletion_preview", { kind: "slot", slot_id: t.diary }),
      );
      expect(await t.http(t.desk, "delete", { confirm: theirs.confirm })).toMatchObject({
        error: { code: "insufficient_scope", required_scope: "user_session" },
      });
      const r = await t.confirm();
      const id = r.deletion.id as string;
      expect(await t.reads()).toEqual(GONE);
      expect(await t.slots()).toEqual(["home"]);
      expect(await t.slots(t.desk)).toEqual(["home"]);
      expect(await t.status(id)).toMatchObject({ http: 200, kind: "slot", state: "pending" });
      expect(await t.status(id, t.desk)).toMatchObject({ http: 404 });
      expect((await t.user("slots.list_deletions", { kind: "slot" })).deletions).toMatchObject([
        { deletion: id, slot_id: t.diary, state: "pending" },
      ]);
      await t.user("slots.cancel_deletion", { deletion: id });
      expect(await t.reads()).toEqual(ALL);
      expect(await t.status(id)).toMatchObject({ state: "cancelled" });
      expect((await t.user("log.verify", {})).chain).toMatchObject({ intact: true });
    },
    T,
  );

  it(
    "carried out by the host's scan once its grace period ends, not before; its name free again",
    async () => {
      const t = await filled();
      const from = host.clock.ms;
      try {
        // One confirmed an hour before: carried out by a scan, it shows that a scan ran and left
        // the other, not due yet, alone.
        const first = (await t.confirm({}, t.home)).deletion.id as string;
        host.clock.ms = from + HOUR;
        const id = (await t.confirm()).deletion.id as string;
        const executed = (d: string) =>
          expect
            .poll(async () => (await t.status(d)).state, { timeout: 30_000, interval: 50 })
            .toBe("executed");
        host.clock.ms = from + 7 * DAY + 1000;
        await executed(first);
        expect(await t.status(id)).toMatchObject({ state: "pending" });
        host.clock.ms = from + 7 * DAY + HOUR + 1000;
        await executed(id);
        expect(await t.reads()).toEqual(GONE);
        expect(await t.status(id)).not.toHaveProperty("name");
        const again = await t.user("schema_draft", {
          document: {
            slot: "diary",
            base_version: null,
            timezone: "UTC",
            tables: [
              {
                name: "lines",
                kind: "base",
                description: "one row per line",
                time: { type: "none" },
                fields: [{ name: "what", type: "text", description: "what" }],
              },
            ],
          },
        });
        expect(again.slot_id).not.toBe(t.diary);
        expect((await t.user("log.verify", {})).chain).toMatchObject({ intact: true });
      } finally {
        host.clock.ms = Math.max(host.clock.ms, from);
      }
    },
    T,
  );

  it(
    "immediately: carried out in the call, nothing of it left in an export that includes pending content",
    async () => {
      const t = await filled();
      const r = await t.confirm({ immediate: true });
      expect(r).toMatchObject({ kind: "slot", execution: "executed" });
      expect(await t.reads()).toEqual(GONE);
      expect(await t.http(t.session, "slots.cancel_deletion", { deletion: r.deletion.id })).toEqual(
        { error: expect.objectContaining({ code: "item_closed" }) },
      );
      const file = await exported(t, true);
      expect(file).not.toMatch(/diary/);
      expect(file).toContain("home: saffron");
    },
    T,
  );

  const exported = async (p: Place, included: boolean): Promise<string> => {
    const r = await httpRequest(p.at, {
      method: "GET",
      path: `/v1/export${included ? "?include_pending_deletion=true" : ""}`,
      token: p.session,
    });
    expect(r.status).toBe(200);
    return r.body;
  };
  /** The file imported into a new tenant of the host: the tenant and the import's result. */
  const imported = async (file: string) => {
    const p = await host.tenant();
    const r = await httpRequest(p.at, {
      method: "POST",
      path: "/v1/import",
      token: p.session,
      headers: { "content-type": "application/x-ndjson" },
      body: file,
    });
    if (r.status !== 200) throw new Error(`import: ${r.status} ${r.body}`);
    const http = httpDriver(() => p.at);
    const user = async (op: Parameters<typeof http>[1], params: Record<string, unknown>) =>
      result(await http(p.session, op, params));
    return { ...p, http, user, result: JSON.parse(r.body) as Loose };
  };

  it(
    "exported with its content as placeholders: carried out by the import, which cannot cancel it",
    async () => {
      const t = await filled();
      const id = (await t.confirm()).deletion.id as string;
      const file = await exported(t, false);
      expect(JSON.parse(file.split("\n")[0] as string)).toMatchObject({
        saveslot_export: 2,
        pending_deletions: "placeholder",
        slot_deletions: [{ deletion: id, slot_id: t.diary, state: "pending" }],
      });
      expect(file).not.toMatch(/diary tea|diary: saffron|diary_notes/);
      const to = await imported(file);
      expect(to.result).toMatchObject({
        slots: 1,
        pending_deletions: { executed: 1, carried: 0 },
      });
      expect((await to.user("slots.list_deletions", { kind: "slot" })).deletions).toMatchObject([
        { deletion: id, state: "executed" },
      ]);
      expect(await to.http(to.session, "slots.cancel_deletion", { deletion: id })).toEqual({
        error: expect.objectContaining({ code: "item_closed" }),
      });
      expect((await to.user("log.verify", {})).chain).toMatchObject({ intact: true });
    },
    T,
  );

  it(
    "exported with its content: imported pending, its slot frozen and not in the result's slots; cancelled there, its rows are back",
    async () => {
      const t = await filled();
      const id = (await t.confirm()).deletion.id as string;
      const to = await imported(await exported(t, true));
      expect(to.result).toMatchObject({
        slots: 1,
        pending_deletions: { executed: 0, carried: 1 },
      });
      const q = { table: "diary.diary_notes" };
      expect(await to.http(to.session, "query", q)).toMatchObject({
        error: { code: "unknown_table" },
      });
      await to.user("slots.cancel_deletion", { deletion: id });
      expect((await to.user("query", q)).rows).toHaveLength(1);
      expect((await to.user("log.verify", {})).chain).toMatchObject({ intact: true });
    },
    T,
  );
});

// 03-deletion «The deletion register: restoring a backup does not bring deletions back»: the
// tenant's database copied while the server is down, put back later, and the restore command run
// before the server starts again. The server's only: the local service has no restore yet
// (07-scope-v1 §7).
describe("a whole slot's deletion on the server, its tenant's database put back from a backup", () => {
  let host: ServerHost;
  type Filled = Awaited<ReturnType<typeof filledOn>>;
  /** Not confirmed at the backup, pending at the restore. */
  let pending: Filled & { id: string };
  /** Not confirmed at the backup, carried out before the restore. */
  let executed: Filled & { id: string };
  /** Pending at the backup, cancelled before the restore. */
  let cancelled: Filled & { id: string };
  /** A schema change started and not built at the backup, built and the slot deleted after it. */
  let migrating: Filled & { id: string };
  /**
   * After the backup a source written in the slot, its deletion, then the slot's: the restored log
   * has nothing of the first two, so that deletion is not made up in it.
   */
  let both: Filled & { id: string };
  const restored: { code: number; out: string; err: string }[] = [];

  /** A stopped tenant's storage copied whole, `to` not there before. */
  const copy = async (from: string, to: string) => {
    if (TEST_BACKEND === "postgres") {
      mkdirSync(to, { recursive: true });
      await maintenanceSql(`CREATE DATABASE "${databaseOf(to)}" TEMPLATE "${databaseOf(from)}"`);
    } else cpSync(from, to, { recursive: true });
  };
  const open = (dir: string) => testBackend().open({ kind: "pglite", dir });
  const confirmed = async (t: Filled, more = {}) => (await t.confirm(more)).deletion.id as string;
  /** The tables of a stopped tenant's storage with a row that holds `word` anywhere. */
  const heldIn = async (t: Place, word: string) => {
    const store = await open(await host.storageOf(t));
    try {
      return await store.read(async (tx) => {
        const names = await tx.query<{ t: string }>(
          "SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
        );
        const held: string[] = [];
        for (const { t: name } of names.rows) {
          const found = await tx.query(`SELECT 1 FROM "${name}" x WHERE x::text LIKE $1 LIMIT 1`, [
            `%${word}%`,
          ]);
          if (found.rows.length > 0) held.push(name);
        }
        return held;
      });
    } finally {
      await store.close();
    }
  };

  beforeAll(async () => {
    host = await serverHost();
    const [a, b, c, d, e] = [
      await filledOn(host),
      await filledOn(host),
      await filledOn(host),
      await filledOn(host),
      await filledOn(host),
    ];
    const withdrawn = await confirmed(c);
    // A change that rebuilds the table and fills a derived one with what was written.
    const change = await d.user("schema_draft", {
      document: {
        slot: "diary",
        base_version: 1,
        timezone: "UTC",
        tables: [
          {
            name: "diary_notes",
            kind: "base",
            description: "one row per note",
            time: { type: "none" },
            fields: [
              { name: "what", type: "text", required: true, description: "what" },
              {
                name: "mood",
                type: "text",
                required: true,
                description: "how it felt",
                backfill: { const: "calm" },
              },
            ],
          },
          {
            name: "counts",
            kind: "derived",
            description: "notes by what they say",
            rule: {
              sql: "SELECT what, count(*) AS n FROM diary_notes GROUP BY what",
              time_dependency: "none",
            },
            fields: [
              { name: "what", description: "what it was" },
              { name: "n", description: "how many" },
            ],
          },
        ],
      },
    });
    expect(change.outcome).toBe("pending");
    await host.down();
    // As a process ended between the change's confirmation and its build leaves it.
    const store = await open(await host.storageOf(d));
    await store.write(async (tx) => {
      const user = await tx.query<{ id: string }>(
        "SELECT id FROM principals WHERE kind = 'user' AND state = 'active'",
      );
      await startMigrationForTests(tx, {
        slot: d.diary,
        from: 1,
        to: 2,
        id: `m_${"1".repeat(16)}`,
        actor: user.rows[0]?.id as string,
        now: new Date(host.clock.ms).toISOString(),
      });
    });
    await store.close();
    const backups = join(root, `backups${n++}`);
    const all = [a, b, c, d, e];
    for (const [i, t] of all.entries()) await copy(await host.storageOf(t), join(backups, `${i}`));

    await host.up();
    pending = { ...a, id: await confirmed(a) };
    executed = { ...b, id: await confirmed(b, { immediate: true }) };
    await c.user("slots.cancel_deletion", { deletion: withdrawn });
    cancelled = { ...c, id: withdrawn };
    // The opening built the change: the derived table answers.
    expect((await d.user("query", { table: "diary.counts" })).rows).toHaveLength(1);
    migrating = { ...d, id: await confirmed(d) };
    await e.user("write", {
      sv: 1,
      evidence: [{ kind: "user_message", text: "diary: turmeric" }],
      ops: [{ intent: "insert", table: "diary.diary_notes", set: { what: "diary milk" } }],
    });
    const found = await e.user("sources", { mode: "search", q: "turmeric", slot: "diary" });
    expect(found.sources).toHaveLength(1);
    const source = found.sources[0].id as string;
    const v = await e.user("deletion_preview", { kind: "privacy", sources: [source] });
    await e.user("delete", { confirm: v.confirm });
    both = { ...e, id: await confirmed(e) };

    await host.down();
    for (const [i, t] of all.entries()) {
      const dir = await host.storageOf(t);
      await dropTestStorage(dir);
      rmSync(dir, { recursive: true, force: true });
      await copy(join(backups, `${i}`), dir);
      restored.push(await host.restore(t));
    }
    // Before the server is up: what was carried out before the restore is gone from the database.
    expect(await heldIn(executed, "diary tea")).toEqual([]);
    expect(await heldIn(executed, "diary: saffron")).toEqual([]);
    expect(await heldIn(migrating, "diary tea")).not.toEqual([]);
    await host.up();
  }, 2 * T);
  afterAll(async () => {
    await host?.stop();
  }, T);

  it("the command succeeds on each", () => {
    expect(restored.map((r) => [r.code, r.err])).toEqual(restored.map(() => [0, ""]));
    expect(restored).toHaveLength(5);
  });

  it(
    "confirmed after the backup: frozen again under the same ID, its deadline kept; cancelled then, its rows are back",
    async () => {
      const t = pending;
      expect(await t.reads()).toEqual(GONE);
      expect(await t.slots()).toEqual(["home"]);
      expect((await t.user("slots.list_deletions", { kind: "slot" })).deletions).toMatchObject([
        { deletion: t.id, slot_id: t.diary, state: "pending" },
      ]);
      await t.user("slots.cancel_deletion", { deletion: t.id });
      expect(await t.reads()).toEqual(ALL);
      expect((await t.user("log.verify", {})).chain).toMatchObject({ intact: true });
    },
    T,
  );

  it(
    "carried out before the restore: carried out again by it, the other slot as it was",
    async () => {
      const t = executed;
      expect(await t.reads()).toEqual(GONE);
      expect(await t.slots()).toEqual(["home"]);
      expect(await t.status(t.id)).toMatchObject({ state: "executed" });
      expect((await t.user("query", { table: "home.home_notes" })).rows).toHaveLength(1);
      expect((await t.user("log.verify", {})).chain).toMatchObject({ intact: true });
    },
    T,
  );

  it(
    "pending in the backup and cancelled after it: cancelled again, the slot there",
    async () => {
      const t = cancelled;
      expect(await t.reads()).toEqual(ALL);
      expect(await t.status(t.id)).toMatchObject({ state: "cancelled" });
      expect((await t.user("log.verify", {})).chain).toMatchObject({ intact: true });
    },
    T,
  );

  it(
    "due after the restore: carried out, also with a deletion by source the restored log lacks, and with a schema change not built in the backup, which is not built in the frozen slot; nothing written there is left",
    async () => {
      const due = [both, migrating];
      for (const t of due) expect(await t.reads()).toEqual(GONE);
      host.clock.ms += 7 * DAY + 1000;
      for (const t of due) {
        await expect
          .poll(async () => (await t.status(t.id)).state, { timeout: 15_000, interval: 50 })
          .toBe("executed");
        expect((await t.user("log.verify", {})).chain).toMatchObject({ intact: true });
      }
      await host.down();
      try {
        const store = await open(await host.storageOf(migrating));
        try {
          const last = await store.read((tx) =>
            tx.query<{ type: string }>(
              "SELECT type FROM log_events WHERE slot = $1 ORDER BY seq DESC LIMIT 3",
              [migrating.diary],
            ),
          );
          expect(last.rows.map((r) => r.type)).toEqual([
            "deletion.executed",
            "deletion.confirmed",
            "schema.migration_failed",
          ]);
        } finally {
          await store.close();
        }
        for (const t of due) {
          expect(await heldIn(t, "diary tea")).toEqual([]);
          expect(await heldIn(t, "diary: saffron")).toEqual([]);
          expect(await heldIn(t, "home tea")).not.toEqual([]);
        }
      } finally {
        await host.up();
      }
    },
    T,
  );
});
