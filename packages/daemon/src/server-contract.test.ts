// The contract tests on the server mode (02-architecture §11 «The test matrix»: HTTP and MCP run the same
// contract tests; 05-surfaces §14, §15): the suite the local service runs, driven over TCP against
// `runServer`, once for each shape of deployment — self-hosted (a local account and its tenant, no
// rate limit) and hosted (the external login: a user and tenant made on the first assertion of a
// platform account, rate limits on) — over
// HTTP and over remote MCP in both protocol eras. Each run has a tenant of its own. Then what only
// the server mode has: tenants that do not see each other, a disabled account refused, and the 401
// that points at the protected resource's metadata. On either backend (`pnpm test:postgres` runs
// this file on PostgreSQL). Fictional names.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addLocalUser,
  CursorKeys,
  disableExternalUser,
  disableLocalUser,
  ExternalIdentity,
  type ExternalLogins,
  initControlPlane,
  initExternalLogin,
  initLocalAccounts,
  initOAuthTables,
  type LocalAccounts,
  type ServerControlPlane,
  type TenantPoolOptions,
  takingTurns,
  type UserId,
  writeUserSession,
} from "@fluxvita/saveslot-service";
import type { ControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  GOOD_HEADER,
  goodClaims,
  signAssertion,
  TEST_ISSUER,
  TEST_KEY,
} from "../../service/src/external-assertion.fixture.ts";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { contractSuite, LEDGER, type Outcome } from "./contract-suite.fixture.ts";
import { httpDriver, httpRequest } from "./http-driver.fixture.ts";
import {
  type Era,
  mcpClient,
  mcpDriver,
  mcpTakes,
  observer,
  textOnly,
} from "./mcp-driver.fixture.ts";
import { type RunningServer, runServer } from "./run-server.ts";
import type { ServerConfig } from "./server-config.ts";
import { WAIT_LIMITS, WatchedWaits } from "./watched-waits.fixture.ts";

/** A store the test backend opens. */
type Store = Awaited<ReturnType<ReturnType<typeof testBackend>["open"]>>;

const T = 120_000;
const PUBLIC = "http://127.0.0.1:8080";
const CELL = "main";
const SESSION_ENDS = "2099-01-01T00:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-server-contract-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);

let n = 0;
const stores: Store[] = [];
afterAll(async () => {
  for (const s of stores) await s.close().catch(() => {});
}, T);

interface Shape {
  readonly name: string;
  /** Users are local accounts (self-hosted), or accounts of a platform's external login (hosted). */
  readonly accounts: "local" | "external";
  readonly rateLimit?: ServerConfig["rateLimit"];
  /** A tenant's uses in flight in a process, at most (SAVESLOT_TENANT_REQUESTS_MAX); default 16. */
  readonly tenantRequestsMax?: number;
}

/** The official skill the servers here hide (06-cli §4.1 SAVESLOT_HIDDEN_SKILLS). */
const HIDDEN_SKILL = "baby-care";

const SHAPES: readonly Shape[] = [
  { name: "self-hosted", accounts: "local" },
  // Generous: the suite's calls stay under it; that requests pass the limiter is what is tested.
  { name: "hosted", accounts: "external", rateLimit: { perMinute: 6000, burst: 6000 } },
];

/** A user of a shape: the name or the platform's subject that disables it, and a user session. */
interface ShapeUser {
  readonly name: string;
  readonly user: UserId;
  readonly session: string;
}

/** A server of `shape` on a loopback port, its control database and tenants of the test backend. */
function serverFixture(shape: Shape) {
  const f = {
    server: undefined as RunningServer | undefined,
    /** The server's waiting long polls, watched. */
    waits: new WatchedWaits(WAIT_LIMITS),
    obs: observer(),
    at: () => (f.server as RunningServer).address,
    cp: undefined as ServerControlPlane | undefined,
    store: undefined as Store | undefined,
    accounts: undefined as LocalAccounts | undefined,
    logins: undefined as ExternalLogins | undefined,
    /** The platform's first sign-in of an account, on the server's control database. */
    platform: undefined as ExternalIdentity | undefined,
    backend: undefined as TenantPoolOptions["backend"] | undefined,
    /** A user with a tenant of their own and a user session for it. */
    user: async (): Promise<ShapeUser> => {
      const cp = f.cp as ServerControlPlane;
      const backend = f.backend as TenantPoolOptions["backend"];
      const k = n++;
      let user: UserId;
      let name: string;
      if (shape.accounts === "local") {
        name = `user${k}`;
        ({ user } = await addLocalUser(f.accounts as LocalAccounts, {
          control: cp,
          backend,
          name,
          password: "correct horse battery",
          cell: CELL,
          cells: new Set([CELL]),
          now: new Date().toISOString(),
        }));
      } else {
        // The account's first assertion makes its user and tenant; a source of its own each, so
        // that the count of new users per source does not stop the next.
        name = `acct_${k}`;
        const assertion = signAssertion(GOOD_HEADER, {
          ...goodClaims(Date.now(), { purpose: "session", sub: name }),
          aud: PUBLIC,
        });
        const made = await (f.platform as ExternalIdentity).acceptAssertion(
          assertion,
          `198.51.100.${k % 250}`,
        );
        if (made === undefined) throw new Error("the assertion made no user");
        user = made.user;
      }
      const session = await (f.store as Store).write((tx) =>
        writeUserSession(tx, user, { expiresAt: SESSION_ENDS }),
      );
      return { name, user, session };
    },
    /** Disables the user's account, as the shape's operator does. */
    disable: async (u: ShapeUser): Promise<void> => {
      if (shape.accounts === "local") {
        await disableLocalUser(f.accounts as LocalAccounts, { name: u.name });
      } else {
        await disableExternalUser(f.logins as ExternalLogins, {
          issuer: TEST_ISSUER,
          subject: u.name,
        });
      }
    },
  };
  beforeAll(async () => {
    const dir = join(root, `control${n++}`);
    const store = await testBackend().open({ kind: "pglite", dir }, { create: true });
    stores.push(store);
    f.cp = await initControlPlane(store);
    await initOAuthTables(store);
    f.store = store;
    // The tables `server init` makes for the shape's identity provider.
    if (shape.accounts === "local") f.accounts = await initLocalAccounts(store);
    else f.logins = await initExternalLogin(store);
    const tenants = join(root, `tenants${n++}`);
    f.backend = {
      open: (ref, opts) => {
        if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
        return testBackend().open(
          { kind: "pglite", dir: join(tenants, ref.cell, ref.database) },
          opts,
        );
      },
    };
    const keys = join(root, `keys${n++}`);
    mkdirSync(keys, { mode: 0o700 });
    let config: ServerConfig = {
      control: { cell: { host: "unused", user: "unused" }, database: "unused" },
      cell: { host: "unused", user: "unused" },
      cellName: CELL,
      publicUrl: PUBLIC,
      handleKeyFile: join(keys, "handle-key"),
      listen: { host: "127.0.0.1", port: 0 },
      trustedProxies: [],
      allowedOrigins: [],
      shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
      tenants: { maxOpen: 50, idleSeconds: 300 },
      residueRewriteLimitMb: 64,
      // No check again: a waiting activity is woken by this process's commits alone, which its
      // test then holds to.
      activityWaits: WAIT_LIMITS,
      deletionGraceSeconds: 604800,
      ...(shape.rateLimit !== undefined ? { rateLimit: shape.rateLimit } : {}),
      ...(shape.tenantRequestsMax !== undefined
        ? { tenantRequestsMax: shape.tenantRequestsMax }
        : {}),
      // A deployment that hides an official skill (SAVESLOT_HIDDEN_SKILLS); the suite reads none.
      hiddenSkills: new Set([HIDDEN_SKILL]),
    };
    if (shape.accounts === "external") {
      const keysFile = join(keys, "platform-keys.json");
      writeFileSync(keysFile, JSON.stringify({ keys: [TEST_KEY.public] }), { mode: 0o600 });
      config = {
        ...config,
        identity: {
          issuer: TEST_ISSUER,
          loginUrl: "https://platform.example/login",
          keysFile,
        },
      };
    }
    await CursorKeys.createFile(config.handleKeyFile);
    const db: ControlDatabase = {
      read: store.read.bind(store),
      write: store.write.bind(store),
      close: async () => {},
      onLost: () => {},
    };
    f.server = await runServer({
      config,
      version: "0.0.0-test",
      openControl: async () => db,
      backend: f.backend,
      onToolResult: f.obs.onToolResult,
      testing: { activityWaits: f.waits },
    });
    if (shape.accounts === "external") {
      f.platform = new ExternalIdentity({
        logins: f.logins as ExternalLogins,
        config: {
          issuer: TEST_ISSUER,
          loginUrl: "https://platform.example/login",
          keys: [TEST_KEY.public],
          audience: PUBLIC,
        },
        control: f.cp,
        backend: f.backend,
        cell: CELL,
        cells: new Set([CELL]),
      });
    }
  }, T);
  afterAll(async () => {
    await f.server?.close();
  }, T);
  return f;
}

const result = (o: Outcome) => {
  if (!("result" in o)) throw new Error(`refused: ${JSON.stringify(o.error)}`);
  return o.result;
};

for (const shape of SHAPES) {
  describe(`the server mode, ${shape.name}`, () => {
    const s = serverFixture(shape);
    const http = httpDriver(s.at);

    describe("the contract over HTTP", () => {
      let session = "";
      beforeAll(async () => {
        ({ session } = await s.user());
      }, T);
      contractSuite(() => ({ driver: http, session }));
    });

    for (const era of ["legacy", "modern"] as const satisfies readonly Era[]) {
      describe(`the contract over remote MCP (${era === "legacy" ? "2025-11-25" : "2026-07-28"})`, () => {
        let session = "";
        beforeAll(async () => {
          ({ session } = await s.user());
        }, T);
        contractSuite(() => ({
          driver: mcpDriver(s.at, era, s.obs),
          session,
          surface: mcpTakes,
          admin: http,
        }));
      });
    }

    it(
      "two tenants do not see each other: a slot of one is not found by the other",
      async () => {
        const a = await s.user();
        const b = await s.user();
        const made = result(await http(b.session, "schema_draft", { document: LEDGER }));
        expect(made).toMatchObject({ outcome: "applied" });
        const theirs = result(await http(b.session, "catalog", {}));
        expect(JSON.stringify(theirs)).toContain("ledger");
        const mine = result(await http(a.session, "catalog", {}));
        expect(JSON.stringify(mine)).not.toContain("ledger");
        const slotId = made["slot_id"] as string;
        expect(slotId).toMatch(/^sl_/);
        expect(await http(a.session, "slots.remove", { slot_id: slotId })).toEqual({
          error: expect.objectContaining({ code: "not_found" }),
        });
        // Still there for its own tenant.
        expect(JSON.stringify(result(await http(b.session, "catalog", {})))).toContain(slotId);
      },
      T,
    );

    it(
      "tenants.list and tenants.rename: the caller's own tenant and the names they filled in, for a user session only",
      async () => {
        const [a, b] = [await s.user(), await s.user()];
        const tenant = (await s.cp?.tenantOf(a.user))?.id;
        const listed = async (u: ShapeUser) => result(await http(u.session, "tenants.list", {}));
        expect(await listed(a)).toEqual({ tenants: [{ tenant, own: true }] });
        const names = { name: "Home", user_name: "Robin" };
        expect(result(await http(a.session, "tenants.rename", names))).toEqual({
          tenant,
          ...names,
        });
        expect(await listed(a)).toEqual({ tenants: [{ tenant, own: true, ...names }] });
        expect(JSON.stringify(await listed(b))).not.toMatch(/Home|Robin/);
        expect(result(await http(a.session, "tenants.rename", { name: null }))).toEqual({
          tenant,
          user_name: "Robin",
        });
        expect(await http(a.session, "tenants.rename", {})).toEqual({
          error: expect.objectContaining({ code: "invalid_argument", reason: "missing" }),
        });
        const issued = result(
          await http(a.session, "connections.issue", { name: "reader", scopes: ["saveslot.read"] }),
        );
        for (const op of ["tenants.list", "tenants.rename"] as const) {
          expect(await http(issued["token"] as string, op, {})).toEqual({
            error: expect.objectContaining({ code: "insufficient_scope" }),
          });
        }
      },
      T,
    );

    it(
      "Actor.name: what a read gives has the name the user filled in, as it is now; a write's receipt has the ID",
      async () => {
        const u = await s.user();
        result(await http(u.session, "schema_draft", { document: LEDGER }));
        const issued = result(
          await http(u.session, "connections.issue", {
            name: "writer",
            scopes: ["saveslot.read", "saveslot.write"],
          }),
        );
        const token = issued["token"] as string;
        const saved = result(
          await http(u.session, "write", {
            sv: 1,
            ops: [
              { intent: "insert", table: "expenses", set: { date: "2026-12-01", note: "tea" } },
            ],
          }),
        ) as { ops: { target: { row: string }; ver: string }[] };
        const made = saved.ops[0] as (typeof saved.ops)[number];
        const row = made.target.row;
        const correct = (by: string, note: string, idempotencyKey?: string) =>
          http(
            by,
            "write",
            {
              sv: 1,
              ops: [{ intent: "correct", table: "expenses", row, ver: made.ver, set: { note } }],
            },
            idempotencyKey === undefined ? {} : { idempotencyKey },
          );
        /** The names a reader is given for the user, in the row's history. */
        const named = async (by: string) => {
          const r = result(await http(by, "history", { mode: "timeline", table: "expenses", row }));
          const actors = (r["entries"] as { actor: { id: string; name: string } }[]).map(
            (e) => e.actor,
          );
          return [...new Set(actors.filter((x) => x.id === u.user).map((x) => x.name))];
        };
        expect(await named(u.session)).toEqual([u.user]);
        result(await http(u.session, "tenants.rename", { user_name: "Robin" }));
        expect(await named(u.session)).toEqual(["Robin"]);
        // Whoever sees the record sees the name, a connection included.
        expect(await named(token)).toEqual(["Robin"]);
        result(await correct(u.session, "green tea"));
        // On a version since replaced: the receipt names whose write replaced it, by the ID, and is
        // the same when it is given again after another name.
        const stale = () => correct(token, "black tea", "names-1");
        const receipt = result(await stale());
        expect(JSON.stringify(receipt)).toContain(`"name":"${u.user}"`);
        expect(JSON.stringify(receipt)).not.toContain("Robin");
        result(await http(u.session, "tenants.rename", { user_name: "Sam" }));
        const again = result(await stale());
        expect(JSON.stringify(again)).toContain(`"name":"${u.user}"`);
        expect(JSON.stringify(again)).not.toMatch(/Robin|Sam/);
        expect(await named(token)).toEqual(["Sam"]);
        result(await http(u.session, "tenants.rename", { user_name: null }));
        expect(await named(token)).toEqual([u.user]);
      },
      T,
    );

    it(
      "the page for accepting an invitation is there; with no login it moves on to one, whatever the link",
      async () => {
        const at = `http://127.0.0.1:${s.at().port}/invite`;
        const get = await fetch(at);
        expect(get.status).toBe(200);
        expect(get.headers.get("content-type")).toContain("text/html");
        const post = await fetch(at, {
          method: "POST",
          body: new URLSearchParams({ token: "x".repeat(43) }),
        });
        expect(post.status).toBe(200);
        expect(await post.text()).toContain('http-equiv="refresh"');
      },
      T,
    );

    it(
      "a long computation gives turns that last while another request is worked on, not for a long poll that waits",
      async () => {
        const u = await s.user();
        result(await http(u.session, "schema_draft", { document: LEDGER }));
        const COMPUTED = 300;
        /** How long others had after `COMPUTED` ms of computing in one stretch. */
        const given = async () => {
          const t0 = performance.now();
          let t1 = t0;
          await takingTurns(
            (function* () {
              while (t1 - t0 < COMPUTED) t1 = performance.now();
              yield;
            })(),
          );
          return performance.now() - t1;
        };
        /** A request whose body has not all come: in progress until it is dropped. */
        const unfinished = async () => {
          const { host, port } = s.at();
          const req = request({
            host,
            port,
            method: "POST",
            path: "/v1/query",
            headers: {
              authorization: `Bearer ${u.session}`,
              "content-length": 10,
              "content-type": "application/json",
            },
          });
          req.on("error", () => {});
          await new Promise<void>((sent) => req.write("{", () => sent()));
          return req;
        };
        const end = result(await http(u.session, "activity", { after: "end" }))["next_position"];
        const waiting = http(u.session, "activity", { after: end, wait_ms: 20_000 });
        // The one computing, as the server counts it, and the long poll.
        const own = await unfinished();
        await expect.poll(() => s.waits.parked).toBe(1);
        await expect.poll(given, { timeout: 5_000 }).toBeLessThan(COMPUTED / 2);
        const other = await unfinished();
        await expect.poll(given, { timeout: 5_000 }).toBeGreaterThanOrEqual(COMPUTED - 1);
        other.destroy();
        await expect.poll(given, { timeout: 5_000 }).toBeLessThan(COMPUTED / 2);
        own.destroy();
        result(
          await http(u.session, "write", {
            sv: 1,
            ops: [{ intent: "insert", table: "expenses", set: { date: "2026-12-01", note: "x" } }],
          }),
        );
        result(await waiting);
      },
      T,
    );

    it(
      "activity's long poll (05-surfaces section 14): woken by a write to its tenant in this process, not by another tenant's",
      async () => {
        const a = await s.user();
        const b = await s.user();
        for (const u of [a, b]) {
          result(await http(u.session, "schema_draft", { document: LEDGER }));
        }
        const endOf = async (session: string) =>
          (result(await http(session, "activity", { after: "end" })) as Record<string, unknown>)[
            "next_position"
          ];
        const write = (session: string) =>
          http(session, "write", {
            sv: 1,
            ops: [
              { intent: "insert", table: "expenses", set: { date: "2026-12-01", note: "tea" } },
            ],
          });
        const pa = await endOf(a.session);
        const t0 = Date.now();
        const waiting = http(a.session, "activity", { after: pa, wait_ms: 20_000 });
        await new Promise((r) => setTimeout(r, 300));
        // Another tenant's write: not an entry for a, and wakes nothing of a's.
        result(await write(b.session));
        await new Promise((r) => setTimeout(r, 300));
        result(await write(a.session));
        const page = result(await waiting) as { entries: { event_type: string }[] };
        expect(page.entries.map((e) => e.event_type)).toEqual(["write.head"]);
        expect(Date.now() - t0).toBeLessThan(10_000);
      },
      T,
    );

    it(
      "a skill the deployment hides: not listed, and read by id or with a file as one that does not exist",
      async () => {
        const u = await s.user();
        const list = result(await http(u.session, "skills", {})) as {
          skills: { id: string }[];
        };
        const ids = list.skills.map((x) => x.id);
        expect(ids.length).toBeGreaterThan(0);
        expect(ids).not.toContain(HIDDEN_SKILL);
        const none = await http(u.session, "skills", { id: "no-such-skill" });
        expect(none).toEqual({
          error: expect.objectContaining({ code: "not_found", reason: "skill" }),
        });
        expect(await http(u.session, "skills", { id: HIDDEN_SKILL })).toEqual(none);
        expect(await http(u.session, "skills", { id: HIDDEN_SKILL, file: "SKILL.md" })).toEqual(
          none,
        );
        // Another is read as usual.
        expect(result(await http(u.session, "skills", { id: ids[0] }))).toMatchObject({
          id: ids[0],
          file: "SKILL.md",
        });
        // Over remote MCP the same: not in skill_read's list, and read as one that does not exist.
        const c = await mcpClient(s.at(), u.session, "legacy");
        const text = async (args: Record<string, unknown>) => {
          const r = await c.callTool({ name: "skill_read", arguments: args });
          return { error: r.isError === true, text: textOnly(r).replace(/[0-9a-f]{16}/g, "#") };
        };
        const listed = await text({});
        expect(listed.error).toBe(false);
        expect(listed.text).not.toMatch(new RegExp(`^${HIDDEN_SKILL}:`, "m"));
        expect(listed.text).toMatch(new RegExp(`^${ids[0]}:`, "m"));
        const missing = await text({ id: "no-such-skill" });
        expect(missing.error).toBe(true);
        expect((await text({ id: HIDDEN_SKILL })).text).toBe(
          missing.text.replace("no-such-skill", HIDDEN_SKILL),
        );
        await c.close();
      },
      T,
    );

    it("a request without a token: 401, pointing at the protected resource's metadata", async () => {
      const r = await httpRequest(s.at(), { method: "GET", path: "/v1/slots" });
      expect(r.status).toBe(401);
      expect(r.headers["www-authenticate"]).toContain(
        `resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource"`,
      );
    });

    it(
      "a disabled account: its session ended and its connections refused from the next request on",
      async () => {
        const u = await s.user();
        const issued = result(await http(u.session, "connections.issue", { name: "agent" }));
        const token = issued["token"] as string;
        result(await http(token, "catalog", {}));
        await s.disable(u);
        for (const [credential, reason] of [
          [u.session, "invalid"],
          [token, "account_disabled"],
        ] as const) {
          expect(await http(credential, "catalog", {})).toEqual({
            error: expect.objectContaining({ code: "unauthenticated", reason }),
          });
        }
      },
      T,
    );
  });
}

// A waiting long poll holds no use of its tenant (05-surfaces section 14): with one use a tenant,
// the tenant's writes still go through while it waits.
describe("the server mode, one use a tenant in flight", () => {
  const s = serverFixture({ name: "one use a tenant", accounts: "local", tenantRequestsMax: 1 });
  const http = httpDriver(s.at);

  it(
    "a write while activity waits: saved, not refused busy; the wait answered with it",
    async () => {
      const u = await s.user();
      result(await http(u.session, "schema_draft", { document: LEDGER }));
      const end = (
        result(await http(u.session, "activity", { after: "end" })) as Record<string, unknown>
      )["next_position"];
      // Written once the long poll waits, its first read over and its use of the tenant let go,
      // however long that read took (a fixed pause before was too short on a slow runner).
      const counted = s.waits.counted();
      const waiting = http(u.session, "activity", { after: end, wait_ms: 20_000 });
      await Promise.race([
        counted,
        waiting.then((o) => {
          throw new Error(`the long poll answered before it waited: ${JSON.stringify(o)}`);
        }),
      ]);
      const w = result(
        await http(u.session, "write", {
          sv: 1,
          ops: [{ intent: "insert", table: "expenses", set: { date: "2026-12-01", note: "tea" } }],
        }),
      );
      expect(w).toMatchObject({ status: "saved" });
      const page = result(await waiting) as { entries: { event_type: string }[] };
      expect(page.entries.map((e) => e.event_type)).toEqual(["write.head"]);
    },
    T,
  );
});
