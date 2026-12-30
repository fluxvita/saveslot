// The operations a web or console session asks for and a person confirms elsewhere, end to end over
// HTTP in both modes (13-web-viewer/08-reverification): recorded and refused, `/v1/confirmations`,
// the result given to the approver only. The clock is the real one, as the control database's is.
// Fictional names.

import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { GET_PATHS } from "@fluxvita/saveslot-server";
import {
  addLocalUser,
  CursorKeys,
  initControlPlane,
  initLocalAccounts,
  initLocalHome,
  initOAuthTables,
  initWebTables,
  sessionFile,
  voidLoginGrants,
  writeUserSession,
} from "@fluxvita/saveslot-service";
import { useScryptForTests } from "@fluxvita/saveslot-service/testing";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run as runCli } from "../../cli/src/run.ts";
import {
  addProfile,
  type Client,
  createClient,
  writeProfileCredentials,
} from "../../client/src/index.ts";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { httpRequest } from "./http-driver.fixture.ts";
import { runServer } from "./run-server.ts";
import { runService } from "./service.ts";
import { testRoot } from "./test-root.fixture.ts";

const T = 120_000;
const tmp = testRoot("saveslot-confirmations-", T);
const files = join(tmp.root, "viewer");
mkdirSync(files, { recursive: true });
writeFileSync(join(files, "index.html"), "<!doctype html><title>viewer</title>");

// biome-ignore lint/suspicious/noExplicitAny: answers read as JSON
type Any = any;
interface Answer {
  readonly status: number;
  readonly headers: Readonly<Record<string, unknown>>;
  readonly text: string;
  readonly json: Any;
}
interface Sent {
  readonly body?: unknown;
  readonly key?: string;
  /** Another credential than the user session's (`/v1`). */
  readonly token?: string;
}
type Call = (method: string, path: string, o?: Sent) => Promise<Answer>;
interface Deployment {
  /** A new web session; its calls, and its sign-out. */
  signIn(): Promise<{ web: Call; signOut(): Promise<void> }>;
  readonly v1: Call;
  readonly log: string[];
  /** The rows of the control database a web session's request could touch (server mode). */
  rows(): Promise<unknown>;
  /** The browser at the service's own origin (server mode). */
  readonly browser?: Browser;
  /** The deployer's front end (server mode). */
  readonly host?: Host;
  /** `/v1` as another account, sam, signed in from the command line (server mode). */
  readonly sam?: Call;
  /** Where the server is reached, and the user session: for the client itself (server mode). */
  readonly own?: { readonly server: string; readonly token: string };
}
interface Host {
  /**
   * A console session of the platform session `sid`: its calls, and its end, which leaves the
   * platform session. As an identity assertion makes one (service/src/oauth-assertion.ts).
   */
  signIn(
    sid?: string,
    /** How long ago the person signed in; not given, none is recorded. */
    ago?: number,
  ): Promise<{ call: Call; end(): Promise<void> }>;
  /** The platform's logout notice: of `sid`, or of every session of the user. */
  signOut(sid?: string): Promise<void>;
  /** Runs `f` before the next transaction that writes to a tenant's database. */
  beforeWrite(f: () => Promise<void>): void;
  /** What waits, as if this much time had passed. */
  pass(ms: number): Promise<void>;
}
interface Browser {
  /**
   * A sign-in made now, or `ago` ms ago, or at a time not recorded: its cookie. Now is dated 5 ms
   * on: one dated in the same millisecond as the operation asked for just before is not newer.
   */
  login(o?: { ago?: number; undated?: true; user?: "other" }): Promise<string>;
  get(path: string, cookie?: string): Promise<Answer>;
  post(path: string, cookie: string, fields: Record<string, string>): Promise<Answer>;
  /** The page of the link shown long enough ago to be answered. */
  read(): Promise<void>;
}

/** The names of a connection's slots. */
const namesOf = (c: Any): string[] => c.slots.map((s: Any) => s.slot).sort();

const answer = (r: { status: number; headers: Any; body: string }): Answer => ({
  status: r.status,
  headers: r.headers,
  text: r.body,
  get json() {
    return JSON.parse(r.body);
  },
});
const sent = (o: Sent, headers: Record<string, string>) => ({
  headers: {
    ...headers,
    ...(o.body !== undefined ? { "content-type": "application/json" } : {}),
    ...(o.key !== undefined ? { "idempotency-key": o.key } : {}),
  },
  ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
});

async function local(): Promise<Deployment> {
  const home = join(tmp.root, "home");
  const log: string[] = [];
  await initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  const session = readFileSync(sessionFile(home), "utf8").trim();
  const service = await runService({
    home,
    version: "t",
    signals: false,
    webFiles: files,
    log: (l) => log.push(l),
    testing: { backend: (o) => testBackend(o) },
  });
  tmp.track("the service", { close: () => service.stop() } as never);
  const v1: Call = async (method, path, o = {}) =>
    answer(
      await httpRequest(home, {
        method,
        path,
        ...sent(o, { authorization: `Bearer ${o.token ?? session}` }),
      }),
    );
  return {
    v1,
    log,
    rows: async () => undefined,
    signIn: async () => {
      const url = new URL((await v1("POST", "/v1/web/open", { body: {} })).json.url);
      const at = (method: string, path: string, o: Sent, headers: Record<string, string>) =>
        httpRequest(
          { host: "127.0.0.1", port: Number(url.port) },
          { method, path, ...sent(o, { host: url.host, origin: url.origin, ...headers }) },
        );
      const code = new URLSearchParams(url.hash.slice(1)).get("code");
      const { token } = JSON.parse(
        (await at("POST", "/web/session", { body: { code } }, {})).body,
      ) as { token: string };
      const web: Call = async (method, path, o = {}) =>
        answer(await at(method, path, o, { "x-web-session": token }));
      return { web, signOut: async () => void (await web("POST", "/web/logout")) };
    },
  };
}

const SIGNED_IN = Math.floor(Date.now() / 1000) * 1000;
const HOST_RETURN = "https://app.saveslot.example/agents";

async function server(at_ = "server"): Promise<Deployment> {
  const root = join(tmp.root, at_);
  mkdirSync(root);
  const PUBLIC = "http://127.0.0.1:8080";
  const VIEWER = "https://view.saveslot.example";
  const log: string[] = [];
  const store = tmp.track(
    "the control database",
    await testBackend().open({ kind: "pglite", dir: join(root, "control") }, { create: true }),
  );
  const control = await initControlPlane(store);
  await initOAuthTables(store);
  const accounts = await initLocalAccounts(store);
  await initWebTables(store);
  let beforeWrite: (() => Promise<void>) | undefined;
  const backend = {
    open: async (ref: { cell?: string; database?: string }, opts: unknown) => {
      const s = tmp.track(
        `the tenant database ${ref.database}`,
        await testBackend().open(
          {
            kind: "pglite",
            dir: join(root, "tenants", ref.cell as string, ref.database as string),
          },
          opts as never,
        ),
      );
      const write = s.write.bind(s);
      s.write = async (...a: Parameters<typeof write>) => {
        const f = beforeWrite;
        beforeWrite = undefined;
        await f?.();
        return write(...a) as never;
      };
      return s;
    },
  } as never;
  const { user } = await addLocalUser(accounts, {
    control,
    backend,
    name: "robin",
    password: "correct horse battery",
    cell: "main",
    cells: new Set(["main"]),
    now: new Date().toISOString(),
  });
  const session = await store.write((tx) =>
    writeUserSession(tx, user, { expiresAt: "2099-01-01T00:00:00.000Z" }),
  );
  const keys = join(root, "keys");
  mkdirSync(keys, { mode: 0o700 });
  const handleKeyFile = join(keys, "handle-key");
  await CursorKeys.createFile(handleKeyFile);
  const s = tmp.track(
    "the server",
    await runServer({
      config: {
        control: { cell: { host: "unused", user: "unused" }, database: "unused" },
        cell: { host: "unused", user: "unused" },
        cellName: "main",
        publicUrl: PUBLIC,
        handleKeyFile,
        listen: { host: "127.0.0.1", port: 0 },
        trustedProxies: ["127.0.0.1"],
        allowedOrigins: [],
        shutdown: { drainSeconds: 0, timeoutSeconds: 30 },
        tenants: { maxOpen: 50, idleSeconds: 300 },
        residueRewriteLimitMb: 64,
        web: { origin: VIEWER },
        hostReturnUrl: HOST_RETURN,
      },
      version: "0.0.0-test",
      openControl: async () => ({
        read: store.read.bind(store),
        write: store.write.bind(store),
        close: async () => {},
        onLost: () => {},
      }),
      backend,
      webFiles: files,
      log: (l) => log.push(JSON.stringify(l)),
      warn: (event, fields) => log.push(JSON.stringify({ event, ...fields })),
    }),
  );
  const at = (
    method: string,
    path: string,
    o: Sent,
    headers: Record<string, string>,
  ): Promise<{ status: number; headers: Any; body: string }> =>
    new Promise((resolve, reject) => {
      const m = sent(o, headers);
      const req = request({ ...s.address, method, path, headers: m.headers }, (res) => {
        let body = "";
        res.setEncoding("utf8").on("data", (c: string) => {
          body += c;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      });
      req.on("error", reject);
      req.end(m.body);
    });
  const host = new URL(VIEWER).host;
  const own = new URL(PUBLIC).host;
  // The reverse proxy before it: a client that names its own host reaches it under the public one.
  // Everything else goes on as it was sent.
  const front = createServer((req, res) => {
    const on = request(
      { ...s.address, method: req.method, path: req.url, headers: { ...req.headers, host: own } },
      (back) => {
        res.writeHead(back.statusCode ?? 0, back.headers);
        back.pipe(res);
      },
    );
    on.on("error", () => res.destroy());
    req.pipe(on);
  });
  await new Promise<void>((done) => front.listen(0, "127.0.0.1", done));
  tmp.track("the proxy", {
    close: () =>
      new Promise<void>((done) => {
        front.close(() => done());
        front.closeAllConnections();
      }),
  } as never);
  const { user: other } = await addLocalUser(accounts, {
    control,
    backend,
    name: "sam",
    password: "correct horse battery",
    cell: "main",
    cells: new Set(["main"]),
    now: new Date().toISOString(),
  });
  const otherSession = await store.write((tx) =>
    writeUserSession(tx, other, { expiresAt: "2099-01-01T00:00:00.000Z" }),
  );
  const browser: Browser = {
    login: async (o = {}) => {
      const cookie = randomBytes(24).toString("base64url");
      const hash = createHash("sha256").update(cookie).digest("hex");
      await store.write((tx) =>
        tx.query(
          `INSERT INTO web_logins (id, cookie_hash, user_id, expires_at, created_at)
             VALUES ($1, $2, $3, $4, $5)`,
          [
            `wl_${hash.slice(0, 16)}`,
            hash,
            o.user === "other" ? other : user,
            "2099-01-01T00:00:00.000Z",
            o.undated ? null : new Date(Date.now() - (o.ago ?? -5)).toISOString(),
          ],
        ),
      );
      return `saveslot_login=${cookie}`;
    },
    get: async (path, cookie) =>
      answer(await at("GET", path, {}, { host: own, ...(cookie !== undefined ? { cookie } : {}) })),
    post: (path, cookie, fields) =>
      new Promise((resolve, reject) => {
        const req = request(
          {
            ...s.address,
            method: "POST",
            path,
            headers: {
              host: own,
              origin: PUBLIC,
              cookie,
              "content-type": "application/x-www-form-urlencoded",
            },
          },
          (res) => {
            let body = "";
            res.setEncoding("utf8").on("data", (c: string) => {
              body += c;
            });
            res.on("end", () =>
              resolve(answer({ status: res.statusCode ?? 0, headers: res.headers, body })),
            );
          },
        );
        req.on("error", reject);
        req.end(new URLSearchParams(fields).toString());
      }),
    read: async () => {
      await store.write((tx) =>
        tx.query("UPDATE confirmations SET shown_at = $1 WHERE shown_at IS NOT NULL", [
          new Date(Date.now() - 5000).toISOString(),
        ]),
      );
    },
  };
  const tenant = (await control.tenantOf(user))?.id as string;
  const host_: Host = {
    signIn: async (sid = "ps_1", ago) => {
      const grant = `og_${randomBytes(13).toString("hex")}`;
      const token = await store.write(async (tx) => {
        await tx.query(
          `INSERT INTO oauth_grants (id, kind, principal, tenant, client_id, resource, created_at,
               login_sid, auth_time)
             VALUES ($1, 'session', $2, $3, 'saveslot-console', $4, $5, $6, $7)`,
          [
            grant,
            user,
            tenant,
            PUBLIC,
            new Date().toISOString(),
            sid,
            // Whole seconds, one instant for the test run: a later session is of the same signing in.
            ago === undefined ? null : new Date(SIGNED_IN - ago * 1000).toISOString(),
          ],
        );
        return writeUserSession(tx, user, { grant, expiresAt: "2099-01-01T00:00:00.000Z" });
      });
      return {
        call: async (method, path, o = {}) =>
          answer(await at(method, path, o, { host: own, authorization: `Bearer ${token}` })),
        // As the sweep leaves it once its fifteen minutes are over.
        end: () =>
          store.write(async (tx) => {
            await tx.query("DELETE FROM credentials WHERE grant_id = $1", [grant]);
            await tx.query("DELETE FROM oauth_grants WHERE id = $1", [grant]);
          }),
      };
    },
    signOut: async (sid) => {
      await store.write((tx) =>
        voidLoginGrants(
          tx,
          user,
          sid === undefined ? { all: true } : { sid },
          new Date().toISOString(),
        ),
      );
    },
    beforeWrite: (f) => {
      beforeWrite = f;
    },
    pass: async (ms) => {
      await store.write(async (tx) => {
        const r = await tx.query<{ id: string; created_at: string; expires_at: string }>(
          "SELECT id, created_at, expires_at FROM pending_operations",
        );
        const back = (x: string) => new Date(Date.parse(x) - ms).toISOString();
        for (const p of r.rows)
          await tx.query(
            "UPDATE pending_operations SET created_at = $2, expires_at = $3 WHERE id = $1",
            [p.id, back(p.created_at), back(p.expires_at)],
          );
      });
    },
  };
  return {
    log,
    browser,
    own: { server: `http://127.0.0.1:${(front.address() as AddressInfo).port}`, token: session },
    sam: async (method, path, o = {}) =>
      answer(await at(method, path, o, { host: own, authorization: `Bearer ${otherSession}` })),
    host: host_,
    rows: () =>
      store.read(async (tx) => {
        const of = async (table: string) =>
          (await tx.query(`SELECT to_jsonb(t)::text AS r FROM ${table} t ORDER BY 1`)).rows;
        return [
          await of("pending_operations"),
          await of("web_sessions"),
          await of("web_codes"),
          await of("web_logins"),
          await of("oauth_grants"),
          await of("credentials"),
        ];
      }),
    v1: async (method, path, o = {}) =>
      answer(
        await at(method, path, o, {
          host: new URL(PUBLIC).host,
          authorization: `Bearer ${o.token ?? session}`,
        }),
      ),
    signIn: async () => {
      const cookie = randomBytes(24).toString("base64url");
      const hash = createHash("sha256").update(cookie).digest("hex");
      await store.write((tx) =>
        tx.query(
          "INSERT INTO web_logins (id, cookie_hash, user_id, expires_at) VALUES ($1, $2, $3, $4)",
          [`wl_${hash.slice(0, 16)}`, hash, user, "2099-01-01T00:00:00.000Z"],
        ),
      );
      const verifier = randomBytes(32).toString("base64url");
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const sentOn = await at(
        "GET",
        `/oauth/web?code_challenge=${challenge}`,
        {},
        {
          host: new URL(PUBLIC).host,
          cookie: `saveslot_login=${cookie}`,
        },
      );
      const code = decodeURIComponent(new URL(sentOn.headers.location).hash.slice("#code=".length));
      const r = await at(
        "POST",
        "/web/session",
        { body: { code, code_verifier: verifier } },
        { host, origin: VIEWER },
      );
      const held = {
        host,
        origin: VIEWER,
        cookie: String(r.headers["set-cookie"][0]).split(";")[0] as string,
        "x-csrf-token": JSON.parse(r.body).session.csrf as string,
      };
      const web: Call = async (method, path, o = {}) => answer(await at(method, path, o, held));
      return { web, signOut: async () => void (await web("POST", "/web/logout")) };
    },
  };
}

/** Creates a slot; its ID. */
async function makeSlot(v1: Call, slot: string): Promise<string> {
  const r = await v1("POST", "/v1/drafts", {
    body: {
      document: {
        slot,
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "notes",
            kind: "base",
            description: "notes",
            time: { type: "none" },
            fields: [{ name: "b", type: "text", required: true, description: "the note" }],
          },
        ],
      },
    },
  });
  return r.json.slot_id;
}

beforeAll(() => useScryptForTests({ N: 2 ** 10, r: 8, p: 1 }));
afterAll(() => useScryptForTests(undefined));

describe.each([
  ["local mode", local],
  ["server mode", () => server()],
])("what a web session asks for and a person confirms, %s", (_, deploy) => {
  let d: Deployment;
  let web: Call;
  let n = 0;
  const slots: Record<string, string> = {};
  /** An answer that recorded one: its ID. */
  const asked = (r: Answer): string => {
    expect([r.status, r.json.error?.code], r.text).toEqual([403, "reverification_required"]);
    expect(r.headers["www-authenticate"]).toBeUndefined();
    // Its page too, where there is one: the server mode's.
    expect(Object.keys(r.json.error).sort()).toEqual([
      "code",
      ...(d.browser !== undefined ? ["confirm_url"] : []),
      "expires_at",
      "message",
      "pending",
    ]);
    return r.json.error.pending;
  };
  const refused = (r: Answer) => [r.status, r.json.error?.code, r.json.error?.reason];
  const approve = (id: string, o?: Sent) => d.v1("POST", `/v1/confirmations/${id}/approve`, o);
  const status = async (id: string) =>
    (await web("GET", `/web/confirmations/${id}`)).json.status as string;
  const waiting = async (): Promise<Any[]> =>
    (await d.v1("GET", "/v1/confirmations")).json.confirmations;
  const connection = async (name: string): Promise<Any> =>
    (await d.v1("GET", "/v1/connections")).json.connections.find((c: Any) => c.name === name);
  const issued = async (body: Any): Promise<Any> =>
    (await d.v1("POST", "/v1/connections", { body: { name: `agent ${++n}`, ...body } })).json;

  beforeAll(async () => {
    d = await deploy();
    ({ web } = await d.signIn());
    for (const slot of ["ledger", "health"]) slots[slot] = await makeSlot(d.v1, slot);
  }, T);

  it(
    "a connection: recorded, not issued; its token given to the approver only, once",
    async () => {
      const id = asked(
        await web("POST", "/web/connections", { body: { name: "phone", slots: ["LEDGER"] } }),
      );
      expect(await connection("phone")).toBeUndefined();
      expect(await waiting()).toEqual([
        {
          id,
          kind: "connections.issue",
          status: "waiting",
          created_at: expect.any(String),
          expires_at: expect.any(String),
          from: "viewer",
          params: {
            name: "phone",
            scopes: ["saveslot.read", "saveslot.write", "saveslot.schema"],
            slots: [{ id: slots["ledger"], name: "ledger" }],
          },
        },
      ]);
      const r = await approve(id);
      expect([r.status, r.json.name, r.json.token.length > 20], r.text).toEqual([
        200,
        "phone",
        true,
      ]);
      expect(namesOf(await connection("phone"))).toEqual(["ledger"]);
      const told = await web("GET", `/web/confirmations/${id}`);
      expect(told.json).toEqual({
        id,
        kind: "connections.issue",
        status: "executed",
        expires_at: expect.any(String),
      });
      expect(refused(await approve(id))).toEqual([409, "item_closed", "resolved"]);
      expect(await waiting()).toEqual([]);
      const lines = d.log.filter((l) => l.includes("confirmation_resolved") && l.includes(id));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/result\W+executed/);
      expect(d.log.join("\n")).not.toContain(r.json.token);
      expect(lines[0]).not.toContain("phone");
    },
    T,
  );

  it(
    "what the operation would refuse is refused at once, nothing recorded",
    async () => {
      const c = await issued({ slots: ["ledger"] });
      expect([
        refused(await web("POST", "/web/connections", { body: { name: "x", slots: ["nowhere"] } })),
        refused(await web("POST", "/web/connections", { body: { name: c.name } })),
        refused(await web("PATCH", `/web/connections/${c.id}`, { body: { slots: ["nowhere"] } })),
        refused(await web("PUT", "/web/slots/nowhere/policy", { body: { auto_apply: [] } })),
        refused(await web("POST", "/web/export", { body: { after_seq: -1 } })),
      ]).toEqual([
        [404, "not_found", "slot"],
        [400, "invalid_argument", "duplicate_name"],
        [404, "not_found", "slot"],
        [404, "not_found", "slot"],
        [400, "invalid_argument", "malformed"],
      ]);
      expect(await waiting()).toEqual([]);
    },
    T,
  );

  it(
    "a connection's range: narrower and a rename run at once; wider waits, and not once the range changed",
    async () => {
      const c = await issued({ slots: ["ledger", "health"] });
      const patch = (body: Any) => web("PATCH", `/web/connections/${c.id}`, { body });
      expect((await patch({ name: `renamed ${n}` })).json.name).toBe(`renamed ${n}`);
      expect(namesOf((await patch({ slots: ["ledger"] })).json)).toEqual(["ledger"]);
      const wider = asked(await patch({ slots: ["ledger", "health"] }));
      const all = asked(await patch({ slots: "all" }));
      expect((await waiting()).map((p) => p.params.from)).toEqual([
        [{ id: slots["ledger"], name: "ledger" }],
        [{ id: slots["ledger"], name: "ledger" }],
      ]);
      expect(namesOf((await approve(wider)).json)).toEqual(["health", "ledger"]);
      expect(refused(await approve(all))).toEqual([409, "confirmation_mismatch", "changed"]);
      expect(await status(all)).toBe("failed");
      expect(namesOf(await connection(`renamed ${n}`))).toEqual(["health", "ledger"]);
    },
    T,
  );

  it(
    "a slot's policy: changed as recorded, and not once it is another",
    async () => {
      const put = (body: Any) => web("PUT", "/web/slots/ledger/policy", { body });
      const policy = async () => {
        const p = (await d.v1("GET", "/v1/slots/ledger/policy")).json;
        return { auto_apply: p.auto_apply, undo_revoke_others: p.undo_revoke_others };
      };
      const before = await policy();
      const first = asked(await put({ undo_revoke_others: "user_confirms" }));
      const second = asked(await put({ auto_apply: [] }));
      expect(await policy()).toEqual(before);
      expect((await approve(first)).json.undo_revoke_others).toBe("user_confirms");
      expect(refused(await approve(second))).toEqual([409, "confirmation_mismatch", "changed"]);
      expect(await policy()).toEqual({ ...before, undo_revoke_others: "user_confirms" });
    },
    T,
  );

  it(
    "an export: asked for by POST only; the log goes to the approver",
    async () => {
      const got = await web("GET", "/web/export");
      expect([got.status, got.headers["allow"]]).toEqual([405, "POST"]);
      expect((await d.v1("POST", "/v1/export", { body: {} })).status).toBe(404);
      const id = asked(await web("POST", "/web/export", { body: {} }));
      const r = await approve(id);
      const direct = await d.v1("GET", "/v1/export");
      expect([r.status, r.headers["content-type"]]).toEqual([200, "application/x-ndjson"]);
      // All but the manifest, which says when it was made.
      expect(r.text.split("\n").slice(1)).toEqual(direct.text.split("\n").slice(1));
      expect(r.text.split("\n").length).toBeGreaterThan(3);
      expect(await status(id)).toBe("executed");
    },
    T,
  );

  it(
    "a GET on /web changes nothing, whichever path it is",
    async () => {
      const spec = {
        spec_version: 1,
        title: "Notes",
        queries: { total: { sql: "SELECT count(*) AS n FROM notes" } },
        blocks: [
          { id: "k", type: "stats", query: "total", items: [{ label: "Notes", column: "n" }] },
        ],
      };
      const made = await d.v1("POST", "/v1/artifacts", { body: { slot: "ledger", spec } });
      expect(made.status, made.text).toBe(200);
      const waits = asked(await web("POST", "/web/export", { body: {} }));
      // What stands in each path that has a part. A new path with one has to be given here.
      const parts: Record<string, readonly string[]> = {
        "/v1/slots/{}": ["ledger"],
        "/v1/slots/{}/schema": ["ledger"],
        "/v1/slots/{}/tables": ["ledger"],
        "/v1/slots/{}/tables/{}": ["ledger", "notes"],
        "/v1/tables/{}": ["notes"],
        "/v1/slots/{}/policy": ["ledger"],
        "/v1/channels/{}/tables": ["none"],
        "/v1/pending/{}": [`pi_${"0".repeat(16)}`],
        "/v1/deletions/{}": [`pi_${"0".repeat(16)}`],
        "/v1/drafts/{}": [`d_${"0".repeat(16)}`],
        "/v1/slots/{}/activity/tables": ["ledger"],
        "/v1/sources/{}": [`s_${"0".repeat(16)}`],
        "/v1/skills/{}": ["none"],
        "/v1/confirmations/{}": [waits],
        "/v1/artifacts/{}": [made.json.artifact.id],
        "/v1/artifacts/{}/health": [made.json.artifact.id],
        "/v1/artifacts/{}/shares": [made.json.artifact.id],
        "/v1/jobs/{}": ["none"],
      };
      const state = async () => ({
        // The whole log, without the manifest, which says when it was made.
        log: (await d.v1("GET", "/v1/export")).text.split("\n").slice(1),
        artifacts: (await d.v1("GET", "/v1/artifacts")).json,
        waiting: await waiting(),
        rows: await d.rows(),
      });
      const before = await state();
      const answered: Record<string, number> = {};
      for (const path of [...GET_PATHS, "/v1/session", "/v1/logout"]) {
        const given = [...(parts[path] ?? [])];
        const at = path.replaceAll("{}", () => given.shift() ?? "MISSING");
        expect(at, `what stands in ${path}`).not.toContain("MISSING");
        const query = path === "/v1/slots/{}/tables" ? "?tables=notes" : "";
        answered[path] = (await web("GET", at.replace("/v1/", "/web/") + query)).status;
        expect(await state(), path).toEqual(before);
      }
      // Read, not refused before it was: a path not here answers one of the refusals below.
      expect(Object.keys(answered).filter((p) => answered[p] === 200)).toEqual([
        "/v1/slots",
        "/v1/slots/{}",
        "/v1/slots/{}/schema",
        "/v1/slots/{}/tables",
        "/v1/slots/{}/tables/{}",
        "/v1/pending",
        "/v1/connections",
        "/v1/reads",
        "/v1/activity",
        "/v1/slots/{}/activity/tables",
        // The names a user fills in are the server mode's too.
        ...(d.browser !== undefined ? ["/v1/tenants"] : []),
        "/v1/sources",
        "/v1/confirmations/{}",
        "/v1/artifacts",
        "/v1/artifacts/{}",
        "/v1/artifacts/{}/health",
        // Sharing is the server mode's: 501 otherwise.
        ...(d.browser !== undefined ? ["/v1/artifacts/{}/shares", "/v1/shared"] : []),
        "/v1/session",
      ]);
      expect(answered["/v1/export"]).toBe(405);
      for (const p of Object.keys(answered))
        expect([200, 400, 403, 404, 405, ...(d.browser === undefined ? [501] : [])]).toContain(
          answered[p],
        );
      expect((await d.v1("POST", `/v1/confirmations/${waits}/reject`)).status).toBe(200);
    },
    T,
  );

  it(
    "rejected, one or all; a web session rejects and approves nothing, nor does a connection",
    async () => {
      const ids: string[] = [];
      for (const _ of [1, 2, 3]) ids.push(asked(await web("POST", "/web/export", { body: {} })));
      const [a] = ids as [string];
      const c = await issued({});
      for (const path of [`/${a}/approve`, `/${a}/reject`, "/reject"]) {
        expect(refused(await web("POST", `/web/confirmations${path}`)).slice(0, 2)).toEqual([
          403,
          "insufficient_scope",
        ]);
        expect(
          refused(await d.v1("POST", `/v1/confirmations${path}`, { token: c.token })).slice(0, 2),
        ).toEqual([403, "insufficient_scope"]);
      }
      expect((await web("GET", "/web/confirmations")).status).toBe(403);
      expect((await d.v1("POST", `/v1/confirmations/${a}/reject`)).json.status).toBe("rejected");
      expect(refused(await approve(a))).toEqual([409, "item_closed", "resolved"]);
      expect((await d.v1("POST", "/v1/confirmations/reject")).json).toEqual({ rejected: 2 });
      expect(await waiting()).toEqual([]);
      for (const id of [`cf_${"0".repeat(16)}`, "nothing"]) {
        expect(refused(await approve(id))).toEqual([404, "not_found", "item"]);
      }
    },
    T,
  );

  it(
    "the same key while it waits gives the same one; another request under it is refused; the tenth is the last",
    async () => {
      const ask = (name: string, key?: string) =>
        web("POST", "/web/connections", {
          body: { name },
          ...(key !== undefined ? { key } : {}),
        });
      const a = asked(await ask("tablet", "k1"));
      expect(asked(await ask("tablet", "k1"))).toBe(a);
      expect(refused(await ask("watch", "k1"))).toEqual([
        400,
        "invalid_argument",
        "idempotency_key_reuse",
      ]);
      // A key is of the form it has on every call (04-contract «Idempotency»).
      expect(refused(await ask("tablet", "k".repeat(257)))).toEqual([
        400,
        "invalid_argument",
        "malformed",
      ]);
      for (let i = 0; i < 9; i++) asked(await ask("tablet"));
      const over = await ask("tablet");
      expect(refused(over)).toEqual([429, "rate_limited", "quota"]);
      expect(Number(over.headers["retry-after"])).toBeGreaterThan(0);
      expect((await d.v1("POST", "/v1/confirmations/reject")).json).toEqual({ rejected: 10 });
    },
    T,
  );

  it(
    "the web session signed out: what it asked for is no longer to be approved",
    async () => {
      const other = await d.signIn();
      const id = asked(await other.web("POST", "/web/export", { body: {} }));
      await other.signOut();
      expect(await waiting()).toEqual([]);
      expect(refused(await approve(id))).toEqual([409, "item_closed", "expired"]);
      expect(await status(id)).toBe("voided");
    },
    T,
  );
});

describe("the page that confirms it, server mode", () => {
  let d: Deployment;
  let b: Browser;
  let web: Call;
  let n = 0;
  beforeAll(async () => {
    d = await server("page");
    b = d.browser as Browser;
    ({ web } = await d.signIn());
    await makeSlot(d.v1, "ledger");
  }, T);

  const path = (url: string) => new URL(url).pathname;
  /** One asked for: its ID and its page. */
  const ask = async (name = `phone ${++n}`) => {
    const r = await web("POST", "/web/connections", { body: { name } });
    expect(r.json.error?.code, r.text).toBe("reverification_required");
    return {
      id: r.json.error.pending as string,
      page: path(r.json.error.confirm_url),
      name,
    };
  };
  /** The page's form as a browser posts it, once the page has been there long enough. */
  const fields = async (page: Answer, choice: string) => {
    const field = (name: string) =>
      new RegExp(`name="${name}" value="([^"]*)"`).exec(page.text)?.[1] ?? "";
    await b.read();
    return { form_token: field("form_token"), offered: field("offered"), choice };
  };
  const press = async (page: string, cookie: string, choice: string) =>
    b.post(page, cookie, await fields(await b.get(page, cookie), choice));
  const statusOf = async (id: string) =>
    (await web("GET", `/web/confirmations/${id}`)).json.status as string;
  const named = async (name: string) =>
    (await d.v1("GET", "/v1/connections")).json.connections.filter((c: Any) => c.name === name)
      .length;
  const ISSUE = ">Issue</button>";
  const AGAIN = ">Sign in again to continue</a>";

  it("a newer sign-in: shown, carried out once, the token on that page only", async () => {
    const { id, page, name } = await ask();
    const cookie = await b.login();
    const shown = await b.get(page, cookie);
    expect(shown.status).toBe(200);
    for (const x of [
      "Issue a new connection",
      name,
      "Signed in as robin.",
      ISSUE,
      ">Refuse</button>",
    ])
      expect(shown.text).toContain(x);
    expect(shown.headers["cache-control"]).toBe("no-store");
    const form = await fields(shown, "do");
    const r = await b.post(page, cookie, form);
    expect(r.status, r.text).toBe(200);
    const token = /<code>([^<]+)<\/code>/.exec(r.text)?.[1] as string;
    expect((await d.v1("GET", "/v1/slots", { token })).status).toBe(200);
    expect(await statusOf(id)).toBe("executed");
    // Sent again, or opened again: nothing more, and no token.
    for (const again of [await b.post(page, cookie, form), await b.get(page, cookie)]) {
      expect(again.status).toBe(410);
      expect(again.text).not.toContain(token);
    }
    expect(await named(name)).toBe(1);
    expect(d.log.join("\n")).not.toContain(token);
    expect(d.log.join("\n")).not.toContain(page);
    expect(d.log.some((l) => l.includes(id) && l.includes('"by":"page"'))).toBe(true);
  });

  it.each([
    ["from before it was asked for", { ago: 60_000 }],
    ["of a time not recorded", { undated: true }],
  ] as const)("a sign-in %s: shown and may refuse, but not carry it out", async (_, o) => {
    const { id, page } = await ask();
    const cookie = await b.login(o);
    const shown = await b.get(page, cookie);
    expect(shown.text).toContain(AGAIN);
    expect(shown.text).not.toContain(ISSUE);
    // Nor by a form changed to offer it, nor by one that chooses what was not offered.
    const form = await fields(shown, "do");
    expect((await b.post(page, cookie, form)).status).toBe(400);
    expect((await b.post(page, cookie, { ...form, offered: "do decline" })).status).toBe(403);
    expect(await statusOf(id)).toBe("waiting");
    const r = await press(page, cookie, "decline");
    expect([r.status, r.text.includes("Refused. This request is closed")]).toEqual([200, true]);
    expect(await statusOf(id)).toBe("rejected");
  });

  it("signing in again: by the login page, back to the page, and then it can", async () => {
    const { id, page } = await ask();
    const old = await b.login({ ago: 60_000 });
    const link = /<a href="([^"]+)">/.exec((await b.get(page, old)).text)?.[1] as string;
    const login = await b.get(link, old);
    expect(login.status).toBe(302);
    const back = new URL(login.headers["location"] as string, "http://x").searchParams.get(
      "return_to",
    ) as string;
    expect(back).toMatch(/^\/oauth\/confirm\/[\w-]{22}\?again=[\w-]{22}$/);
    expect(back).not.toContain(page.split("/").at(-1));
    const form = await b.get(login.headers["location"] as string, old);
    expect(form.text).toContain("Something waits for you to confirm it.");
    const fresh = await b.login();
    expect((await b.get(back, fresh)).headers["location"]).toBe(page);
    expect((await press(page, fresh, "do")).status).toBe(200);
    expect(await statusOf(id)).toBe("executed");
  });

  it("signing in again that came back no newer: the command line instead, and it may still refuse", async () => {
    const { id, page } = await ask();
    const old = await b.login({ ago: 60_000 });
    const link = /<a href="([^"]+)">/.exec((await b.get(page, old)).text)?.[1] as string;
    const back = new URL(
      (await b.get(link, old)).headers["location"] as string,
      "http://x",
    ).searchParams.get("return_to") as string;
    // A mark made up says nothing.
    await b.get(back.replace(/again=.*/, `again=${"A".repeat(22)}`), old);
    expect((await b.get(page, old)).text).toContain(AGAIN);
    await b.get(back, old);
    const shown = await b.get(page, old);
    expect(shown.text).not.toContain(AGAIN);
    expect(shown.text).toContain(`saveslot approve ${id}`);
    expect((await press(page, old, "decline")).status).toBe(200);
  });

  it("one sign-in, one operation: two tabs at once carry out one, the other asks to sign in again", async () => {
    const [x, y] = [await ask(), await ask()];
    const cookie = await b.login();
    const forms = [
      await fields(await b.get(x.page, cookie), "do"),
      await fields(await b.get(y.page, cookie), "do"),
    ];
    const both = await Promise.all([
      b.post(x.page, cookie, forms[0] as never),
      b.post(y.page, cookie, forms[1] as never),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 403]);
    const lost = both[0]?.status === 403 ? x : y;
    expect(both.find((r) => r.status === 403)?.text).toContain(AGAIN);
    expect(await statusOf(lost.id)).toBe("waiting");
    expect((await press(lost.page, await b.login(), "do")).status).toBe(200);
  });

  it("another account, or no sign-in: nothing of it is shown", async () => {
    const { page, name } = await ask();
    const r = await b.get(page, await b.login({ user: "other" }));
    expect([r.status, r.text.includes(name)]).toEqual([403, false]);
    const none = await b.get(page);
    expect(none.status).toBe(302);
    expect(none.headers["location"]).not.toContain(page.split("/").at(-1));
  });

  it("pressed too soon: nothing is done, and the page is there again", async () => {
    const { id, page } = await ask();
    const cookie = await b.login();
    const form = await fields(await b.get(page, cookie), "do");
    await b.get(page, cookie);
    const r = await b.post(page, cookie, form);
    expect([r.status, r.text.includes(ISSUE)]).toEqual([400, true]);
    expect(await statusOf(id)).toBe("waiting");
  });

  it("the web session signed out: its page says it no longer waits", async () => {
    const other = await d.signIn();
    const r = await other.web("POST", "/web/connections", { body: { name: "watch" } });
    const page = path(r.json.error.confirm_url);
    await other.signOut();
    expect((await b.get(page, await b.login())).status).toBe(410);
    expect(await named("watch")).toBe(0);
  });

  it("changed since it was asked for: says so, and nothing is done", async () => {
    const made = (
      await d.v1("POST", "/v1/connections", { body: { name: "tablet", slots: ["ledger"] } })
    ).json;
    const wider = await web("PATCH", `/web/connections/${made.id}`, { body: { slots: "all" } });
    expect(wider.json.error?.code, wider.text).toBe("reverification_required");
    await d.v1("PATCH", `/v1/connections/${made.id}`, { body: { slots: "all" } });
    const r = await press(path(wider.json.error.confirm_url), await b.login(), "do");
    expect([r.status, r.text.includes("This changed after you started")]).toEqual([409, true]);
    expect(await statusOf(wider.json.error.pending)).toBe("failed");
  });

  describe("an export", () => {
    const askExport = async (body: object = {}) => {
      const r = await web("POST", "/web/export", { body });
      expect(r.json.error?.code, r.text).toBe("reverification_required");
      return { id: r.json.error.pending as string, page: path(r.json.error.confirm_url) };
    };
    const events = (text: string) => text.split("\n").slice(1);

    it("downloaded from the page, once: the file the command line gives", async () => {
      const { id, page } = await askExport();
      const cookie = await b.login();
      const shown = await b.get(page, cookie);
      for (const x of [
        "Export all of your data",
        ">Download</button>",
        "The file is not encrypted",
        `saveslot approve ${id}`,
      ])
        expect(shown.text).toContain(x);
      const form = await fields(shown, "do");
      const r = await b.post(page, cookie, form);
      expect(r.status, r.text).toBe(200);
      expect(r.headers["content-type"]).toBe("application/x-ndjson");
      expect(r.headers["content-disposition"]).toMatch(
        /^attachment; filename="saveslot-export-\d{4}-\d{2}-\d{2}\.ndjson"$/,
      );
      expect(r.headers["cache-control"]).toBe("no-store");
      expect(r.headers["x-content-type-options"]).toBe("nosniff");
      const direct = (await d.v1("GET", "/v1/export")).text;
      expect(events(r.text)).toEqual(events(direct));
      expect(events(r.text).length).toBeGreaterThan(2);
      expect(await statusOf(id)).toBe("executed");
      // The button is still there in the browser: pressed again, or the page opened again.
      for (const again of [await b.post(page, cookie, form), await b.get(page, cookie)]) {
        expect(again.status).toBe(410);
        expect(again.headers["content-disposition"]).toBeUndefined();
        expect(again.text).toContain("The download was started from here before");
      }
      // Nothing of the file in the log, or in an answer to who asked.
      const hash = JSON.parse(events(direct)[0] as string).h.hash as string;
      expect(d.log.join("\n")).not.toContain(hash);
      expect((await web("GET", `/web/confirmations/${id}`)).text).not.toContain(hash);
    });

    it("what was asked for is what is given: from a position, with what waits to be deleted", async () => {
      const { page } = await askExport({ after_seq: 2, include_pending_deletion: true });
      const cookie = await b.login();
      const shown = await b.get(page, cookie);
      expect(shown.text).toContain("Only what was written after position 2");
      expect(shown.text).toContain("Includes what waits to be deleted");
      const r = await b.post(page, cookie, await fields(shown, "do"));
      const direct = await d.v1("GET", "/v1/export?after_seq=2&include_pending_deletion=true");
      expect(events(r.text)).toEqual(events(direct.text));
    });

    it("not under a sign-in from before, nor one that carried out another", async () => {
      const [x, y] = [await askExport(), await askExport()];
      const old = await b.login({ ago: 60_000 });
      const shown = await b.get(x.page, old);
      expect(shown.text).toContain(AGAIN);
      expect(shown.text).not.toContain(">Download</button>");
      const form = { ...(await fields(shown, "do")), offered: "do decline" };
      expect((await b.post(x.page, old, form)).status).toBe(403);
      const cookie = await b.login();
      const forms = [
        await fields(await b.get(x.page, cookie), "do"),
        await fields(await b.get(y.page, cookie), "do"),
      ];
      const both = await Promise.all([
        b.post(x.page, cookie, forms[0] as never),
        b.post(y.page, cookie, forms[1] as never),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 403]);
      expect(both.filter((r) => r.headers["content-disposition"] !== undefined)).toHaveLength(1);
      const lost = both[0]?.status === 403 ? x : y;
      expect(await statusOf(lost.id)).toBe("waiting");
      expect((await press(lost.page, await b.login(), "decline")).status).toBe(200);
      expect(await statusOf(lost.id)).toBe("rejected");
    });
  });
});

describe("what the deployer's front end asks for, server mode", () => {
  let d: Deployment;
  let host: Host;
  let b: Browser;
  let n = 0;
  beforeAll(async () => {
    d = await server("host");
    host = d.host as Host;
    b = d.browser as Browser;
    await makeSlot(d.v1, "ledger");
    await makeSlot(d.v1, "diary");
  }, T);
  // Each case has the ten places to itself.
  beforeEach(async () => {
    await d.v1("POST", "/v1/confirmations/reject");
  });

  const connections = async (): Promise<Any[]> =>
    (await d.v1("GET", "/v1/connections")).json.connections;
  const policy = async (): Promise<Any> =>
    (await d.v1("GET", "/v1/slots")).json.slots.find((s: Any) => s.name === "ledger");
  const statusOf = async (id: string) =>
    (await d.v1("GET", `/v1/confirmations/${id}`)).json.status as string;
  const held = (r: Answer): string => {
    expect([r.status, r.json.error?.code], r.text).toEqual([403, "reverification_required"]);
    expect(Object.keys(r.json.error).sort()).toEqual([
      "code",
      "confirm_url",
      "expires_at",
      "message",
      "pending",
    ]);
    return r.json.error.pending;
  };
  const issue = async (call: Call, o: Sent = {}) =>
    call("POST", "/v1/connections", { body: { name: `agent ${++n}` }, ...o });

  it("each of the four is held, none is done, and each ends after ten minutes by itself", async () => {
    const { call } = await host.signIn();
    const made = (
      await d.v1("POST", "/v1/connections", { body: { name: "kept", slots: ["ledger"] } })
    ).json;
    const before = [await connections(), await policy()];
    const ids = [
      await issue(call),
      await call("PATCH", `/v1/connections/${made.id}`, { body: { slots: "all" } }),
      await call("PUT", "/v1/slots/ledger/policy", {
        body: { undo_revoke_others: "user_confirms" },
      }),
      await call("GET", "/v1/export"),
    ].map(held);
    expect([await connections(), await policy()]).toEqual(before);
    const listed = (await call("GET", "/v1/confirmations")).json.confirmations;
    expect(listed.map((c: Any) => [c.id, c.kind, c.from])).toEqual([
      [ids[0], "connections.issue", "console"],
      [ids[1], "connections.update", "console"],
      [ids[2], "policy.set", "console"],
      [ids[3], "export", "console"],
    ]);
    await host.pass(10 * 60_000 + 1000);
    expect(await Promise.all(ids.map(statusOf))).toEqual(ids.map(() => "expired"));
    expect([await connections(), await policy()]).toEqual(before);
  });

  describe("soon after the person signed in", () => {
    const within = (name: string, o: object = {}) => ({
      body: { name, slots: ["ledger"], ...o },
    });
    const viaOf = async (name: string) =>
      (await connections()).find((c) => c.name === name)?.issued_via;

    it("issues three, whichever platform session asks, marked in the list; the fourth is held", async () => {
      const [one, two] = [await host.signIn("ps_r", 60), await host.signIn("ps_r2", 60)];
      const made = [
        await one.call("POST", "/v1/connections", within("quick 1")),
        await two.call("POST", "/v1/connections", within("quick 2", { scopes: ["saveslot.read"] })),
        await one.call("POST", "/v1/connections", within("quick 3")),
      ];
      expect(made.map((r) => r.status)).toEqual([200, 200, 200]);
      const token = made[0]?.json.token;
      expect((await d.v1("GET", "/v1/slots", { token })).json.slots).toHaveLength(1);
      expect(await viaOf("quick 1")).toBe("recent_login");
      held(await two.call("POST", "/v1/connections", within("quick 4")));
      expect(await viaOf("quick 4")).toBeUndefined();
      // Signed in once more in the same platform session: three again.
      const again = await host.signIn("ps_r", 30);
      const r = await again.call("POST", "/v1/connections", within("quick 5"));
      expect(r.status).toBe(200);
      // Signing out leaves them: a connection does not end with a login.
      await host.signOut("ps_r");
      expect((await d.v1("GET", "/v1/slots", { token })).status).toBe(200);
      expect(d.log.join("\n")).not.toContain(token);
    });

    it("of five asked for at once, three are issued", async () => {
      const { call } = await host.signIn("ps_five", 90);
      const all = await Promise.all(
        [1, 2, 3, 4, 5].map((i) => call("POST", "/v1/connections", within(`at once ${i}`))),
      );
      expect(all.map((r) => r.status).sort()).toEqual([200, 200, 200, 403, 403]);
    });

    it.each([
      ["no sign-in time in the assertion", undefined, {}],
      ["signed in longer ago", 700, {}],
      // An instant of their own, none issued for it: held for what each asks, not for the limit.
      ["every slot", 120, { slots: undefined }],
      ["a scope beyond the default ones", 120, { scopes: ["saveslot.read", "saveslot.delete"] }],
      ["Artifacts", 120, { scopes: ["saveslot.read", "saveslot.artifact"] }],
    ] as const)("held: %s", async (what, ago, o) => {
      const { call } = await host.signIn(`ps_${what.length}`, ago);
      held(await call("POST", "/v1/connections", within(`held ${what}`, o)));
      expect(await viaOf(`held ${what}`)).toBeUndefined();
      expect((await connections()).some((c) => c.name === `held ${what}`)).toBe(false);
    });

    it("the other operations are held all the same, and what it would refuse is refused", async () => {
      const { call } = await host.signIn("ps_other", 150);
      held(await call("GET", "/v1/export"));
      const twice = await call("POST", "/v1/connections", within("kept"));
      expect([twice.status, twice.json.error.code]).toEqual([400, "invalid_argument"]);
      // Refused before it was marked: the three are still there.
      for (const i of [1, 2, 3])
        expect((await call("POST", "/v1/connections", within(`after a refusal ${i}`))).status).toBe(
          200,
        );
    });

    it("one issued from the command line is not marked", async () => {
      await d.v1("POST", "/v1/connections", within("by hand"));
      expect(await viaOf("by hand")).toBeUndefined();
    });
  });

  it("a rename, a narrower range and reading are done at once", async () => {
    const { call } = await host.signIn();
    const made = (await d.v1("POST", "/v1/connections", { body: { name: "wide" } })).json;
    const at = `/v1/connections/${made.id}`;
    expect((await call("PATCH", at, { body: { name: "wide 2" } })).status).toBe(200);
    expect((await call("PATCH", at, { body: { slots: ["ledger"] } })).status).toBe(200);
    expect((await call("GET", "/v1/slots")).status).toBe(200);
    held(await call("PATCH", at, { body: { slots: ["ledger", "diary"] } }));
  });

  it("a narrower range that is wider by the time it is written is held, not written", async () => {
    const { call } = await host.signIn();
    const made = (await d.v1("POST", "/v1/connections", { body: { name: "raced" } })).json;
    const at = `/v1/connections/${made.id}`;
    let raced = false;
    host.beforeWrite(async () => {
      raced = true;
      expect((await d.v1("PATCH", at, { body: { slots: ["ledger"] } })).status).toBe(200);
    });
    held(await call("PATCH", at, { body: { slots: ["ledger", "diary"] } }));
    expect(raced).toBe(true);
    expect(namesOf((await connections()).find((c) => c.id === made.id))).toEqual(["ledger"]);
  });

  it("a session signed in from the command line does them at once, and approves what it asked for", async () => {
    const { call } = await host.signIn();
    expect((await issue(d.v1)).status).toBe(200);
    const id = held(await issue(call));
    const r = await d.v1("POST", `/v1/confirmations/${id}/approve`);
    expect([r.status, typeof r.json.token]).toEqual([200, "string"]);
    expect(await statusOf(id)).toBe("executed");
    expect((await call("GET", `/v1/confirmations/${id}`)).text).not.toContain(r.json.token);
  });

  it("cannot approve: its own, by another console session, nor what the viewer asked for", async () => {
    const [one, two, away] = [
      await host.signIn(),
      await host.signIn(),
      await host.signIn("ps_another"),
    ];
    const { web } = await d.signIn();
    const own = held(await issue(one.call));
    const viewers = (await web("POST", "/web/connections", { body: { name: `agent ${++n}` } })).json
      .error.pending as string;
    const before = await connections();
    for (const id of [own, viewers])
      for (const { call } of [one, two, away]) {
        const r = await call("POST", `/v1/confirmations/${id}/approve`);
        expect([r.status, r.json.error.code, r.json.error.required_scope]).toEqual([
          403,
          "insufficient_scope",
          "cli_session",
        ]);
      }
    expect([await statusOf(own), await statusOf(viewers)]).toEqual(["waiting", "waiting"]);
    expect(await connections()).toEqual(before);
    // It may refuse them.
    expect((await one.call("POST", `/v1/confirmations/${own}/reject`)).json.status).toBe(
      "rejected",
    );
    expect((await one.call("POST", "/v1/confirmations/reject")).json).toEqual({ rejected: 1 });
  });

  it("sent again with its key, by the next console session too: the same one; the export too", async () => {
    const [one, two, away] = [await host.signIn(), await host.signIn(), await host.signIn("ps_2")];
    const o = { body: { name: "with a key" }, key: "k-1" };
    const id = held(await issue(one.call, o));
    expect(held(await issue(two.call, o))).toBe(id);
    expect(held(await issue(away.call, o))).not.toBe(id);
    const e = held(await one.call("GET", "/v1/export", { key: "k-2" }));
    expect(held(await two.call("GET", "/v1/export", { key: "k-2" }))).toBe(e);
  });

  it("outlives its console session, and ends with the platform's, once that one is long gone", async () => {
    const [one, away] = [await host.signIn("ps_a"), await host.signIn("ps_b")];
    const [p, q] = [held(await issue(one.call)), held(await issue(away.call))];
    await one.end();
    expect((await issue(one.call)).status).toBe(401);
    expect(await statusOf(p)).toBe("waiting");
    await host.signOut("ps_a");
    expect([await statusOf(p), await statusOf(q)]).toEqual(["voided", "waiting"]);
    expect((await d.v1("POST", `/v1/confirmations/${p}/approve`)).json.error).toMatchObject({
      code: "item_closed",
      reason: "expired",
    });
    await host.signOut();
    expect(await statusOf(q)).toBe("voided");
    expect((await issue(away.call)).status).toBe(401);
  });

  it("its page says where it was asked for, carries it out, and links back there", async () => {
    const { call } = await host.signIn();
    const { web } = await d.signIn();
    for (const [r, says, link] of [
      [await issue(call), "Started from your provider's web app", HOST_RETURN],
      [
        await web("POST", "/web/connections", { body: { name: `agent ${++n}` } }),
        "Started from the web viewer",
        "https://view.saveslot.example",
      ],
    ] as const) {
      const page = new URL(r.json.error.confirm_url).pathname;
      const cookie = await b.login();
      const shown = await b.get(page, cookie);
      expect(shown.text).toContain(says.replace("'", "&#39;"));
      expect(shown.text).not.toContain(link);
      const field = (name: string) =>
        new RegExp(`name="${name}" value="([^"]*)"`).exec(shown.text)?.[1] ?? "";
      const form = { form_token: field("form_token"), offered: field("offered"), choice: "do" };
      await b.read();
      const done = await b.post(page, cookie, form);
      expect([done.status, done.text.includes(`<a href="${link}">`)]).toEqual([200, true]);
      expect(await statusOf(r.json.error.pending)).toBe("executed");
    }
  });

  it("the log says which front end asked and who refused it, and nothing of the platform's session", async () => {
    const { call } = await host.signIn("ps_logged");
    const by = async (reject: (id: string) => Promise<unknown>) => {
      const id = held(await issue(call));
      await reject(id);
      const line = d.log.find((l) => l.includes("confirmation_resolved") && l.includes(id));
      const o = JSON.parse(line as string);
      return [o.from, o.by, o.result];
    };
    expect(await by((id) => d.v1("POST", `/v1/confirmations/${id}/reject`))).toEqual([
      "console",
      "command_line",
      "rejected",
    ]);
    for (const path of [(id: string) => `/${id}/reject`, () => "/reject"])
      expect(await by((id) => call("POST", `/v1/confirmations${path(id)}`))).toEqual([
        "console",
        "console",
        "rejected",
      ]);
    expect(d.log.join("\n")).not.toContain("ps_logged");
  });
});

describe("sharing an Artifact with another account, server mode", () => {
  let d: Deployment;
  let b: Browser;
  let web: Call;
  let sam: Call;
  let artifact: string;
  let shares: string;
  let n = 0;
  const SQL = "SELECT b FROM notes WHERE b LIKE 'open%'";
  const spec = (sql: string) => ({
    spec_version: 1,
    title: "Open <notes>",
    queries: { rows: { sql } },
    blocks: [{ id: "all", type: "list", query: "rows", column: "b" }],
  });
  beforeAll(async () => {
    d = await server("sharing");
    b = d.browser as Browser;
    sam = d.sam as Call;
    ({ web } = await d.signIn());
    await makeSlot(d.v1, "ledger");
    const w = await d.v1("POST", "/v1/writes", {
      body: {
        sv: 1,
        evidence: [{ kind: "user_message", text: "two notes" }],
        ops: ["open: fix the gate", "closed: paint"].map((x) => ({
          intent: "insert",
          table: "ledger.notes",
          set: { b: x },
        })),
      },
    });
    expect(w.status, w.text).toBe(200);
  }, T);
  beforeEach(async () => {
    const made = await d.v1("POST", "/v1/artifacts", {
      // A new one each time: the same request again is answered with the one made before.
      key: `artifact-${++n}`,
      body: { slot: "ledger", spec: spec(SQL) },
    });
    expect(made.status, made.text).toBe(200);
    artifact = made.json.artifact.id;
    shares = `artifacts/${artifact}/shares`;
  });

  const field = (page: Answer, name: string) =>
    new RegExp(`name="${name}" value="([^"]*)"`).exec(page.text)?.[1] ?? "";
  const code = (page: Answer) => /<bdi>([0-9A-Z]{6})<\/bdi>/.exec(page.text)?.[1];
  const refused = (r: Answer) => [r.status, r.json.error?.code, r.json.error?.reason];
  const listed = async () => (await web("GET", `/web/${shares}`)).json;
  const see = (share: string, o?: Sent) =>
    sam("POST", `/v1/shared/${share}/evaluate`, o ?? { body: {} });
  /** One asked for in the browser: its confirmation page. */
  const page = (r: Answer) => {
    expect(r.json.error?.code, r.text).toBe("reverification_required");
    return new URL(r.json.error.confirm_url).pathname;
  };
  /** The page as a sign-in just made shows it, and the answer to what is pressed there. */
  const press = async (path: string, choice = "do") => {
    const cookie = await b.login();
    const shown = await b.get(path, cookie);
    const form = {
      form_token: field(shown, "form_token"),
      offered: field(shown, "offered"),
      choice,
    };
    await b.read();
    return { shown, done: await b.post(path, cookie, form) };
  };
  /** sam opens the link and accepts: the code the page gives. */
  const accept = async (link: string) => {
    const cookie = await b.login({ user: "other" });
    const token = new URL(link).hash.slice(1);
    const asks = await b.post("/invite", cookie, { token });
    expect(asks.text).toContain("Open &lt;notes&gt;");
    const r = await b.post("/invite", cookie, {
      token,
      form_token: field(asks, "form_token"),
      decision: "accept",
    });
    expect(r.status, r.text).toBe(200);
    return code(r);
  };
  /** Made, unless its link is given, and confirmed on the command line. */
  const shared = async (made?: string): Promise<string> => {
    await accept(made ?? (await d.v1("POST", `/v1/${shares}`)).json.link);
    const [i] = (await listed()).invitations;
    const r = await d.v1("POST", `/v1/${shares}/confirm`, {
      body: { invitation: i.id, acceptance: i.acceptance },
    });
    expect(r.status, r.text).toBe(200);
    return r.json.share;
  };

  it(
    "asked for in the viewer and confirmed twice elsewhere; seen by the other account until it is withdrawn",
    async () => {
      const invite = page(await web("POST", `/web/${shares}`));
      expect((await listed()).invitations).toEqual([]);
      const made = await press(invite);
      for (const x of ["Open &lt;notes&gt;", "ledger", "rows", ">Make the invitation</button>"])
        expect(made.shown.text).toContain(x);
      const link = /<code>([^<]+#[^<]+)<\/code>/.exec(made.done.text)?.[1] as string;
      expect(made.done.text).toContain("Shown only this once");
      expect(link).toMatch(/^http:\/\/127\.0\.0\.1:8080\/invite#/);
      expect(d.log.join("\n")).not.toContain(new URL(link).hash.slice(1));
      const said = await accept(link);

      const [i] = (await listed()).invitations;
      expect(i).toMatchObject({ status: "accepted", account: "sam", code: said, artifact });
      expect((await sam("GET", "/v1/shared")).json).toEqual({ shared: [] });
      const body = { invitation: i.id, acceptance: i.acceptance };
      const confirm = page(await web("POST", `/web/${shares}/confirm`, { body }));
      const waits = (await d.v1("GET", "/v1/confirmations")).text;
      // The account and the code are not recorded.
      expect(waits).toContain(i.id);
      for (const x of ["sam", said as string]) expect(waits).not.toContain(x);
      const { shown, done } = await press(confirm);
      for (const x of ["<bdi>sam</bdi>", `<code>${said}</code>`, ">Share</button>"])
        expect(shown.text).toContain(x);
      expect([done.status, done.text.includes("sam")]).toEqual([200, true]);

      const { shared: mine } = (await sam("GET", "/v1/shared")).json;
      expect(mine).toEqual([
        {
          share: expect.stringMatching(/^sh_/),
          title: "Open <notes>",
          confirmed_at: expect.any(String),
        },
      ]);
      const [{ share }] = mine;
      const seen = await see(share);
      expect(seen.headers["cache-control"]).toBe("no-store");
      expect(seen.json.queries.rows.rows).toEqual([["open: fix the gate"]]);
      expect(seen.text).not.toContain("SELECT");
      expect(seen.text).not.toContain(artifact);
      // By its share only, and only by the account it is for.
      expect(refused(await sam("GET", `/v1/artifacts/${artifact}`))[0]).toBe(404);
      expect(refused(await d.v1("POST", `/v1/shared/${share}/evaluate`, { body: {} }))).toEqual([
        404,
        "not_found",
        "share",
      ]);
      // The owner's read record has it, as made through the share.
      const reads = (await d.v1("GET", "/v1/reads")).json.reads;
      expect(reads[0].origin).toMatchObject({ artifact, share });

      const off = await web("DELETE", `/web/${shares}/${share}`);
      expect(off.json).toEqual({ withdrawn: true, share });
      expect((await web("DELETE", `/web/${shares}/${share}`)).json).toEqual(off.json);
      expect(refused(await see(share))).toEqual([404, "not_found", "share"]);
      expect((await sam("GET", "/v1/shared")).json).toEqual({ shared: [] });
    },
    T,
  );

  it(
    "the name the owner fills in from the viewer: on the invitation, in the list and on what is shared; cleared, on none",
    async () => {
      const named = async (name: string | null) => {
        const r = await web("PATCH", "/web/tenant", { body: { user_name: name } });
        expect([r.status, r.json.user_name]).toEqual([200, name ?? undefined]);
      };
      const NONE = "They gave no name";
      const { link } = (await d.v1("POST", `/v1/${shares}`)).json;
      const cookie = await b.login({ user: "other" });
      const invitation = async () => {
        const r = await b.post("/invite", cookie, { token: new URL(link).hash.slice(1) });
        expect(r.status, r.text).toBe(200);
        return [r.text.includes("Robin of the Meadow"), r.text.includes(NONE)];
      };
      expect(await invitation()).toEqual([false, true]);
      await named("Robin of the Meadow");
      expect(await invitation()).toEqual([true, false]);
      await named(null);
      expect(await invitation()).toEqual([false, true]);

      const share = await shared(link);
      const from = async () => {
        const list = (await sam("GET", "/v1/shared")).json.shared;
        const listedOne = list.find((x: { share: string }) => x.share === share);
        const seen = await see(share);
        // Both are there, whatever the name: a missing `from` is not a missing share.
        expect([listedOne?.title, seen.json.share]).toEqual(["Open <notes>", share]);
        return [listedOne.from, seen.json.from];
      };
      expect(await from()).toEqual([undefined, undefined]);
      await named("Robin of the Meadow");
      expect(await from()).toEqual(["Robin of the Meadow", "Robin of the Meadow"]);
      await named(null);
      expect(await from()).toEqual([undefined, undefined]);
      expect((await web("DELETE", `/web/${shares}/${share}`)).status).toBe(200);
    },
    T,
  );

  it(
    "paused by a changed query: the page has the old and the new, and warns; resumed, seen again",
    async () => {
      const share = await shared();
      const { artifact: now } = (await d.v1("GET", `/v1/artifacts/${artifact}`)).json;
      const wide = "SELECT b FROM notes";
      const r = await d.v1("PATCH", `/v1/artifacts/${artifact}`, {
        body: { base_rev: now.rev_token, spec: spec(wide) },
      });
      expect(r.status, r.text).toBe(200);
      expect((await see(share)).json).toEqual({ share, available: false });
      const [paused] = (await listed()).shares;
      expect(paused).toMatchObject({ share, state: "paused", account: "sam" });
      const { shown } = await press(
        page(
          await web("POST", `/web/${shares}/confirm`, {
            body: { share, acceptance: paused.acceptance },
          }),
        ),
      );
      for (const x of [SQL.replaceAll("'", "&#39;"), `<bdi>${wide}</bdi>`, "may see more rows"])
        expect(shown.text).toContain(x);
      expect((await listed()).shares).toEqual([
        { share, state: "active", account: "sam", confirmed_at: expect.any(String) },
      ]);
      expect((await see(share)).json.queries.rows.rows).toHaveLength(2);
    },
    T,
  );

  it(
    "resuming with what the list gave before another change: refused at once, and nothing recorded",
    async () => {
      const share = await shared();
      const change = async (sql: string) => {
        const { artifact: now } = (await d.v1("GET", `/v1/artifacts/${artifact}`)).json;
        const r = await d.v1("PATCH", `/v1/artifacts/${artifact}`, {
          body: { base_rev: now.rev_token, spec: spec(sql) },
        });
        expect(r.status, r.text).toBe(200);
        const [x] = (await listed()).shares;
        expect(x).toMatchObject({ share, state: "paused" });
        return x.acceptance as string;
      };
      const resume = (acceptance: string) =>
        web("POST", `/web/${shares}/confirm`, { body: { share, acceptance } });
      const waiting = async () => (await d.v1("GET", "/v1/confirmations")).text;
      const old = await change("SELECT b FROM notes");
      const now = await change("SELECT b FROM notes WHERE b LIKE 'closed%'");
      const before = await waiting();
      expect(refused(await resume(old))).toEqual([409, "confirmation_mismatch", "changed"]);
      expect(await waiting()).toBe(before);
      // The one it has now is recorded, and seen to be.
      page(await resume(now));
      expect(await waiting()).not.toBe(before);
    },
    T,
  );

  it(
    "withdrawn between asking and the page: nobody to name, so only a refusal is offered",
    async () => {
      await accept((await d.v1("POST", `/v1/${shares}`)).json.link);
      const [i] = (await listed()).invitations;
      const path = page(
        await web("POST", `/web/${shares}/confirm`, {
          body: { invitation: i.id, acceptance: i.acceptance },
        }),
      );
      expect((await web("DELETE", `/web/${shares}/${i.id}`)).json).toEqual({
        withdrawn: true,
        invitation: i.id,
      });
      const { shown, done } = await press(path);
      expect(shown.text).not.toContain(">Share</button>");
      expect(shown.text).toContain("can no longer be read");
      expect(done.status).toBe(400);
      expect(await listed()).toMatchObject({ invitations: [], shares: [] });
    },
    T,
  );

  it(
    "one more to who has it already, and one more than may be open: refused at once, not recorded",
    async () => {
      const waiting = async () =>
        (await d.v1("GET", "/v1/confirmations")).json.confirmations.length;
      const before = await waiting();
      // Both accepted while neither is a share: who has it is not let accept another.
      for (let k = 0; k < 2; k++) await accept((await d.v1("POST", `/v1/${shares}`)).json.link);
      const [first, i] = (await listed()).invitations;
      const done = await d.v1("POST", `/v1/${shares}/confirm`, {
        body: { invitation: first.id, acceptance: first.acceptance },
      });
      expect(done.status, done.text).toBe(200);
      const again = { invitation: i.id, acceptance: i.acceptance };
      expect(refused(await web("POST", `/web/${shares}/confirm`, { body: again }))).toEqual([
        400,
        "invalid_argument",
        "already_has_access",
      ]);
      const made: string[] = [i.id];
      for (;;) {
        const r = await d.v1("POST", `/v1/${shares}`);
        if (r.status !== 200) {
          expect(refused(r)).toEqual([429, "rate_limited", "quota"]);
          break;
        }
        made.push(r.json.id);
      }
      expect(refused(await web("POST", `/web/${shares}`))).toEqual([429, "rate_limited", "quota"]);
      expect(await waiting()).toBe(before);
      for (const id of made) expect((await d.v1("DELETE", `/v1/${shares}/${id}`)).status).toBe(200);
    },
    T,
  );

  it(
    "what would be refused is refused at once and not recorded; the parameters of each held to their form",
    async () => {
      await accept((await d.v1("POST", `/v1/${shares}`)).json.link);
      const [i] = (await listed()).invitations;
      const waiting = async () =>
        (await d.v1("GET", "/v1/confirmations")).json.confirmations.length;
      const before = await waiting();
      const confirm = (body: unknown) => web("POST", `/web/${shares}/confirm`, { body });
      expect(refused(await confirm({ invitation: i.id, acceptance: "another" }))).toEqual([
        409,
        "confirmation_mismatch",
        "changed",
      ]);
      expect(refused(await confirm({ invitation: "in_none", acceptance: "x" }))).toEqual([
        404,
        "not_found",
        "invitation",
      ]);
      expect(refused(await confirm({ share: "sh_none", acceptance: "x" }))).toEqual([
        404,
        "not_found",
        "share",
      ]);
      expect(
        refused(await confirm({ share: "sh_none", invitation: i.id, acceptance: "x" }))[2],
      ).toBe("mutually_exclusive");
      expect(refused(await confirm({ invitation: i.id }))[2]).toBe("missing");
      expect(refused(await web("POST", "/web/artifacts/ar_none/shares"))[0]).toBe(404);
      expect(refused(await d.v1("POST", `/v1/${shares}`, { body: { note: "x" } }))[0]).toBe(400);
      expect(refused(await d.v1("GET", `/v1/${shares}?all=1`))[0]).toBe(400);
      expect(await waiting()).toBe(before);
      const c = (await d.v1("POST", "/v1/connections", { body: { name: "an agent" } })).json;
      for (const [method, path] of [
        ["GET", `/v1/${shares}`],
        ["POST", `/v1/${shares}`],
        ["DELETE", `/v1/${shares}/${i.id}`],
        ["GET", "/v1/shared"],
      ] as const)
        expect((await d.v1(method, path, { token: c.token })).json.error).toMatchObject({
          code: "insufficient_scope",
          required_scope: "user_session",
        });
    },
    T,
  );

  it(
    "from the command line: share, share-confirm and unshare, the other account seeing it in between",
    async () => {
      const { server: at, token } = d.own as { server: string; token: string };
      const home = join(tmp.root, "cli-home");
      mkdirSync(home, { mode: 0o700 });
      await addProfile(home, "lab", at);
      await writeProfileCredentials(home, "lab", {
        server: at,
        access_token: token,
        access_expires_at: "2099-01-01T00:00:00.000Z",
        refresh_token: `slr_${"r".repeat(43)}`,
      });
      /** `saveslot artifact …`, answered `y` where it asks. */
      const cli = async (...argv: string[]) => {
        let [out, err] = ["", ""];
        const asked: string[] = [];
        const code = await runCli(
          ["--home", home, "--profile", "lab", "artifact", ...argv],
          { NO_COLOR: "1" },
          {
            out: (x) => {
              out += x;
            },
            err: (x) => {
              err += x;
            },
            stdoutIsTTY: false,
            stderrIsTTY: true,
            stdinIsTTY: true,
            ask: async (prompt) => {
              asked.push(prompt);
              return "y";
            },
          },
        );
        expect(code, err).toBe(0);
        return { out, asked };
      };
      const invited = await cli("share", artifact);
      expect(invited.asked).toHaveLength(1);
      const link = /http\S+\/invite#[\w-]+/.exec(invited.out)?.[0] as string;
      const said = await accept(link);
      const [i] = (await listed()).invitations;
      const listing = await cli("shares", artifact);
      for (const x of [i.id, "sam", said]) expect(listing.out).toContain(x);

      const confirmed = await cli("share-confirm", "--id", artifact, i.id);
      expect(confirmed.asked[0]).toContain("sam");
      const [{ share }] = (await sam("GET", "/v1/shared")).json.shared;
      expect(confirmed.out).toContain(share);
      expect((await see(share)).json.queries.rows.rows).toEqual([["open: fix the gate"]]);

      await cli("unshare", "--id", artifact, share);
      expect(refused(await see(share))).toEqual([404, "not_found", "share"]);
      // One not accepted yet, by its invitation.
      const again = /in_[0-9A-Z]{16}/.exec((await cli("share", artifact)).out)?.[0] as string;
      await cli("unshare", "--id", artifact, again);
      expect(await listed()).toMatchObject({ invitations: [], shares: [] });
    },
    T,
  );

  it(
    "every request of the client that is not a plain read is one the service takes: sent by the client itself, whose bodies a test that writes its own does not see",
    async () => {
      const called = new Set<string>();
      /** The client, noting the operations called: `artifacts.invite`. */
      const noting = <X extends object>(on: X, at = ""): X =>
        new Proxy(on, {
          get: (o, name) => {
            const f = Reflect.get(o, name);
            const path = `${at}${String(name)}`;
            if (typeof f === "object" && f !== null) return noting(f, `${path}.`);
            return (...a: unknown[]) => {
              called.add(path);
              return (f as (...x: unknown[]) => unknown)(...a);
            };
          },
        });
      const plain = createClient(d.own as { server: string; token: string });
      const c: Client = noting(plain);
      /** What it is refused for: never its form. */
      const refusal = (p: Promise<unknown>) =>
        p.then(
          () => "answered",
          (e: Any) => [e.code, e.body?.reason],
        );
      const evidence = [{ kind: "user_message" as const, text: "a third note" }];

      // Records and their reads.
      const table = "ledger.notes";
      const wrote = await c.write({
        sv: 1,
        evidence,
        ops: [{ intent: "insert", table, set: { b: "open: oil the hinge" } }],
        idempotency_key: "all-write",
        task: "all",
      } as never);
      const row = (wrote as Any).ops[0].target.row as string;
      expect((await c.query({ table, row, task: "all" } as never)).rows).toHaveLength(1);
      await c.sql({ sql: "SELECT b FROM notes", task: "all" });
      expect(await refusal(c.lookup({ about: "gate" }))).toEqual([
        "not_in_this_version",
        "operation",
      ]);
      const past: Any = await c.history({
        mode: "timeline",
        table,
        row,
        expand_sources: true,
      } as never);
      const source = /s_[0-9A-Z]{16}/.exec(JSON.stringify(past.entries))?.[0] as string;

      // A deletion previewed, confirmed and cancelled; a draft; a whole slot's deletion.
      const preview = await c.deletionPreview({ kind: "privacy", sources: [source] } as never);
      const { deletion } = await c.delete({ confirm: preview.confirm } as never);
      const item: Any = await c.pending({ id: deletion.id } as never);
      await c.resolve({ id: deletion.id, item_ver: item.item_ver, decision: "cancel" } as never);
      const slot = async (name: string): Promise<string> =>
        (
          (await c.schemaDraft({
            document: {
              slot: name,
              base_version: null,
              timezone: "UTC",
              tables: [
                {
                  name: "tools",
                  kind: "base",
                  description: "tools",
                  time: { type: "none" },
                  fields: [{ name: "name", type: "text", required: true, description: "its name" }],
                },
              ],
            },
          } as never)) as Any
        ).slot_id;
      await c.slots.remove({ slot_id: (await slot("attic")) as never });
      const shed = await slot("shed");
      await c.write({
        sv: 1,
        evidence,
        ops: [{ intent: "insert", table: "shed.tools", set: { name: "rake" } }],
      } as never);
      const whole = await c.deletionPreview({ kind: "slot", slot_id: shed } as never);
      const going = await c.delete({ confirm: whole.confirm } as never);
      await c.slots.cancelDeletion({ deletion: going.deletion.id });
      const policy: Any = await plain.slots.policy({ slot: "ledger" });
      await c.slots.setPolicy({ slot: "ledger", undo_revoke_others: policy.undo_revoke_others });

      // Connections.
      const issued = await c.connections.issue({
        name: "Shed",
      } as never);
      await c.connections.update({ id: issued.id, name: "Barn" } as never);
      await c.connections.revoke({ id: issued.id });

      // Artifacts, and sharing one.
      const made: Any = await c.artifacts.create({
        slot: "ledger",
        spec: spec(SQL),
        idempotency_key: "all-made",
      } as never);
      const { id } = made.artifact;
      const rev = async () =>
        ((await plain.artifacts.get({ artifact: id })) as Any).artifact.rev_token;
      await c.artifacts.evaluate({ artifact: id, params: {} } as never);
      await c.artifacts.update({
        artifact: id,
        base_rev: await rev(),
        patch: [{ op: "replace", path: "/title", value: "Open notes" }],
      } as never);
      await c.artifacts.restore({ artifact: id, base_rev: await rev(), to_rev: 1 } as never);
      const invited = await c.artifacts.invite({ id });
      expect(invited.link).toContain("/invite#");
      const [accepted] = await (async () => {
        await accept(invited.link);
        return (await plain.artifacts.shares({ id })).invitations;
      })();
      const share = await c.artifacts.confirmShare({
        id,
        invitation: accepted?.id,
        acceptance: accepted?.acceptance,
      } as never);
      expect(await refusal(c.shared.evaluate({ share: share.share, params: {} } as never))).toEqual(
        ["not_found", "share"],
      );
      expect(await c.artifacts.unshare({ id, share: share.share })).toMatchObject({
        withdrawn: true,
      });
      await c.artifacts.delete({ artifact: id, base_rev: await rev() } as never);

      // What waits to be confirmed, the rest.
      const none = `po_${"0".repeat(16)}`;
      const NONE = ["not_found", "item"];
      expect(await refusal(c.confirmations.approve(none))).toEqual(NONE);
      expect(await refusal(c.confirmations.approveExport(none))).toEqual(NONE);
      expect(await refusal(c.confirmations.reject(none))).toEqual(NONE);
      await c.confirmations.rejectAll();
      await c.repairValues();
      await c.web.open();
      expect(await refusal(c.import((async function* () {})() as never))).toEqual([
        "invalid_argument",
        "tenant_not_empty",
      ]);

      const operations = (on: object, at = ""): string[] =>
        Object.entries(on).flatMap(([k, v]) =>
          typeof v === "function" ? [at + k] : operations(v as object, `${at}${k}.`),
        );
      expect(
        operations(plain)
          .filter((x) => !called.has(x))
          .sort(),
        "an operation of the client neither called here nor known to be a GET",
      ).toEqual([
        "activity",
        "activityTables",
        "artifacts.catalog",
        "artifacts.get",
        "artifacts.health",
        "artifacts.list",
        "artifacts.shares",
        "catalog",
        "channelTables",
        "channels",
        "confirmations.list",
        "confirmations.status",
        "connections.list",
        "deletion",
        "deletions.overdue",
        "export",
        "logEnd",
        "logVerify",
        "readsList",
        "shared.list",
        "skills",
        "slots.listDeletions",
        "slots.policy",
        "sources",
      ]);
    },
    T,
  );

  it(
    "public by the owner's web session at once, stopped by either; every other session is told where to go",
    async () => {
      const at = `artifacts/${artifact}`;
      const { access, acceptance, link } = await listed();
      expect([access, link]).toEqual(["added", undefined]);
      const body = { acceptance };
      const c = (await d.v1("POST", "/v1/connections", { body: { name: "another agent" } })).json;
      expect(c.token).toEqual(expect.any(String));
      for (const [path, sent] of [
        ["public", { body }],
        ["link", {}],
        ["link/reset", {}],
      ] as const) {
        const r = await d.v1("POST", `/v1/${at}/${path}`, sent);
        expect(r.status, r.text).toBe(403);
        expect(r.json.error).toMatchObject({
          code: "insufficient_scope",
          required_scope: "web_session",
          url: expect.stringMatching(new RegExp(`^https?://[^/]+/artifacts/${artifact}#share$`)),
        });
        const agent = await d.v1("POST", `/v1/${at}/${path}`, { ...sent, token: c.token });
        expect(agent.json.error.required_scope).toBe("user_session");
        expect(agent.json.error).not.toHaveProperty("url");
      }
      expect(await listed()).toMatchObject({ access: "added", acceptance });
      expect(await listed()).not.toHaveProperty("link");

      const published = await web("POST", `/web/${at}/public`, { body });
      expect(published.status, published.text).toBe(200);
      expect(published.json).toMatchObject({ state: "active" });
      const made = (await web("POST", `/web/${at}/link`)).json.link;
      expect(made).toMatch(/^https?:\/\/[^/]+\/s\/#t=[A-Za-z0-9_-]{43}$/);
      expect((await d.v1("GET", `/v1/${shares}`)).json).toMatchObject({
        access: "anyone",
        link: made,
        public: published.json,
      });
      // The list and the page say so to the owner, and to no connection.
      const reader = (
        await d.v1("POST", "/v1/connections", {
          body: { name: "a reader", scopes: ["saveslot.read"] },
        })
      ).json.token;
      expect(reader).toEqual(expect.any(String));
      const said = async (o?: Sent) => {
        const all = (await d.v1("GET", "/v1/artifacts?limit=100", o)).json.artifacts;
        const of = all.filter((x: { public?: true }) => x.public).map((x: { id: string }) => x.id);
        return [of, (await d.v1("GET", `/v1/${at}`, o)).json.artifact.public];
      };
      expect(await said()).toEqual([[artifact], true]);
      expect(await said({ token: reader })).toEqual([[], undefined]);
      expect((await d.v1("DELETE", `/v1/${at}/public`)).json).toEqual({ unpublished: true });
      expect(await said()).toEqual([[], undefined]);
      expect((await web("DELETE", `/web/${at}/public`)).json).toEqual({ unpublished: true });
      const reset = (await web("POST", `/web/${at}/link/reset`)).json.link;
      expect(reset).not.toBe(made);
      expect(await listed()).toMatchObject({ access: "added", link: reset });
      expect(d.log.join("\n")).not.toContain(new URL(made).hash.slice(3));
    },
    T,
  );
});
