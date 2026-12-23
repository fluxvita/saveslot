// A whole slot's deletion on the hosts as they run (03-deletion «Deleting a whole slot», «Import
// into an empty tenant»): the local service and the server, over HTTP and MCP, with nothing given in
// a kernel's or a service's place: confirmed and frozen, cancelled, carried out when due by the
// host's own scan, carried out immediately, exported and imported both ways. Fictional data.

import { mkdirSync, readFileSync } from "node:fs";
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
  writeUserSession,
} from "@fluxvita/saveslot-service";
import { useScryptForTests } from "@fluxvita/saveslot-service/testing";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  dropTestStorage,
  TEST_BACKEND,
  testBackend,
} from "../../test-backend/src/index.fixture.ts";
import type { Outcome } from "./contract-suite.fixture.ts";
import { httpDriver, httpRequest, type Target } from "./http-driver.fixture.ts";
import { mcpClient, mcpDriver, observer, textOnly } from "./mcp-driver.fixture.ts";
import { runServer } from "./run-server.ts";
import { runService } from "./service.ts";
import { testRoot } from "./test-root.fixture.ts";

type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const DAY = 86_400_000;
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

async function serverHost(): Promise<Host> {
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
  const s = await runServer({
    config: {
      control: { cell: { host: "unused", user: "unused" }, database: "unused" },
      cell: { host: "unused", user: "unused" },
      cellName: "main",
      publicUrl: "http://127.0.0.1:8080",
      handleKeyFile,
      listen: { host: "127.0.0.1", port: 0 },
      trustedProxies: [],
      allowedOrigins: [],
      shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
      tenants: { maxOpen: 50, idleSeconds: 300 },
    },
    version: "0.0.0-test",
    openControl: async () => ({
      read: store.read.bind(store),
      write: store.write.bind(store),
      close: async () => {},
      onLost: () => {},
    }),
    backend,
    discardDatabase: async (d) => dropTestStorage(at(d.cell, d.database)),
    onToolResult: obs.onToolResult,
    now,
    testing: { dueScanMs: 50 },
  });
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
      return { at: s.address, session };
    },
    stop: async () => {
      await s.close();
      await store.close();
    },
  };
}

const result = (o: Outcome): Loose => {
  if (!("result" in o)) throw new Error(`refused: ${JSON.stringify(o.error)}`);
  return o.result;
};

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

  /** A tenant with two slots, `diary` (to be deleted) and `home`, a row in each, and a connection. */
  async function filled() {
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
    await slot("home");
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
    const confirm = async (more: Record<string, unknown> = {}) => {
      const v = await user("deletion_preview", { kind: "slot", slot_id: diary });
      return user("delete", { confirm: v.confirm, ...more });
    };
    /** `GET /v1/deletions/{id}`, the status by its ID. */
    const status = async (id: string, token = p.session) => {
      const r = await httpRequest(p.at, { method: "GET", path: `/v1/deletions/${id}`, token });
      return { http: r.status, ...(JSON.parse(r.body) as Loose) };
    };
    return { ...p, http, mcp, user, diary, desk, reads, slots, confirm, status };
  }
  const ALL = [1, 1, 1];
  const GONE = ["unknown_table", "unknown_table", "unknown_table"];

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
        const id = (await t.confirm()).deletion.id as string;
        host.clock.ms = from + 7 * DAY - 1000;
        await new Promise((r) => setTimeout(r, 300));
        expect(await t.status(id)).toMatchObject({ state: "pending" });
        host.clock.ms = from + 7 * DAY + 1000;
        await expect
          .poll(async () => (await t.status(id)).state, { timeout: 30_000, interval: 50 })
          .toBe("executed");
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
