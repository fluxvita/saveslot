// The HTTP adapter on the local socket, against a running service (05-surfaces §13–§15): the
// contract cases through an HTTP driver, then what is HTTP's own — statuses and headers, the body
// limit, the query string, routes of later versions, the service still starting — and the log:
// one line a request, never a token, a header value, a path part or a body.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { contractSuite, LEDGER } from "./contract-suite.fixture.ts";
import { httpDriver, httpRequest, type Reply, utf8Header } from "./http-driver.fixture.ts";
import { type RunningService, runService, socketFile } from "./service.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-http-"));
const home = join(root, "home");
const lines: string[] = [];
let service: RunningService;
let session = "";

/** One request on this service's socket. */
const http = (o: Parameters<typeof httpRequest>[1]) => httpRequest(home, o);
const driver = httpDriver(() => home);

beforeAll(async () => {
  await initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  session = readFileSync(sessionFile(home), "utf8").trim();
  service = await runService({ home, version: "t", signals: false, log: (l) => lines.push(l) });
  expect(service.state).toBe("ready");
}, T);
afterAll(async () => {
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("the contract over HTTP", () => {
  contractSuite(() => ({ driver, session }));
});

describe("HTTP's own", () => {
  const err = (r: Reply) => (JSON.parse(r.body) as { error: Record<string, unknown> }).error;

  it("/health takes no token; a path outside /v1/ is 404 with no body", async () => {
    expect((await http({ method: "GET", path: "/health" })).status).toBe(200);
    const r = await http({ method: "GET", path: "/elsewhere" });
    expect([r.status, r.body]).toEqual([404, ""]);
  });

  it("401 with WWW-Authenticate: Bearer, and error=invalid_token for a token that is not good", async () => {
    const missing = await http({ method: "GET", path: "/v1/slots" });
    expect([missing.status, missing.headers["www-authenticate"], err(missing)["reason"]]).toEqual([
      401,
      "Bearer",
      "missing",
    ]);
    const bad = await http({ method: "GET", path: "/v1/slots", token: `slt_${"A".repeat(43)}` });
    expect([bad.status, bad.headers["www-authenticate"], err(bad)["reason"]]).toEqual([
      401,
      'Bearer error="invalid_token"',
      "invalid",
    ]);
    // Authentication comes first: an unknown route without a token is 401, not 404.
    expect((await http({ method: "GET", path: "/v1/nowhere" })).status).toBe(401);
  });

  it("403 with WWW-Authenticate: insufficient_scope, with scope only when a scope is what is needed", async () => {
    const issue = async (name: string, more: Record<string, unknown>) => {
      const r = await driver(session, "connections.issue", { name, ...more });
      if (!("result" in r)) throw new Error(JSON.stringify(r.error));
      return String(r.result["token"]);
    };
    const reader = await issue("403-reader", { scopes: ["saveslot.read"] });
    const scoped = await issue("403-scoped", {
      scopes: ["saveslot.read", "saveslot.schema"],
      slots: ["ledger"],
    });
    const challenge = async (o: Parameters<typeof http>[0]) => {
      const r = await http(o);
      return [r.status, err(r)["required_scope"], r.headers["www-authenticate"]];
    };
    // A scope the credential lacks: the scope to ask for.
    expect(
      await challenge({ method: "POST", path: "/v1/writes", token: reader, body: "{}" }),
    ).toEqual([403, "saveslot.write", 'Bearer error="insufficient_scope", scope="saveslot.write"']);
    // Every slot in range, or the user session: not a scope, so none is named.
    const draft = JSON.stringify({ document: { ...LEDGER, slot: "elsewhere" } });
    expect(
      await challenge({ method: "POST", path: "/v1/drafts", token: scoped, body: draft }),
    ).toEqual([403, "all_slots", 'Bearer error="insufficient_scope"']);
    expect(await challenge({ method: "GET", path: "/v1/connections", token: reader })).toEqual([
      403,
      "user_session",
      'Bearer error="insufficient_scope"',
    ]);
  });

  it("GET /v1/deletions/{id}: a deletion item's detail, as GET /v1/pending/{id}; another kind of item, not found", async () => {
    // biome-ignore lint/suspicious/noExplicitAny: results as the contract gives them
    type Any = any;
    const ok = async (p: ReturnType<typeof driver>): Promise<Any> => {
      const o = await p;
      if (!("result" in o)) throw new Error(JSON.stringify(o.error));
      return o.result;
    };
    const op = (more: Record<string, unknown>) => ({
      sv: 1,
      ops: [{ table: "ledger.expenses", ...more }],
    });
    const other = String(
      (await ok(driver(session, "connections.issue", { name: "deletion-detail" }))).token,
    );
    // A conflict item: two updates from the same seen version.
    const e = await ok(
      driver(session, "write", op({ intent: "insert", set: { date: "2026-11-14", note: "a" } })),
    );
    const row = e.ops[0].target.row as string;
    const ver = e.ops[0].ver as string;
    await ok(driver(session, "write", op({ row, intent: "update", ver, set: { note: "b" } })));
    const c = await ok(
      driver(other, "write", op({ row, intent: "update", ver, set: { note: "c" } })),
    );
    const id = (c.pending as Any[]).find((x) => x.type === "conflict").id as string;
    // Asked for as a deletion, another kind of item is not found (and not read: the service's
    // deletion-detail-only.test.ts); its generic detail is given as before.
    const deletion = await http({ method: "GET", path: `/v1/deletions/${id}`, token: session });
    expect([deletion.status, err(deletion)["code"]]).toEqual([404, "not_found"]);
    const pending = await http({ method: "GET", path: `/v1/pending/${id}`, token: session });
    expect(pending.status).toBe(200);
    expect(JSON.parse(pending.body)).toMatchObject({ id, type: "conflict" });
  });

  it("a whole slot's deletion over HTTP: cancel of an ID no deletion has not_found, the list empty; a connection insufficient_scope; its status for a connection as an ID that is no deletion", async () => {
    const desk = String(
      (
        await (async () => {
          const o = await driver(session, "connections.issue", { name: "slot-deletion-routes" });
          if (!("result" in o)) throw new Error(JSON.stringify(o.error));
          return o.result as Record<string, unknown>;
        })()
      )["token"],
    );
    const id = `pi_${"8".repeat(16)}`;
    const cancel = (token: string, headers?: Record<string, string>) =>
      http({
        method: "POST",
        path: `/v1/deletions/${id}/cancellation`,
        token,
        ...(headers !== undefined ? { headers } : {}),
      });
    const list = (token: string) => http({ method: "GET", path: "/v1/deletions?kind=slot", token });
    const cancelled = await cancel(session);
    expect([cancelled.status, err(cancelled)["code"], err(cancelled)["reason"]]).toEqual([
      404,
      "not_found",
      "deletion",
    ]);
    const listed = await list(session);
    expect([listed.status, JSON.parse(listed.body)["deletions"]]).toEqual([200, []]);
    for (const r of [await cancel(desk), await list(desk)]) {
      expect([r.status, err(r)["code"], err(r)["required_scope"]]).toEqual([
        403,
        "insufficient_scope",
        "user_session",
      ]);
    }
    // A connection is refused whatever the ID, one not of a deletion's form included.
    const malformed = await http({
      method: "POST",
      path: "/v1/deletions/not-an-id/cancellation",
      token: desk,
    });
    expect([malformed.status, err(malformed)["code"]]).toEqual([403, "insufficient_scope"]);
    // A body given: the route takes none, refused as a parameter.
    const bodied = await http({
      method: "POST",
      path: `/v1/deletions/${id}/cancellation`,
      token: session,
      body: JSON.stringify({ deletion: id }),
    });
    expect([err(bodied)["code"], err(bodied)["param"]]).toEqual(["invalid_argument", "body"]);
    // It takes no idempotency key (04-contract «slots.cancel_deletion»).
    const keyed = await cancel(session, { "idempotency-key": "cancel-1" });
    expect([err(keyed)["code"], err(keyed)["param"]]).toEqual([
      "invalid_argument",
      "idempotency_key",
    ]);
    // An ID no deletion has: the same answer, whoever asks (05-surfaces §14).
    const asked = await Promise.all(
      [session, desk].map((token) => http({ method: "GET", path: `/v1/deletions/${id}`, token })),
    );
    expect(asked.map((r) => r.status)).toEqual([404, 404]);
    expect(asked[1]?.body).toBe(asked[0]?.body);
    expect(err(asked[1] as Reply)).toMatchObject({ code: "not_found", reason: "item" });
  });

  it("GET /v1/drafts/{id}: the slot's document once switched to the draft; not there, out of range or malformed, refused", async () => {
    const ok = async (r: Promise<Reply>) => {
      const x = await r;
      if (x.status !== 200) throw new Error(`${x.status} ${x.body}`);
      return JSON.parse(x.body) as Record<string, unknown>;
    };
    const document = {
      ...LEDGER,
      slot: "drafted",
      tables: [{ ...LEDGER.tables[0], name: "drafted_notes", description: "notes, drafted" }],
    };
    const made = await ok(
      http({
        method: "POST",
        path: "/v1/drafts",
        token: session,
        body: JSON.stringify({ document }),
      }),
    );
    const id = made["draft"] as string;
    expect(id).toMatch(/^d_/);
    const get = (path: string, token = session) => http({ method: "GET", path, token });
    // The draft's whole document, as catalog gives it at level schema with the draft.
    const read = await ok(get(`/v1/drafts/${id}?slot=drafted`));
    expect(read).toMatchObject({ level: "schema", slot: "drafted", draft: id });
    expect(JSON.stringify(read)).toContain("drafted_notes");
    // A draft that is not there and a draft of another slot get the same answer, byte for byte.
    const none = await get(`/v1/drafts/d_${"9".repeat(16)}?slot=drafted`);
    const elsewhere = await get(`/v1/drafts/${id}?slot=ledger`);
    expect([none.status, err(none)["code"], err(none)["reason"]]).toEqual([
      404,
      "not_found",
      "draft",
    ]);
    expect([elsewhere.status, elsewhere.body]).toEqual([none.status, none.body]);
    // A credential whose range does not hold every table of the slot: as if the slot were not there.
    const scoped = String(
      (
        await ok(
          http({
            method: "POST",
            path: "/v1/connections",
            token: session,
            body: JSON.stringify({ name: "drafts-scoped", slots: ["ledger"] }),
          }),
        )
      )["token"],
    );
    const outside = await get(`/v1/drafts/${id}?slot=drafted`, scoped);
    const noSlot = await get(`/v1/drafts/${id}?slot=nowhere`, scoped);
    expect([outside.status, err(outside)["code"], err(outside)["reason"]]).toEqual([
      404,
      "not_found",
      "slot",
    ]);
    expect([outside.status, outside.body]).toEqual([noSlot.status, noSlot.body]);
    // Malformed: an ID not of a draft's form, a slot not given.
    const bad = await get("/v1/drafts/pi_1?slot=drafted");
    expect([bad.status, err(bad)["code"], err(bad)["param"]]).toEqual([
      400,
      "invalid_argument",
      "draft",
    ]);
    const noParam = await get(`/v1/drafts/${id}`);
    expect([noParam.status, err(noParam)["code"], err(noParam)["param"]]).toEqual([
      400,
      "invalid_argument",
      "slot",
    ]);
  });

  it("a deletion: the preview 200, its rows not paged in this version, the confirmation 202", async () => {
    const said = "a taxi ride the user wants forgotten";
    const w = await http({
      method: "POST",
      path: "/v1/writes",
      token: session,
      body: JSON.stringify({
        sv: 1,
        evidence: [{ kind: "user_message", text: said }],
        ops: [{ intent: "insert", table: "ledger.expenses", set: { date: "2026-11-16" } }],
      }),
    });
    expect(w.status).toBe(200);
    const listed = JSON.parse(
      (
        await http({
          method: "GET",
          path: `/v1/sources?q=${encodeURIComponent("taxi ride")}`,
          token: session,
        })
      ).body,
    ) as { sources: { id: string }[] };
    const id = listed.sources[0]?.id as string;
    const paged = await http({
      method: "POST",
      path: "/v1/deletions/preview",
      token: session,
      body: JSON.stringify({ kind: "privacy", sources: [id], limit: 1 }),
    });
    expect([paged.status, err(paged)["code"], err(paged)["param"]]).toEqual([
      501,
      "not_in_this_version",
      "limit",
    ]);
    const preview = await http({
      method: "POST",
      path: "/v1/deletions/preview",
      token: session,
      headers: { "x-task-id": "forget-the-taxi" },
      body: JSON.stringify({ kind: "privacy", sources: [id] }),
    });
    expect(preview.status).toBe(200);
    // The local service: the erasure falls to the next start if it is not running then.
    expect(JSON.parse(preview.body)["local_deferred"]).toBe(true);
    const confirm = (JSON.parse(preview.body) as { confirm: string }).confirm;
    // Paging a preview by its handle: refused as this version's too, before the request's shape
    // (07-scope-v1 §7): a cursor as well as a limit.
    for (const [body, param] of [
      [{ confirm, limit: 1 }, "limit"],
      [{ confirm, cursor: "cur_x" }, "cursor"],
      [{ kind: "privacy", sources: [id], cursor: "cur_x" }, "cursor"],
    ] as const) {
      const r = await http({
        method: "POST",
        path: "/v1/deletions/preview",
        token: session,
        body: JSON.stringify(body),
      });
      expect([r.status, err(r)["code"], err(r)["param"]]).toEqual([
        501,
        "not_in_this_version",
        param,
      ]);
    }
    // A task and an explicit idempotency key, as on every write (04-contract «Idempotency»).
    const headers = { "x-task-id": "forget-the-taxi", "idempotency-key": "forget-1" };
    const done = await http({
      method: "POST",
      path: "/v1/deletions",
      token: session,
      headers,
      body: JSON.stringify({ confirm }),
    });
    expect(done.status).toBe(202);
    expect(JSON.parse(done.body)).toMatchObject({
      kind: "privacy",
      local_deferred: true,
      states: [
        { place: "store", state: "logically_deleted", deferred_to_next_start: true },
        { place: "backups", state: "retained", managed: false },
      ],
    });
    const again = await http({
      method: "POST",
      path: "/v1/deletions",
      token: session,
      headers,
      body: JSON.stringify({ confirm }),
    });
    expect([again.status, JSON.parse(again.body)["replayed"]]).toEqual([202, true]);
    // Given again, and read as an item: the local service's deferral all the same.
    expect(JSON.parse(again.body)).toMatchObject({
      local_deferred: true,
      states: [{ place: "store", deferred_to_next_start: true }, { place: "backups" }],
    });
    const deletion = (JSON.parse(done.body) as { deletion: { id: string } }).deletion.id;
    for (const path of [`/v1/deletions/${deletion}`, `/v1/pending/${deletion}`]) {
      const item = await http({ method: "GET", path, token: session });
      expect([item.status, JSON.parse(item.body)["states"]?.[0]]).toEqual([
        200,
        expect.objectContaining({ place: "store", deferred_to_next_start: true }),
      ]);
    }
    // The same key for another request (another source's deletion): refused.
    const w2 = await http({
      method: "POST",
      path: "/v1/writes",
      token: session,
      body: JSON.stringify({
        sv: 1,
        evidence: [{ kind: "user_message", text: "a bus ride the user wants forgotten" }],
        ops: [{ intent: "insert", table: "ledger.expenses", set: { date: "2026-11-17" } }],
      }),
    });
    expect(w2.status).toBe(200);
    const bus = (
      JSON.parse(
        (
          await http({
            method: "GET",
            path: `/v1/sources?q=${encodeURIComponent("bus ride")}`,
            token: session,
          })
        ).body,
      ) as { sources: { id: string }[] }
    ).sources[0]?.id as string;
    const second = await http({
      method: "POST",
      path: "/v1/deletions/preview",
      token: session,
      body: JSON.stringify({ kind: "privacy", sources: [bus] }),
    });
    expect(second.status).toBe(200);
    const other = await http({
      method: "POST",
      path: "/v1/deletions",
      token: session,
      headers,
      body: JSON.stringify({ confirm: (JSON.parse(second.body) as { confirm: string }).confirm }),
    });
    expect([other.status, err(other)["code"], err(other)["reason"]]).toEqual([
      400,
      "invalid_argument",
      "idempotency_key_reuse",
    ]);
  });

  it("a deletion cancelled: POST /v1/pending/{id}/resolution, with saveslot.delete; without it 403", async () => {
    const w = await http({
      method: "POST",
      path: "/v1/writes",
      token: session,
      body: JSON.stringify({
        sv: 1,
        evidence: [{ kind: "user_message", text: "a ferry ride the user wants forgotten" }],
        ops: [{ intent: "insert", table: "ledger.expenses", set: { date: "2026-11-18" } }],
      }),
    });
    expect(w.status).toBe(200);
    const id = (
      JSON.parse(
        (
          await http({
            method: "GET",
            path: `/v1/sources?q=${encodeURIComponent("ferry ride")}`,
            token: session,
          })
        ).body,
      ) as { sources: { id: string }[] }
    ).sources[0]?.id as string;
    const preview = await http({
      method: "POST",
      path: "/v1/deletions/preview",
      token: session,
      body: JSON.stringify({ kind: "privacy", sources: [id] }),
    });
    const confirm = (JSON.parse(preview.body) as { confirm: string }).confirm;
    const done = await http({
      method: "POST",
      path: "/v1/deletions",
      token: session,
      body: JSON.stringify({ confirm }),
    });
    expect(done.status).toBe(202);
    const deletion = (JSON.parse(done.body) as { deletion: { id: string } }).deletion.id;
    const issued = await driver(session, "connections.issue", {
      name: "cancel-writer",
      scopes: ["saveslot.read", "saveslot.write"],
    });
    if (!("result" in issued)) throw new Error(JSON.stringify(issued.error));
    const writer = String(issued.result["token"]);
    const cancel = (token: string) =>
      http({
        method: "POST",
        path: `/v1/pending/${deletion}/resolution`,
        token,
        body: JSON.stringify({ decision: "cancel" }),
      });
    const refused = await cancel(writer);
    expect([refused.status, err(refused)["code"], err(refused)["required_scope"]]).toEqual([
      403,
      "insufficient_scope",
      "saveslot.delete",
    ]);
    const ok = await cancel(session);
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.body)).toMatchObject({
      id: deletion,
      type: "deletion",
      decision: "cancel",
      cancelled: { restored: [], kept_effective: [] },
    });
    const again = await cancel(session);
    expect([again.status, JSON.parse(again.body)["replayed"]]).toEqual([200, true]);
  });

  it("a connection with saveslot.artifact is issued (09 §5.3): with the scopes asked for", async () => {
    for (const scopes of [
      ["saveslot.read", "saveslot.artifact"],
      ["saveslot.read", "saveslot.write", "saveslot.artifact"],
    ]) {
      const r = await http({
        method: "POST",
        path: "/v1/connections",
        token: session,
        body: JSON.stringify({ name: `artifact-${scopes.length}`, scopes }),
      });
      const issued = JSON.parse(r.body) as { scopes: string[]; token: string };
      expect([r.status, issued.scopes]).toEqual([200, scopes]);
      expect(issued.token).toMatch(/^slt_/);
    }
  });

  it("an unknown route is 404 (route); a route of a later version is 501", async () => {
    const r = await http({ method: "GET", path: "/v1/nowhere", token: session });
    expect([r.status, err(r)["code"], err(r)["reason"]]).toEqual([404, "not_found", "route"]);
    const later = await http({ method: "POST", path: "/v1/claims", token: session, body: "{}" });
    // The whole error: a route of a later version is the operation's, not a parameter's.
    expect([later.status, err(later)]).toEqual([
      501,
      { code: "not_in_this_version", reason: "operation", message: "not in this version" },
    ]);
  });

  it("the body: JSON only, at most 1 MiB, cut off past it; parameters not in the query string too", async () => {
    const type = await http({
      method: "POST",
      path: "/v1/query",
      token: session,
      headers: { "content-type": "text/plain" },
      body: "{}",
    });
    expect([type.status, err(type)["code"]]).toEqual([400, "invalid_argument"]);
    const big = await http({
      method: "POST",
      path: "/v1/query",
      token: session,
      body: JSON.stringify({ table: "ledger.expenses", pad: "x".repeat(1024 * 1024) }),
    });
    expect([big.status, err(big)["code"], err(big)["reason"]]).toEqual([
      413,
      "too_large",
      "request_body",
    ]);
    const both = await http({ method: "POST", path: "/v1/query?x=1", token: session, body: "{}" });
    expect(both.status).toBe(400);
    const notJson = await http({ method: "POST", path: "/v1/query", token: session, body: "{" });
    expect(notJson.status).toBe(400);
  });

  it("the query string: a key twice is refused; limit a number; a table by its two path parts", async () => {
    const twice = await http({ method: "GET", path: "/v1/slots?limit=1&limit=2", token: session });
    expect([twice.status, err(twice)["param"]]).toEqual([400, "limit"]);
    const one = await http({ method: "GET", path: "/v1/slots?limit=1", token: session });
    expect(one.status).toBe(200);
    const table = await http({
      method: "GET",
      path: "/v1/slots/ledger/tables/expenses",
      token: session,
    });
    expect(table.status).toBe(200);
    expect(table.body).toContain("expenses");
  });

  it("GET /v1/slots?include_profiles=true: each table with its profile; another value malformed", async () => {
    const r = await http({
      method: "GET",
      path: "/v1/slots?include_profiles=true",
      token: session,
    });
    expect(r.status).toBe(200);
    const tables = (
      JSON.parse(r.body).slots as { tables: { profile?: { rows: number } }[] }[]
    ).flatMap((x) => x.tables);
    expect(tables.length).toBeGreaterThan(0);
    for (const t of tables) expect(typeof t.profile?.rows).toBe("number");
    const plain = await http({ method: "GET", path: "/v1/slots", token: session });
    for (const x of JSON.parse(plain.body).slots as { tables: object[] }[])
      for (const t of x.tables) expect(t).not.toHaveProperty("profile");
    // One slot's page: the same list call, the same parameter.
    const one = await http({
      method: "GET",
      path: "/v1/slots/ledger?include_profiles=true",
      token: session,
    });
    expect(one.status).toBe(200);
    const oneTables = (
      JSON.parse(one.body).slots as { slot: string; tables: { profile?: { rows: number } }[] }[]
    ).flatMap((x) => x.tables);
    expect(oneTables.length).toBeGreaterThan(0);
    for (const t of oneTables) expect(typeof t.profile?.rows).toBe("number");
    const bad = await http({
      method: "GET",
      path: "/v1/slots?include_profiles=yes",
      token: session,
    });
    expect([bad.status, err(bad)["reason"], err(bad)["param"]]).toEqual([
      400,
      "malformed",
      "include_profiles",
    ]);
  });

  it("GET /v1/pending?summary=true: each item with its summary, no value; false or absent, none; another value malformed", async () => {
    // biome-ignore lint/suspicious/noExplicitAny: results as the contract gives them
    type Any = any;
    const ok = async (p: ReturnType<typeof driver>): Promise<Any> => {
      const o = await p;
      if (!("result" in o)) throw new Error(JSON.stringify(o.error));
      return o.result;
    };
    const op = (more: Record<string, unknown>) => ({
      sv: 1,
      ops: [{ table: "ledger.expenses", ...more }],
    });
    const other = String(
      (await ok(driver(session, "connections.issue", { name: "pending-summary" }))).token,
    );
    // A conflict item on `note`, whose values are not to be given.
    const e = await ok(
      driver(
        session,
        "write",
        op({ intent: "insert", set: { date: "2026-11-15", note: "Okapi-1" } }),
      ),
    );
    const row = e.ops[0].target.row as string;
    const ver = e.ops[0].ver as string;
    await ok(
      driver(session, "write", op({ row, intent: "update", ver, set: { note: "Okapi-2" } })),
    );
    const c = await ok(
      driver(other, "write", op({ row, intent: "update", ver, set: { note: "Okapi-3" } })),
    );
    const id = (c.pending as Any[]).find((x) => x.type === "conflict").id as string;
    const get = (q: string) => http({ method: "GET", path: `/v1/pending${q}`, token: session });
    const r = await get("?summary=true");
    expect(r.status).toBe(200);
    const items = JSON.parse(r.body).items as Any[];
    expect(items.find((x) => x.id === id)?.summary).toEqual({ fields: ["note"] });
    expect(r.body).not.toContain("Okapi");
    for (const q of ["?summary=false", ""]) {
      const plain = await get(q);
      expect(plain.status).toBe(200);
      for (const x of JSON.parse(plain.body).items as Any[])
        expect(x).not.toHaveProperty("summary");
    }
    const bad = await get("?summary=yes");
    expect([bad.status, err(bad)["reason"], err(bad)["param"]]).toEqual([
      400,
      "malformed",
      "summary",
    ]);
  });

  it("GET /v1/slots?counts=true: each slot with its counts, and each table its ID; another value malformed", async () => {
    type Slot = { slot: string; counts?: { rows: number; pending: number }; tables: object[] };
    const r = await http({ method: "GET", path: "/v1/slots?counts=true", token: session });
    expect(r.status).toBe(200);
    const slots = JSON.parse(r.body).slots as Slot[];
    expect(slots.length).toBeGreaterThan(0);
    for (const x of slots) {
      expect(typeof x.counts?.rows).toBe("number");
      expect(typeof x.counts?.pending).toBe("number");
      for (const t of x.tables) expect(t).toHaveProperty("table_id");
    }
    const plain = await http({ method: "GET", path: "/v1/slots", token: session });
    for (const x of JSON.parse(plain.body).slots as Slot[]) expect(x).not.toHaveProperty("counts");
    const off = await http({ method: "GET", path: "/v1/slots?counts=false", token: session });
    for (const x of JSON.parse(off.body).slots as Slot[]) expect(x).not.toHaveProperty("counts");
    // One slot's page: the same list call, the same parameter.
    const one = await http({ method: "GET", path: "/v1/slots/ledger?counts=true", token: session });
    expect(one.status).toBe(200);
    const [ledger] = JSON.parse(one.body).slots as Slot[];
    expect(ledger?.counts).toEqual(slots.find((x) => x.slot === "ledger")?.counts);
    const bad = await http({ method: "GET", path: "/v1/slots?counts=1", token: session });
    expect([bad.status, err(bad)["reason"], err(bad)["param"]]).toEqual([
      400,
      "malformed",
      "counts",
    ]);
  });

  it("a slot's tables with none named: tables is missing, not malformed (04-contract-types §9)", async () => {
    const none = await http({ method: "GET", path: "/v1/slots/ledger/tables", token: session });
    expect([none.status, err(none)["code"], err(none)["reason"], err(none)["param"]]).toEqual([
      400,
      "invalid_argument",
      "missing",
      "tables",
    ]);
    const named = await http({
      method: "GET",
      path: "/v1/slots/ledger/tables?tables=expenses",
      token: session,
    });
    expect(named.status).toBe(200);
  });

  it("the slot's policy is a management operation: X-Task-Id is refused there (05-surfaces §13)", async () => {
    const withTask = await http({
      method: "GET",
      path: "/v1/slots/ledger/policy",
      token: session,
      headers: { "x-task-id": "weekly-review" },
    });
    expect([withTask.status, err(withTask)["code"], err(withTask)["param"]]).toEqual([
      400,
      "invalid_argument",
      "task",
    ]);
    expect(
      (await http({ method: "GET", path: "/v1/slots/ledger/policy", token: session })).status,
    ).toBe(200);
    // A read of the same slot takes it.
    expect(
      (
        await http({
          method: "GET",
          path: "/v1/slots/ledger/schema",
          token: session,
          headers: { "x-task-id": "weekly-review" },
        })
      ).status,
    ).toBe(200);
  });

  it("PUT /v1/slots/{slot}/policy: the slot in the path only, auto_apply a list of distinct known classes", async () => {
    const put = (body: unknown) =>
      http({
        method: "PUT",
        path: "/v1/slots/ledger/policy",
        token: session,
        body: JSON.stringify(body),
      });
    const policyNow = async () =>
      JSON.parse(
        (await http({ method: "GET", path: "/v1/slots/ledger/policy", token: session })).body,
      ) as { policy_version: number; auto_apply: string[] };
    const before = await policyNow();
    // The slot is the path's: one in the body too is refused, even the same one.
    const twice = await put({ slot: "ledger", auto_apply: before.auto_apply });
    expect([twice.status, err(twice)["code"], err(twice)["param"]]).toEqual([
      400,
      "invalid_argument",
      "slot",
    ]);
    for (const body of [
      {},
      { auto_apply: "add_table" },
      { auto_apply: ["add_column"] },
      { auto_apply: ["add_table", "add_table"] },
    ]) {
      const r = await put(body);
      expect([r.status, err(r)["code"], err(r)["param"]], JSON.stringify(body)).toEqual([
        400,
        "invalid_argument",
        "auto_apply",
      ]);
    }
    // The same set as now, in another order: no change, the version as it was.
    const same = await put({ auto_apply: [...before.auto_apply].reverse() });
    expect(same.status).toBe(200);
    expect(JSON.parse(same.body)).toMatchObject({
      policy_version: before.policy_version,
      auto_apply: before.auto_apply,
    });
    expect(await policyNow()).toEqual(before);
  });

  it("a table with its slot on the one-part route: refused, with the two-part route", async () => {
    const r = await http({ method: "GET", path: "/v1/tables/ledger.expenses", token: session });
    expect([r.status, err(r)]).toEqual([
      400,
      {
        code: "invalid_argument",
        reason: "malformed",
        param: "table",
        message: "a table with its slot is read at /v1/slots/{slot}/tables/{table}",
        example: { path: "/v1/slots/ledger/tables/expenses" },
      },
    ]);
    // The two-part route the example gives is served.
    const two = await http({
      method: "GET",
      path: "/v1/slots/ledger/tables/expenses",
      token: session,
    });
    expect(two.status).toBe(200);
    // Parts that are not names are not given back.
    const odd = await http({ method: "GET", path: "/v1/tables/a%20b.c", token: session });
    expect([odd.status, err(odd)["param"], err(odd)["example"]]).toEqual([400, "table", undefined]);
  });

  it("each path part of its form, or refused before it reaches anything", async () => {
    const cases: [string, string, string | undefined, string][] = [
      ["GET", "/v1/pending/constructor", undefined, "id"],
      ["GET", "/v1/pending/__proto__", undefined, "id"],
      ["POST", "/v1/pending/toString/resolution", "{}", "id"],
      ["PATCH", "/v1/connections/__proto__", JSON.stringify({ name: "x" }), "id"],
      ["DELETE", `/v1/connections/pi_${"1".repeat(16)}x`, undefined, "id"],
      ["GET", "/v1/slots/con%2Fstructor", undefined, "slot"],
      ["GET", "/v1/slots/ledger/tables/ex%20penses", undefined, "table"],
      ["GET", `/v1/tables/${"t".repeat(65)}`, undefined, "table"],
    ];
    for (const [method, path, body, param] of cases) {
      const r = await http({
        method,
        path,
        token: session,
        ...(body !== undefined ? { body } : {}),
      });
      expect({ path, status: r.status, param: err(r)["param"] }).toEqual({
        path,
        status: 400,
        param,
      });
    }
  });

  it("task and idempotency key only as headers: in the body they are refused", async () => {
    for (const k of ["task", "idempotency_key"]) {
      const r = await http({
        method: "POST",
        path: "/v1/query",
        token: session,
        body: JSON.stringify({ [k]: "x" }),
      });
      expect([r.status, err(r)["param"]]).toEqual([400, k]);
    }
    const id = await http({
      method: "POST",
      path: `/v1/pending/pi_${"1".repeat(16)}/resolution`,
      token: session,
      body: JSON.stringify({ id: `pi_${"2".repeat(16)}`, decision: "keep_effective" }),
    });
    expect([id.status, err(id)["param"]]).toEqual([400, "id"]);
  });

  it("task and idempotency key are UTF-8 bytes: decoded, then checked as the contract checks them", async () => {
    const query = (task: string) =>
      http({
        method: "POST",
        path: "/v1/query",
        token: session,
        headers: { "x-task-id": task },
        body: JSON.stringify({ table: "ledger.expenses", limit: 1 }),
      });
    const refused = async (task: string, reason?: string) => {
      const r = await query(task);
      expect([r.status, err(r)["code"], err(r)["param"]]).toEqual([
        400,
        "invalid_argument",
        "task",
      ]);
      if (reason !== undefined) expect(err(r)["reason"]).toBe(reason);
    };
    // 256 code points of three bytes each pass; 257 do not: the limit counts the decoded text.
    expect((await query(utf8Header("账".repeat(256)))).status).toBe(200);
    await refused(utf8Header("账".repeat(257)));
    // A control character that is one only once decoded (U+0085 is C2 85).
    await refused(utf8Header("a\u0085b"));
    // Bytes that are not UTF-8.
    await refused("\xff\xfe", "malformed");
    await refused("\xe8\xb4", "malformed");

    // A task read back as it was given.
    const task = `整理账单 ${Date.now()}`;
    expect((await query(utf8Header(task))).status).toBe(200);
    const reads = JSON.parse(
      (await http({ method: "GET", path: "/v1/reads?limit=200", token: session })).body,
    ) as { reads: { task?: string }[] };
    expect(reads.reads.map((x) => x.task)).toContain(task);
  });

  it("GET /v1/reads?per_connection=n: a number, each reader's latest n; with limit or cursor, 400 mutually_exclusive", async () => {
    // A read of the user session's own, so there is one whatever ran before.
    expect((await http({ method: "GET", path: "/v1/slots", token: session })).status).toBe(200);
    const got = await http({ method: "GET", path: "/v1/reads?per_connection=1", token: session });
    expect(got.status).toBe(200);
    const body = JSON.parse(got.body) as { total: number; reads: { actor: { id: string } }[] };
    const readers = body.reads.map((x) => x.actor.id);
    expect(readers.length).toBeGreaterThan(0);
    expect(new Set(readers).size).toBe(readers.length);
    expect(body.total).toBe(readers.length);
    expect(body).not.toHaveProperty("next_cursor");
    const both = await http({
      method: "GET",
      path: "/v1/reads?per_connection=1&limit=5",
      token: session,
    });
    expect(both.status).toBe(400);
    expect(JSON.parse(both.body)).toMatchObject({
      error: { code: "invalid_argument", reason: "mutually_exclusive", param: "limit" },
    });
    // With a cursor, even one that is not good: mutually_exclusive on it, the message naming it.
    const paged = await http({
      method: "GET",
      path: "/v1/reads?per_connection=1&cursor=cur_forged",
      token: session,
    });
    expect(paged.status).toBe(400);
    expect(JSON.parse(paged.body)).toMatchObject({
      error: {
        code: "invalid_argument",
        reason: "mutually_exclusive",
        param: "cursor",
        message: "cursor: mutually_exclusive",
      },
    });
    const over = await http({ method: "GET", path: "/v1/reads?per_connection=51", token: session });
    expect(over.status).toBe(400);
    expect(JSON.parse(over.body)).toMatchObject({
      error: { code: "invalid_argument", reason: "malformed", param: "per_connection" },
    });
  });

  it("a body whose bytes are not well-formed UTF-8: invalid_argument (malformed), never taken as U+FFFD", async () => {
    const valid = Buffer.from(
      JSON.stringify({
        sv: 1,
        ops: [
          { intent: "insert", table: "ledger.expenses", set: { date: "2026-11-18", note: "café" } },
        ],
      }),
    );
    const e = valid.indexOf(Buffer.from("é"));
    const swap = (bytes: number[], drop: number) =>
      Buffer.concat([valid.subarray(0, e), Buffer.from(bytes), valid.subarray(e + drop)]);
    for (const bad of [
      swap([0xc3], 2), // é cut in half: its first byte alone
      swap([0xff], 2), // a byte that is never UTF-8
      swap([0xc0, 0xa9], 2), // an overlong encoding
    ]) {
      const r = await http({ method: "POST", path: "/v1/writes", token: session, body: bad });
      expect([r.status, err(r)["code"], err(r)["reason"], err(r)["message"]]).toEqual([
        400,
        "invalid_argument",
        "malformed",
        "the body is not UTF-8",
      ]);
    }
    // The same body well formed: taken, its text as sent.
    expect(
      (await http({ method: "POST", path: "/v1/writes", token: session, body: valid })).status,
    ).toBe(200);
  });

  it("an idempotency key in Chinese: the same key again is a replay", async () => {
    const write = () =>
      http({
        method: "POST",
        path: "/v1/writes",
        token: session,
        // 200 code points, 600 bytes: within the limit only as decoded text.
        headers: { "idempotency-key": utf8Header("记一笔午饭".repeat(40)) },
        body: JSON.stringify({
          sv: 1,
          ops: [{ intent: "insert", table: "ledger.expenses", set: { date: "2026-11-16" } }],
        }),
      });
    const first = await write();
    const again = await write();
    expect([first.status, again.status]).toEqual([200, 200]);
    const a = JSON.parse(first.body) as { replayed?: true; ops: { target: unknown }[] };
    const b = JSON.parse(again.body) as { replayed?: true; ops: { target: unknown }[] };
    expect(a.replayed).toBeUndefined();
    expect(b.replayed).toBe(true);
    expect(b.ops[0]?.target).toEqual(a.ops[0]?.target);
  });

  it("a write with premises: the service takes them, and checks them in the kernel", async () => {
    const post = (ops: unknown[]) =>
      http({
        method: "POST",
        path: "/v1/writes",
        token: session,
        body: JSON.stringify({ sv: 1, ops }),
      });
    const first = await post([
      { intent: "insert", table: "ledger.expenses", set: { date: "2026-11-17" } },
    ]);
    expect(first.status).toBe(200);
    const made = (JSON.parse(first.body) as { ops: { target: { row: string }; ver: string }[] })
      .ops[0];
    const row = made?.target.row as string;
    const ver = made?.ver as string;
    const r = await post([
      {
        intent: "insert",
        table: "ledger.expenses",
        set: { date: "2026-11-18" },
        premises: [{ table: "ledger.expenses", row, fields: ["date"], ver }],
      },
    ]);
    expect(r.status).toBe(200);
    const declared = (JSON.parse(r.body) as { ops: { premises?: unknown[] }[] }).ops[0]?.premises;
    expect(declared).toEqual([
      { target: { table: "ledger.expenses", row }, fields: ["date"], ver, state: "current" },
    ]);
    // A premise on the op's own target: refused by the kernel's checks, not at the entry.
    const self = await post([
      {
        intent: "update",
        table: "ledger.expenses",
        row,
        ver,
        set: { note: "lunch" },
        premises: [{ table: "ledger.expenses", row, ver }],
      },
    ]);
    expect([self.status, err(self)["code"], err(self)["reason"], err(self)["param"]]).toEqual([
      400,
      "invalid_argument",
      "premise_self",
      "ops/0/premises/0",
    ]);
  });

  it("sql pages by max_rows and its signed cursor; a write since the first page expires it", async () => {
    const post = (body: Record<string, unknown>) =>
      http({ method: "POST", path: "/v1/sql", token: session, body: JSON.stringify(body) });
    const page = async (body: Record<string, unknown>) => {
      const r = await post(body);
      expect(r.status).toBe(200);
      return JSON.parse(r.body) as { rows: unknown[][]; next_cursor?: string };
    };
    const statement = {
      sql: "SELECT note FROM expenses WHERE note IN ('bus', 'tea') ORDER BY note",
      max_rows: 1,
    };
    const first = await page(statement);
    expect(first.rows).toEqual([["bus"]]);
    expect(first.next_cursor).toMatch(/^cur_/);
    const second = await page({ ...statement, cursor: first.next_cursor });
    expect(second.rows).toEqual([["tea"]]);
    expect(second).not.toHaveProperty("next_cursor");
    // The statement reads the tables as they are now: after a write, the first page's state is
    // gone, and its later pages with it.
    await driver(session, "write", {
      sv: 1,
      ops: [
        { intent: "insert", table: "ledger.expenses", set: { date: "2026-11-17", note: "art" } },
      ],
    });
    const expired = await post({ ...statement, cursor: first.next_cursor });
    expect([expired.status, err(expired)["code"], err(expired)["reason"]]).toEqual([
      410,
      "handle_expired",
      "expired",
    ]);
    // The kernel's position is the service's to give: a body naming it is refused.
    const p = await post({ ...statement, position: "x" });
    expect([p.status, err(p)["param"]]).toEqual([400, "position"]);
  });

  it("every route of this version reaches its operation; every later one is 501", async () => {
    // A connection to rename, an item ID of the right form.
    const issued = JSON.parse(
      (
        await http({
          method: "POST",
          path: "/v1/connections",
          token: session,
          body: JSON.stringify({ name: "routes" }),
        })
      ).body,
    ) as { id: string };
    const ITEM = `pi_${"3".repeat(16)}`;
    // A row to read the history of.
    const written = JSON.parse(
      (
        await http({
          method: "POST",
          path: "/v1/writes",
          token: session,
          body: JSON.stringify({
            sv: 1,
            ops: [{ intent: "insert", table: "ledger.expenses", set: { date: "2026-11-15" } }],
          }),
        })
      ).body,
    ) as { ops: { target: { row: string } }[] };
    const row = written.ops[0]?.target.row;
    const ours: [string, string, string | undefined, number][] = [
      ["GET", "/v1/slots", undefined, 200],
      ["GET", "/v1/slots/ledger", undefined, 200],
      ["GET", "/v1/slots/ledger/schema", undefined, 200],
      ["GET", "/v1/slots/ledger/policy", undefined, 200],
      ["GET", "/v1/slots/nope/policy", undefined, 404],
      ["PUT", "/v1/slots/nope/policy", JSON.stringify({ auto_apply: [] }), 404],
      // No such slot: the operation answers (404 not_found, slot), not the router.
      ["DELETE", `/v1/slots/sl_${"9".repeat(16)}`, undefined, 404],
      ["GET", "/v1/slots/ledger/tables?tables=expenses", undefined, 200],
      ["GET", "/v1/slots/ledger/tables/expenses", undefined, 200],
      ["GET", "/v1/tables/expenses", undefined, 200],
      ["POST", "/v1/query", JSON.stringify({ table: "ledger.expenses" }), 200],
      ["POST", "/v1/history", JSON.stringify({ table: "ledger.expenses", row }), 200],
      ["POST", "/v1/sql", JSON.stringify({ sql: "SELECT count(*) AS n FROM expenses" }), 200],
      ["GET", "/v1/pending", undefined, 200],
      // No such item: the operation answers (404 not_found, item), not the router.
      ["GET", `/v1/pending/${ITEM}`, undefined, 404],
      ["GET", `/v1/deletions/${ITEM}`, undefined, 404],
      // The operation answers: no kind, no confirmation handle.
      ["POST", "/v1/deletions/preview", "{}", 400],
      ["POST", "/v1/deletions", "{}", 400],
      [
        "POST",
        `/v1/pending/${ITEM}/resolution`,
        JSON.stringify({ decision: "keep_effective" }),
        404,
      ],
      ["POST", "/v1/writes", JSON.stringify({ sv: 1, ops: [] }), 400],
      ["POST", "/v1/drafts", JSON.stringify({ document: { slot: "x" } }), 400],
      // No such draft: the operation answers (404 not_found, draft), not the router.
      ["GET", `/v1/drafts/d_${"9".repeat(16)}?slot=ledger`, undefined, 404],
      ["POST", "/v1/connections", JSON.stringify({ name: "routes 2" }), 200],
      ["GET", "/v1/connections", undefined, 200],
      ["PATCH", `/v1/connections/${issued.id}`, JSON.stringify({ name: "renamed" }), 200],
      ["DELETE", `/v1/connections/${issued.id}`, undefined, 200],
      ["GET", "/v1/reads", undefined, 200],
      ["GET", "/v1/log/verify", undefined, 200],
      ["GET", "/v1/log/end", undefined, 200],
      ["GET", "/v1/sources", undefined, 200],
      ["GET", "/v1/sources?q=lunch", undefined, 200],
      // No such source: the operation answers (404 not_found, source); not of a source's form: 400.
      ["GET", `/v1/sources/s_${"9".repeat(16)}`, undefined, 404],
      ["GET", "/v1/sources/s_1", undefined, 400],
      ["GET", "/v1/export", undefined, 200],
    ];
    for (const [method, path, body, status] of ours) {
      const r = await http({
        method,
        path,
        token: session,
        ...(body !== undefined ? { body } : {}),
      });
      const reason = r.status === 200 ? undefined : err(r)["reason"];
      expect({ method, path, status: r.status, routed: reason !== "route" }).toEqual({
        method,
        path,
        status,
        routed: true,
      });
    }
    const later: [string, string][] = [
      ["POST", "/v1/claims"],
      ["POST", "/v1/claims/ls_1/results"],
      ["GET", "/v1/jobs"],
      ["GET", "/v1/jobs/jb_1"],
      ["POST", "/v1/log/reconcile"],
      // Written, not offered in this version (04-contract `lookup`).
      ["POST", "/v1/lookup"],
    ];
    for (const [method, path] of later) {
      const r = await http({
        method,
        path,
        token: session,
        ...(method === "GET" ? {} : { body: "{}" }),
      });
      expect({ method, path, status: r.status }).toEqual({ method, path, status: 501 });
    }
    // `import` is in this version: a JSON body reaches it, and is not the export file it takes.
    const imported = await http({ method: "POST", path: "/v1/import", token: session, body: "{}" });
    expect(imported.status).toBe(400);
  });

  it(
    "503 while the service is still opening the tenant",
    async () => {
      // A second home, its request sent the moment the socket listens.
      const h2 = join(root, "starting");
      await initLocalHome({
        home: h2,
        backend: testBackend(),
        lock: osFileLock,
        now: new Date().toISOString(),
      });
      let early: Promise<Reply> | undefined;
      const s2 = await runService({
        home: h2,
        version: "t",
        signals: false,
        log: () => {},
        onListening: () => {
          early = http({ method: "GET", path: "/v1/slots", socket: socketFile(h2) });
        },
      });
      try {
        const r = await (early as Promise<Reply>);
        expect([r.status, err(r)["code"], err(r)["reason"]]).toEqual([
          503,
          "unavailable",
          "starting",
        ]);
      } finally {
        await s2.stop();
      }
    },
    T,
  );
});

describe("connections a response is sent on before the request arrived whole", () => {
  /** Writes `chunks` on one raw connection; everything read until the server closes it. */
  function raw(
    chunks: readonly (string | Buffer | number)[],
  ): Promise<{ text: string; closed: boolean }> {
    return new Promise((resolve) => {
      const sock = connect(socketFile(home));
      let text = "";
      sock.setEncoding("latin1");
      sock.on("data", (c: string) => {
        text += c;
      });
      sock.on("error", () => {});
      sock.on("close", () => resolve({ text, closed: true }));
      // A number is a pause, in milliseconds, before the next chunk.
      void (async () => {
        for (const c of chunks) {
          if (typeof c === "number") await new Promise((r) => setTimeout(r, c));
          else if (!sock.destroyed) sock.write(c);
        }
      })();
      // Never ends its side: only the server's close ends this.
      setTimeout(() => {
        sock.destroy();
        resolve({ text, closed: false });
      }, 10_000);
    });
  }
  const head = (o: { method: string; path: string; token?: string; length: number }) =>
    `${o.method} ${o.path} HTTP/1.1\r\nHost: local\r\n${o.token !== undefined ? `Authorization: Bearer ${o.token}\r\n` : ""}Content-Type: application/json\r\nContent-Length: ${o.length}\r\n\r\n`;

  it(
    "a body past the limit: 413, Connection: close, the connection closed; a request after it on that connection is not served",
    async () => {
      const body = Buffer.alloc(2 * 1024 * 1024, 0x20);
      const next =
        "GET /v1/slots HTTP/1.1\r\nHost: local\r\nAuthorization: Bearer " + session + "\r\n\r\n";
      const r = await raw([
        head({ method: "POST", path: "/v1/query", token: session, length: body.length }),
        body,
        next,
      ]);
      expect(r.closed).toBe(true);
      const responses = r.text.match(/HTTP\/1\.1 \d{3}/g) ?? [];
      expect(responses).toEqual(["HTTP/1.1 413"]);
      expect(r.text.toLowerCase()).toContain("connection: close");
    },
    T,
  );

  it(
    "refused before the body is read (no token): 401 at once and the connection closed, the body not waited for",
    async () => {
      // Says 8 MiB, sends 1 KiB: the server answers without reading or waiting for the rest.
      const r = await raw([
        head({ method: "POST", path: "/v1/query", length: 8 * 1024 * 1024 }),
        Buffer.alloc(1024, 0x20),
      ]);
      expect(r.closed).toBe(true);
      expect(r.text.match(/HTTP\/1\.1 \d{3}/g)).toEqual(["HTTP/1.1 401"]);
      expect(r.text.toLowerCase()).toContain("connection: close");
    },
    T,
  );

  it(
    "the rest of the body and a next request arriving after the response: that request is not served",
    async () => {
      const next = `GET /v1/connections HTTP/1.1\r\nHost: local\r\nAuthorization: Bearer ${session}\r\n\r\n`;
      // Its response could not be read anyway (this side is ended): what shows it was served is
      // the log, one line a request.
      const before = lines.length;
      const r = await raw([
        head({ method: "POST", path: "/v1/query", length: 4 }),
        "{}",
        200,
        "  ",
        next,
      ]);
      expect(r.closed).toBe(true);
      expect(r.text.match(/HTTP\/1\.1 \d{3}/g)).toEqual(["HTTP/1.1 401"]);
      expect(lines.slice(before).filter((l) => l.includes(" request "))).toEqual([
        expect.stringContaining("status=401"),
      ]);
    },
    T,
  );

  it(
    "a route of a later version with a body still coming: 501 and closed",
    async () => {
      const r = await raw([
        head({ method: "POST", path: "/v1/claims", token: session, length: 8 * 1024 * 1024 }),
        "{",
      ]);
      expect(r.closed).toBe(true);
      expect(r.text.match(/HTTP\/1\.1 \d{3}/g)).toEqual(["HTTP/1.1 501"]);
    },
    T,
  );
});

describe("query keys of the caller's", () => {
  it("__proto__ and constructor are keys like any other: refused as unknown", async () => {
    for (const k of ["__proto__", "constructor"]) {
      const r = await http({ method: "GET", path: `/v1/connections?${k}=x`, token: session });
      expect({
        k,
        status: r.status,
        param: (JSON.parse(r.body) as { error: { param: string } }).error.param,
      }).toEqual({
        k,
        status: 400,
        param: k,
      });
    }
  });
});

describe("writes by source key over HTTP (04-write-and-read «Writing by external key»; 05 §6)", () => {
  // A connector's table: timeless, keyed by (origin, external_id).
  const SYNCED = {
    ...LEDGER,
    slot: "synced",
    tables: [
      {
        name: "rides",
        kind: "base",
        description: "rides from an app",
        time: { type: "none" },
        external_key: ["origin", "external_id"],
        fields: [
          { name: "origin", type: "text", description: "the app" },
          { name: "external_id", type: "text", description: "its ID there" },
          { name: "fare", type: "integer", description: "how much" },
        ],
      },
    ],
  };
  type Receipt = {
    seq?: number;
    replayed?: true;
    ops: Record<string, unknown>[];
    external_key_summary?: Record<string, number>;
    warnings?: { code: string }[];
  };
  const post = async (ops: unknown[], key?: string) => {
    const r = await http({
      method: "POST",
      path: "/v1/writes",
      token: session,
      ...(key !== undefined ? { headers: { "idempotency-key": key } } : {}),
      body: JSON.stringify({ sv: 1, ops }),
    });
    return { status: r.status, body: JSON.parse(r.body) as Receipt & { error?: R } };
  };
  type R = Record<string, unknown>;
  const byKey = (id: string, fare: number) => ({
    intent: "update",
    table: "synced.rides",
    external_key: { origin: "app", external_id: id },
    set: { fare },
  });
  const op = (r: { body: Receipt }) => r.body.ops[0] as R;
  const target = (r: { body: Receipt }) => op(r)["target"] as { row: string };

  it(
    "created, unchanged (nothing appended), updated; a local change kept as a candidate; a revoked row skipped",
    async () => {
      const made = await http({
        method: "POST",
        path: "/v1/drafts",
        token: session,
        body: JSON.stringify({ document: SYNCED }),
      });
      expect(made.status).toBe(200);

      const created = await post([byKey("k-1", 10)]);
      expect([created.status, op(created)["outcome"]]).toEqual([200, "created"]);
      expect(created.body.external_key_summary).toMatchObject({ created: 1, unchanged: 0 });
      const row = target(created).row;

      const same = await post([byKey("k-1", 10)]);
      expect([same.status, op(same)["outcome"], same.body.seq]).toEqual([
        200,
        "unchanged",
        undefined,
      ]);

      const updated = await post([byKey("k-1", 12)]);
      expect([op(updated)["outcome"], target(updated).row]).toEqual(["updated", row]);

      // The user changes the fare here; the source changes it too: not overwritten.
      const local = await post([
        {
          intent: "update",
          table: "synced.rides",
          row,
          ver: op(updated)["ver"],
          set: { fare: 15 },
        },
      ]);
      expect(local.status).toBe(200);
      const pending = await post([byKey("k-1", 13)]);
      expect([pending.body.ops[0]?.["outcome"], (pending.body as unknown as R)["status"]]).toEqual([
        "pending",
        "pending",
      ]);

      // Revoked by the user: a sync of the same record is skipped, not written back.
      const revoked = await post([
        { intent: "revoke", table: "synced.rides", row, ver: op(pending)["ver"] },
      ]);
      expect(revoked.status).toBe(200);
      const skipped = await post([byKey("k-1", 14)]);
      expect(op(skipped)).toMatchObject({
        outcome: "skipped",
        skip_reason: "revoked",
        revoked_by: revoked.body.seq,
      });
      expect(skipped.body.warnings?.map((w) => w.code)).toContain("external_key_skipped");
    },
    T,
  );

  it(
    "a key added to a row written by hand, then hit by a sync; a key transferred from a revoked row; a replay gives an op that entered no event by its index",
    async () => {
      const hand = await post([{ intent: "insert", table: "synced.rides", set: { fare: 20 } }]);
      const row = target(hand).row;
      const added = await post([
        {
          intent: "update",
          table: "synced.rides",
          row,
          ver: op(hand)["ver"],
          external_key: { origin: "app", external_id: "k-2" },
        },
      ]);
      expect(added.status).toBe(200);
      const hit = await post([byKey("k-2", 21)]);
      expect([op(hit)["outcome"], target(hit).row]).toEqual(["updated", row]);

      // k-1 is held by the row revoked above, created with it: added to another row, transferred;
      // a sync of k-1 hits that row now.
      const other = await post([{ intent: "insert", table: "synced.rides", set: { fare: 30 } }]);
      const transfer = await post([
        {
          intent: "update",
          table: "synced.rides",
          row: target(other).row,
          ver: op(other)["ver"],
          external_key: { origin: "app", external_id: "k-1" },
        },
      ]);
      expect([
        transfer.status,
        (target(transfer) as Record<string, unknown>)["external_key"],
      ]).toEqual([200, { origin: "app", external_id: "k-1" }]);
      const moved = await post([byKey("k-1", 31)]);
      expect([op(moved)["outcome"], target(moved).row]).toEqual(["updated", target(other).row]);

      // One op by key unchanged, one ordinary: sent twice with one key, the second a replay.
      const ops = [
        byKey("k-2", 21),
        { intent: "insert", table: "synced.rides", set: { fare: 40 } },
      ];
      const first = await post(ops, "sync-and-note");
      const again = await post(ops, "sync-and-note");
      expect(first.body.ops[0]?.["outcome"]).toBe("unchanged");
      expect(again.body.replayed).toBe(true);
      expect(again.body.ops[0]).toEqual({ op_index: 0 });
      expect(again.body.ops[1]?.["target"]).toEqual(first.body.ops[1]?.["target"]);
    },
    T,
  );
});

describe("the log", () => {
  it("one line a request with its route and status; no token, header value, path part or body", () => {
    const requests = lines.filter((l) => l.includes(" request "));
    expect(requests.length).toBeGreaterThan(20);
    for (const l of requests) expect(l).toMatch(/ method=\w+ route=\w+ status=\d{3} ms=\d+$/);
    const all = lines.join("\n");
    expect(all).not.toMatch(/(slt|sls)_[A-Za-z0-9_-]{8}/);
    for (const secret of [
      "Bearer",
      "tea",
      "bus",
      "weekly-review",
      "tea-1",
      "ledger.expenses",
      "pi_1111",
    ]) {
      expect({ secret, found: all.includes(secret) }).toEqual({ secret, found: false });
    }
  });
});
