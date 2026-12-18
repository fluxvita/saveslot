// `activity` over HTTP on the local socket (05-surfaces section 14, "Positions and long polling of
// `activity`"): positions in the query string, the two routes, and the long poll against a running
// service: woken by a write, not by one of its own excluded nor by a transaction that appends
// nothing, its timeout, the local mode's bounds, and the stop answering at once.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { httpDriver, httpRequest, type Reply } from "./http-driver.fixture.ts";
import { type RunningService, runService, socketFile } from "./service.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-http-activity-"));
const home = join(root, "home");
let service: RunningService;
let session = "";

const http = (o: Parameters<typeof httpRequest>[1]) => httpRequest(home, o);
const driver = httpDriver(() => home);
// biome-ignore lint/suspicious/noExplicitAny: answers as the service gives them
type Any = any;
const json = (r: Reply): Any => JSON.parse(r.body);
const get = (path: string) => http({ method: "GET", path, token: session });
const call = (op: string, params: Record<string, unknown>) =>
  driver(session, op as never, params) as Promise<Any>;
/** A position as the query string writes it. */
const at = (p: { seq: number; restore_count: number }) => `${p.seq}:${p.restore_count}`;
const insert = (label: string) =>
  call("write", { sv: 1, ops: [{ intent: "insert", table: "items", set: { label } }] });
/** The end of the feed now, as a position. */
const end = async () => json(await get("/v1/activity?after=end")).next_position;
/** A long poll from `after`, and when it was answered. */
const poll = async (q: string) => {
  const t0 = Date.now();
  const r = await get(`/v1/activity?${q}`);
  return { r, ms: Date.now() - t0 };
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A request on the socket the client then drops; the function returned drops it. */
const abandoned = (path: string) => {
  const req = request({
    socketPath: socketFile(home),
    method: "GET",
    path,
    headers: { authorization: `Bearer ${session}` },
  });
  req.on("error", () => {});
  req.end();
  return () => req.destroy();
};

beforeAll(async () => {
  await initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  session = readFileSync(sessionFile(home), "utf8").trim();
  service = await runService({ home, version: "t", signals: false, log: () => {} });
  expect(service.state).toBe("ready");
  await call("schema_draft", {
    document: {
      slot: "alpha",
      base_version: null,
      timezone: "Asia/Shanghai",
      tables: [
        {
          name: "items",
          kind: "base",
          description: "one row per item",
          time: { type: "none" },
          fields: [{ name: "label", type: "text", description: "what it is" }],
        },
      ],
    },
  });
  await insert("one");
}, T);
afterAll(async () => {
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("activity's routes and positions", () => {
  it(
    "a position is <seq>:<restore_count> or end; another form is malformed; another restore is 410 with current",
    async () => {
      const raw = await get("/v1/activity");
      const all = json(raw);
      expect(all.entries.length).toBeGreaterThan(0);
      const p = all.next_position;
      const after = json(await get(`/v1/activity?after=${at(p)}`));
      expect(after).toMatchObject({ entries: [], has_more: false, next_position: p });
      for (const bad of ["7", "7:", "-1:0", "07:0", "a:b", "1:0:0"]) {
        const r = await get(`/v1/activity?after=${encodeURIComponent(bad)}`);
        expect([bad, r.status, json(r).error.reason, json(r).error.param]).toEqual([
          bad,
          400,
          "malformed",
          "after",
        ]);
      }
      const other = await get(`/v1/activity?after=${p.seq}:3`);
      expect(other.status).toBe(410);
      expect(json(other).error).toMatchObject({
        code: "handle_expired",
        reason: "restored",
        current: { seq: all.head_seq, restore_count: 0 },
      });
      // The mode is the route's.
      expect(json(await get("/v1/activity?mode=tables")).error).toMatchObject({
        reason: "malformed",
        param: "mode",
      });
      // Numbers and a boolean from their text; another text is the operation's to refuse.
      expect(json(await get("/v1/activity?limit=1&order=desc")).entries).toHaveLength(1);
      expect(json(await get("/v1/activity?limit=one")).error).toMatchObject({ param: "limit" });
      expect((await get("/v1/activity?include_principals=true")).status).toBe(200);
    },
    T,
  );

  it(
    "a slot's tables changed after a position, the slot in the path",
    async () => {
      const r = json(await get("/v1/slots/alpha/activity/tables"));
      expect(r.tables.map((t: Any) => t.table)).toEqual(["items"]);
      const p = { seq: r.head_seq, restore_count: r.restore_count };
      expect(json(await get(`/v1/slots/alpha/activity/tables?after=${at(p)}`)).tables).toEqual([]);
      expect((await get("/v1/slots/nowhere/activity/tables")).status).toBe(404);
    },
    T,
  );
});

describe("the long poll", () => {
  it(
    "answered as soon as a write appends, with that write; without one, an empty page at its timeout",
    async () => {
      const p = await end();
      const waiting = poll(`after=${at(p)}&wait_ms=20000`);
      await sleep(200);
      await insert("two");
      const { r, ms } = await waiting;
      expect(r.status).toBe(200);
      expect(json(r).entries.map((e: Any) => e.event_type)).toEqual(["write.head"]);
      expect(json(r).entries[0].seq).toBeGreaterThan(p.seq);
      expect(ms).toBeLessThan(10_000);
      // Nothing comes: the empty page at the timeout, its position the same.
      const q = await end();
      const idle = await poll(`after=${at(q)}&wait_ms=400`);
      expect(json(idle.r)).toMatchObject({ entries: [], has_more: false, next_position: q });
      expect(idle.ms).toBeGreaterThanOrEqual(350);
    },
    T,
  );

  it(
    "not woken by its own write when it excludes itself, nor by a call that appends nothing",
    async () => {
      const p = await end();
      const own = poll(`after=${at(p)}&exclude_actor=self&wait_ms=800`);
      await sleep(150);
      await insert("three");
      const { r, ms } = await own;
      expect(json(r).entries).toEqual([]);
      expect(ms).toBeGreaterThanOrEqual(700);
      // A read (its read records, the last-seen moment) appends nothing.
      const q = await end();
      const quiet = poll(`after=${at(q)}&wait_ms=800`);
      await sleep(150);
      await call("query", { table: "items" });
      await get("/v1/activity?after=end");
      const after = await quiet;
      expect(json(after.r).entries).toEqual([]);
      expect(after.ms).toBeGreaterThanOrEqual(700);
    },
    T,
  );

  it(
    "the local mode's bound: a fifth waiting poll of the user's sessions is 429 busy with Retry-After 1",
    async () => {
      const p = await end();
      const four = [1, 2, 3, 4].map(() => poll(`after=${at(p)}&wait_ms=20000`));
      await sleep(400);
      const fifth = await get(`/v1/activity?after=${at(p)}&wait_ms=20000`);
      expect(fifth.status).toBe(429);
      expect(fifth.headers["retry-after"]).toBe("1");
      expect(json(fifth).error).toMatchObject({
        code: "rate_limited",
        reason: "busy",
        retry_after: 1,
      });
      // A call answered without waiting takes no place.
      expect((await get(`/v1/activity?wait_ms=20000`)).status).toBe(200);
      await insert("four");
      for (const { r } of await Promise.all(four))
        expect(json(r).entries.map((e: Any) => e.event_type)).toEqual(["write.head"]);
    },
    T,
  );

  it(
    "clients gone while they wait give their places back",
    async () => {
      const q = `/v1/activity?after=${at(await end())}&wait_ms=20000`;
      const gone = [1, 2, 3, 4].map(() => abandoned(q));
      await sleep(500);
      expect((await get(q)).status).toBe(429);
      for (const drop of gone) drop();
      await sleep(300);
      const four = [1, 2, 3, 4].map(() => get(q));
      await sleep(500);
      expect((await get(q)).status).toBe(429);
      await insert("six");
      for (const r of await Promise.all(four)) expect(r.status).toBe(200);
    },
    T,
  );

  it(
    "after=end stands for the end at the first read: the write that wakes it is answered, not skipped",
    async () => {
      const waiting = poll("after=end&wait_ms=20000");
      await sleep(200);
      await insert("five");
      const { r, ms } = await waiting;
      expect(json(r).entries.map((e: Any) => e.event_type)).toEqual(["write.head"]);
      expect(ms).toBeLessThan(10_000);
    },
    T,
  );

  it(
    "a connection revoked while it waits: woken, and its read after is 401 with the challenge, as any request's",
    async () => {
      const issued = (await call("connections.issue", { name: "watcher", slots: ["alpha"] }))
        .result;
      const token = issued.token as string;
      const p = json(
        await http({ method: "GET", path: "/v1/activity?after=end", token }),
      ).next_position;
      const t0 = Date.now();
      const waiting = http({
        method: "GET",
        path: `/v1/activity?after=${at(p)}&exclude_actor=self&wait_ms=20000`,
        token,
      });
      await sleep(200);
      await call("connections.revoke", { id: issued.id });
      const r = await waiting;
      expect(r.status).toBe(401);
      expect(r.headers["www-authenticate"]).toMatch(/^Bearer/);
      expect(json(r).error).toMatchObject({ code: "unauthenticated", reason: "revoked" });
      expect(Date.now() - t0).toBeLessThan(10_000);
    },
    T,
  );

  // Last: it stops the service.
  it(
    "the stop answers each waiting poll at once with its last read; wait_ms counts as 0 from then",
    async () => {
      const p = await end();
      const waiting = poll(`after=${at(p)}&wait_ms=30000`);
      await sleep(300);
      const stopped = service.stop();
      const { r, ms } = await waiting;
      expect(r.status).toBe(200);
      expect(json(r)).toMatchObject({ entries: [], next_position: p });
      expect(ms).toBeLessThan(10_000);
      await stopped;
    },
    T,
  );
});
