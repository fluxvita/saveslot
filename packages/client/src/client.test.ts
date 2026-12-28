// Each operation call against a stand-in server: the method, path, query string, headers and body
// it sends, as the service's routes read them (05-surfaces §14).

import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CatalogParams } from "@fluxvita/saveslot-contract";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Client, ClientUsageError, createClient, JsonText } from "./index.ts";

const TOKEN = `sls_${"a".repeat(43)}`;
const PI = "pi_0123456789ABCDEF" as const;
const CI = `ci_${"0".repeat(26)}` as const;

interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: unknown;
  /** The body as it came, not parsed. */
  raw: string;
}

let dir: string;
let server: Server;
let seen: Seen[] = [];
let client: Client;
let socketPath: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "saveslot-client-ops-"));
  socketPath = join(dir, "s.sock");
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      // A task of "hang" is never answered, for the time limit.
      if (req.headers["x-task-id"] === "hang") return;
      const text = Buffer.concat(chunks).toString("utf8");
      seen.push({
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body: text === "" ? undefined : JSON.parse(text),
        raw: text,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  client = createClient({ socketPath, token: TOKEN });
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(dir, { recursive: true, force: true });
});

/** What one call sent. */
async function sent(call: () => Promise<unknown>): Promise<Seen> {
  seen = [];
  await call();
  expect(seen).toHaveLength(1);
  const s = seen[0] as Seen;
  expect(s.headers["authorization"]).toBe(`Bearer ${TOKEN}`);
  return s;
}

const req = (s: Seen) => ({
  method: s.method,
  url: s.url,
  task: s.headers["x-task-id"],
  key: s.headers["idempotency-key"],
  body: s.body,
});

describe("catalog", () => {
  it("list, of one slot, schema, and tables by their routes", async () => {
    expect(req(await sent(() => client.catalog({})))).toEqual({
      method: "GET",
      url: "/v1/slots",
      task: undefined,
      key: undefined,
      body: undefined,
    });
    expect(
      req(
        await sent(() =>
          client.catalog({ level: "list", limit: 5, task: "saveslot-connect-selfcheck" }),
        ),
      ),
    ).toMatchObject({ url: "/v1/slots?limit=5", task: "saveslot-connect-selfcheck" });
    expect(req(await sent(() => client.catalog({ slot: "health" })))).toMatchObject({
      url: "/v1/slots/health",
    });
    expect(
      req(await sent(() => client.catalog({ level: "schema", slot: "health" }))),
    ).toMatchObject({ url: "/v1/slots/health/schema" });
    expect(
      req(await sent(() => client.catalog({ level: "table", tables: ["runs"] }))),
    ).toMatchObject({ url: "/v1/tables/runs" });
    expect(
      req(await sent(() => client.catalog({ level: "table", tables: ["health.runs"] }))),
    ).toMatchObject({ url: "/v1/slots/health/tables/runs" });
    expect(
      req(
        await sent(() =>
          client.catalog({ level: "table", tables: ["health.runs", "health.weekly_mileage"] }),
        ),
      ),
    ).toMatchObject({ url: "/v1/slots/health/tables?tables=runs%2Cweekly_mileage" });
  });

  it("refuses what no route takes, sending nothing", async () => {
    seen = [];
    await expect(client.catalog({ level: "table", tables: ["runs", "budgets"] })).rejects.toThrow(
      /HTTP has no endpoint for this combination/,
    );
    for (const p of [
      { level: "schema" },
      { level: "table", tables: ["runs", "budgets"] },
      { level: "table", tables: ["health.runs", "plan.budgets"] },
      { level: "table", tables: [] },
      { level: "slots" },
      { level: "list", tables: ["health.runs"] },
      { level: "schema", slot: "health", tables: ["health.runs"] },
    ]) {
      await expect(client.catalog(p as CatalogParams)).rejects.toThrow(ClientUsageError);
    }
    expect(seen).toEqual([]);
  });
});

describe("parameters that cannot go on the route as given", () => {
  // Each refused, from the promise, with nothing sent.
  async function refused(call: () => Promise<unknown>, message?: RegExp) {
    seen = [];
    let p: Promise<unknown> | undefined;
    expect(() => {
      p = call();
    }).not.toThrow();
    await expect(p).rejects.toThrow(ClientUsageError);
    if (message !== undefined) await expect(p).rejects.toThrow(message);
    expect(seen).toEqual([]);
  }

  it.each(["", ".", ".."])("a path segment %j", async (s) => {
    await refused(() => client.catalog({ slot: s }));
    await refused(() => client.pending({ id: s as typeof PI }));
    await refused(() =>
      client.resolve({ id: s as typeof PI, decision: "confirm", item_ver: "iv_1" }),
    );
    await refused(() => client.connections.update({ id: s as typeof CI, name: "x" }));
    await refused(() => client.connections.revoke({ id: s as typeof CI }));
    await refused(() => client.catalog({ level: "table", tables: [s] }));
    await refused(() => client.catalog({ level: "table", tables: [`health.${s}`] }));
  });

  it("a lone surrogate, in a path or in a query string", async () => {
    await refused(() => client.catalog({ slot: "a\ud800" }), /lone surrogate/);
    await refused(() => client.pending({ slot: "a\udc00" }), /lone surrogate/);
  });

  it("a body that is no JSON", async () => {
    await refused(() => client.query({ table: "health.runs", limit: 1n } as never), /JSON/);
  });

  it.each([
    ["a task with a control character", { task: "a\tb" }],
    ["a task with a line end", { task: "a\nb" }],
    ["a task with DEL", { task: "a\u007fb" }],
    ["a task with a lone surrogate", { task: "a\ud800b" }],
    ["a task with a space at the start", { task: " t" }],
    ["a task with a space at the end", { task: "t " }],
    ["a task that is no string", { task: 1 }],
    ["an idempotency key with a lone surrogate", { idempotency_key: "\udc00" }],
    ["an idempotency key with a space at the end", { idempotency_key: "k " }],
    ["an idempotency key that is no string", { idempotency_key: 1 }],
  ])("%s", async (_, extra) => {
    await refused(() => client.query({ table: "health.runs", ...extra } as never));
    await refused(() =>
      client.resolve({ id: PI, decision: "confirm", item_ver: "iv_1", ...extra } as never),
    );
  });

  it("a token not of a token's form, nothing sent", async () => {
    for (const token of ["", "a b", "tok\n", "令牌", "x\u007f"]) {
      const bad = createClient({ socketPath, token });
      await refused(() => bad.catalog({}), /token's form/);
    }
  });

  it("connections.revoke with anything besides its id", async () => {
    await refused(
      () => client.connections.revoke({ id: CI, reason: "x" } as never),
      /takes only id, not reason/,
    );
  });

  it("a task with spaces inside is sent as it is", async () => {
    expect(
      req(await sent(() => client.query({ table: "health.runs", task: "tidy the bills" }))),
    ).toMatchObject({ task: "tidy the bills" });
  });

  it("task and idempotency key go as their UTF-8 bytes", async () => {
    // Node gives a header's bytes one character each: taken back as bytes, they are the UTF-8.
    const bytes = (h: string | string[] | undefined) =>
      Buffer.from(h as string, "latin1").toString("utf8");
    for (const [task, key] of [
      ["整理账单", "记一笔·午饭"],
      ["café", "naïve"],
      ["a\u0085b", "😀"],
    ] as const) {
      const s = await sent(() =>
        client.resolve({
          id: PI,
          decision: "confirm",
          item_ver: "iv_1",
          task,
          idempotency_key: key,
        }),
      );
      expect([bytes(s.headers["x-task-id"]), bytes(s.headers["idempotency-key"])]).toEqual([
        task,
        key,
      ]);
    }
  });
});

describe("reads with a body", () => {
  it("query and history post their parameters, task in the header only", async () => {
    expect(
      req(await sent(() => client.query({ table: "health.runs", limit: 3, task: "t-1" }))),
    ).toEqual({
      method: "POST",
      url: "/v1/query",
      task: "t-1",
      key: undefined,
      body: { table: "health.runs", limit: 3 },
    });
    expect(
      req(await sent(() => client.history({ mode: "timeline", table: "health.runs", row: "r_1" }))),
    ).toMatchObject({
      method: "POST",
      url: "/v1/history",
      body: { mode: "timeline", table: "health.runs", row: "r_1" },
    });
  });

  it("sql posts its parameters, task in the header only", async () => {
    const p = { sql: "SELECT count(*) AS n FROM runs WHERE date >= $1", params: ["2026-11-01"] };
    expect(req(await sent(() => client.sql({ ...p, max_rows: 5, task: "t-2" })))).toEqual({
      method: "POST",
      url: "/v1/sql",
      task: "t-2",
      key: undefined,
      body: { ...p, max_rows: 5 },
    });
  });
});

describe("pending and resolve", () => {
  it("lists with a query string, reads one by its path", async () => {
    expect(
      req(await sent(() => client.pending({ slot: "health", status: "all", limit: 10 }))),
    ).toMatchObject({ method: "GET", url: "/v1/pending?slot=health&status=all&limit=10" });
    expect(req(await sent(() => client.pending()))).toMatchObject({ url: "/v1/pending" });
    expect(req(await sent(() => client.pending({ id: PI })))).toMatchObject({
      url: `/v1/pending/${PI}`,
    });
  });

  it("resolve puts the id in the path and the idempotency key in its header", async () => {
    expect(
      req(
        await sent(() =>
          client.resolve({
            id: PI,
            decision: "confirm",
            item_ver: "iv_1",
            idempotency_key: "k-1",
            task: "t-2",
          }),
        ),
      ),
    ).toEqual({
      method: "POST",
      url: `/v1/pending/${PI}/resolution`,
      task: "t-2",
      key: "k-1",
      body: { decision: "confirm", item_ver: "iv_1" },
    });
  });

  it("schema_draft posts the document", async () => {
    expect(
      req(
        await sent(() =>
          client.schemaDraft({ document: { slot: "health" }, idempotency_key: "k-2" }),
        ),
      ),
    ).toEqual({
      method: "POST",
      url: "/v1/drafts",
      task: undefined,
      key: "k-2",
      body: { document: { slot: "health" } },
    });
  });

  it("deletion_preview and delete post to the deletions' routes, the key in its header", async () => {
    expect(
      req(
        await sent(() =>
          client.deletionPreview({ kind: "privacy", sources: ["s_1"], task: "t-3" }),
        ),
      ),
    ).toEqual({
      method: "POST",
      url: "/v1/deletions/preview",
      task: "t-3",
      key: undefined,
      body: { kind: "privacy", sources: ["s_1"] },
    });
    expect(
      req(await sent(() => client.delete({ confirm: "dc_x.y", idempotency_key: "k-3" }))),
    ).toEqual({
      method: "POST",
      url: "/v1/deletions",
      task: undefined,
      key: "k-3",
      body: { confirm: "dc_x.y" },
    });
  });
});

describe("administration", () => {
  it("connections.* and reads.list, log.verify and log.end by their routes", async () => {
    expect(
      req(
        await sent(() =>
          client.connections.issue({ name: "MacBook · Codex", scopes: ["saveslot.read"] }),
        ),
      ),
    ).toMatchObject({
      method: "POST",
      url: "/v1/connections",
      body: { name: "MacBook · Codex", scopes: ["saveslot.read"] },
    });
    expect(
      req(await sent(() => client.connections.list({ include_revoked: true, limit: 50 }))),
    ).toMatchObject({ method: "GET", url: "/v1/connections?include_revoked=true&limit=50" });
    expect(req(await sent(() => client.catalog({ include_profiles: true })))).toMatchObject({
      method: "GET",
      url: "/v1/slots?include_profiles=true",
    });
    expect(req(await sent(() => client.connections.update({ id: CI, name: "renamed" })))).toEqual({
      method: "PATCH",
      url: `/v1/connections/${CI}`,
      task: undefined,
      key: undefined,
      body: { name: "renamed" },
    });
    expect(
      req(await sent(() => client.connections.update({ id: CI, slots: ["health", "ledger"] }))),
    ).toMatchObject({ method: "PATCH", body: { slots: ["health", "ledger"] } });
    expect(
      req(await sent(() => client.connections.update({ id: CI, slots: "all" }))),
    ).toMatchObject({ method: "PATCH", url: `/v1/connections/${CI}`, body: { slots: "all" } });
    expect(req(await sent(() => client.connections.revoke({ id: CI })))).toEqual({
      method: "DELETE",
      url: `/v1/connections/${CI}`,
      task: undefined,
      key: undefined,
      body: undefined,
    });
    expect(
      req(
        await sent(() =>
          client.readsList({ connection: "MacBook · Codex", since: "2026-11-17T00:00:00Z" }),
        ),
      ),
    ).toMatchObject({
      method: "GET",
      url: "/v1/reads?connection=MacBook%20%C2%B7%20Codex&since=2026-11-17T00%3A00%3A00Z",
    });
    expect(req(await sent(() => client.logVerify()))).toMatchObject({
      method: "GET",
      url: "/v1/log/verify",
    });
    expect(req(await sent(() => client.logEnd()))).toMatchObject({
      method: "GET",
      url: "/v1/log/end",
    });
  });

  it("deletions.overdue by its route, before the one taking a deletion's ID", async () => {
    expect(req(await sent(() => client.deletions.overdue()))).toMatchObject({
      method: "GET",
      url: "/v1/deletions/overdue",
    });
  });

  it("slots.setPolicy: PUT on the slot's policy route, the slot's name in the path, no idempotency key", async () => {
    // A name can look like a slot ID; it goes in the path as it is.
    const SL = `sl_${"4".repeat(16)}`;
    expect(
      req(await sent(() => client.slots.setPolicy({ slot: SL, auto_apply: ["add_table"] }))),
    ).toEqual({
      method: "PUT",
      url: `/v1/slots/${SL}/policy`,
      task: undefined,
      key: undefined,
      body: { auto_apply: ["add_table"] },
    });
    expect(
      req(await sent(() => client.slots.setPolicy({ slot: "home", auto_apply: [] }))),
    ).toMatchObject({ method: "PUT", url: "/v1/slots/home/policy", body: { auto_apply: [] } });
  });

  it("percent-encodes what goes in a path, in every call that puts something there", async () => {
    const x = "a/b?c#d %e·";
    const e = encodeURIComponent(x);
    expect(e).toBe("a%2Fb%3Fc%23d%20%25e%C2%B7");
    const id = x as typeof PI & typeof CI;
    const urls = [
      () => client.catalog({ slot: x }),
      () => client.catalog({ level: "schema", slot: x }),
      () => client.catalog({ level: "table", tables: [x] }),
      () => client.catalog({ level: "table", tables: [`${x}.${x}`] }),
      () => client.pending({ id }),
      () => client.resolve({ id, decision: "confirm", item_ver: "iv_1" }),
      () => client.connections.update({ id, name: "n" }),
      () => client.connections.revoke({ id }),
    ];
    const got: string[] = [];
    for (const call of urls) got.push((await sent(call)).url);
    expect(got).toEqual([
      `/v1/slots/${e}`,
      `/v1/slots/${e}/schema`,
      `/v1/tables/${e}`,
      // The first dot splits slot from table; the table keeps the rest.
      `/v1/slots/a%2Fb%3Fc%23d%20%25e%C2%B7/tables/${e}`,
      `/v1/pending/${e}`,
      `/v1/pending/${e}/resolution`,
      `/v1/connections/${e}`,
      `/v1/connections/${e}`,
    ]);
  });
});

describe("options of the client", () => {
  it("catalog table with a slot is refused: the slot goes in the table name", async () => {
    seen = [];
    await expect(
      client.catalog({ level: "table", slot: "health", tables: ["runs"] }),
    ).rejects.toThrow(ClientUsageError);
    expect(seen).toEqual([]);
  });

  it("the time limit is passed down to each request", async () => {
    const quick = createClient({ socketPath, token: TOKEN, timeoutMs: 100 });
    const started = Date.now();
    await expect(quick.query({ table: "health.runs", task: "hang" })).rejects.toMatchObject({
      name: "TransportError",
      code: "broken",
    });
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("artifacts", () => {
  const AR = "ar_0123456789ABCDEF";
  it("each operation's route, query string and body (05-surfaces §14)", async () => {
    const r = async (call: () => Promise<unknown>) => {
      const s = await sent(call);
      return { method: s.method, url: s.url, body: s.body, key: s.headers["idempotency-key"] };
    };
    expect(await r(() => client.artifacts.catalog())).toEqual({
      method: "GET",
      url: "/v1/artifacts/catalog",
      body: undefined,
      key: undefined,
    });
    expect(await r(() => client.artifacts.catalog({ block_type: "kpi" }))).toMatchObject({
      url: "/v1/artifacts/catalog?block_type=kpi",
    });
    expect(await r(() => client.artifacts.list({ slot: "health", limit: 5 }))).toMatchObject({
      method: "GET",
      url: "/v1/artifacts?slot=health&limit=5",
    });
    // Its parameters as `p.<name>`: a choice or a preset as it is, a range as from..to.
    const got = await r(() =>
      client.artifacts.get({
        artifact: AR,
        rev: 2,
        evaluate: true,
        params: {
          unit: "kg & lb",
          period: { preset: "last_30_days" },
          range: { from: "2026-01-01", to: "2026-02-01" },
        },
      }),
    );
    expect(got.method).toBe("GET");
    const url = new URL(got.url, "http://x");
    expect(url.pathname).toBe(`/v1/artifacts/${AR}`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      rev: "2",
      evaluate: "true",
      "p.unit": "kg & lb",
      "p.period": "last_30_days",
      "p.range": "2026-01-01..2026-02-01",
    });
    expect(await r(() => client.artifacts.health({ artifact: AR }))).toMatchObject({
      method: "GET",
      url: `/v1/artifacts/${AR}/health`,
    });
    const [sh, inv] = ["sh_0000000000000001", "in_0000000000000001"];
    const at = `/v1/artifacts/${AR}/shares`;
    for (const [call, method, url, body] of [
      [() => client.artifacts.shares({ id: AR }), "GET", at, undefined],
      [() => client.artifacts.invite({ id: AR }), "POST", at, {}],
      [
        () => client.artifacts.confirmShare({ id: AR, invitation: inv, acceptance: "a" }),
        "POST",
        `${at}/confirm`,
        { invitation: inv, acceptance: "a" },
      ],
      [() => client.artifacts.unshare({ id: AR, share: sh }), "DELETE", `${at}/${sh}`, undefined],
      [
        () => client.artifacts.unshare({ id: AR, invitation: inv }),
        "DELETE",
        `${at}/${inv}`,
        undefined,
      ],
      [() => client.shared.list({ limit: 5 }), "GET", "/v1/shared?limit=5", undefined],
      [
        () => client.shared.evaluate({ share: sh, if_none_match: "e" }),
        "POST",
        `/v1/shared/${sh}/evaluate`,
        { if_none_match: "e" },
      ],
    ] as const)
      expect(await r(call)).toMatchObject({ method, url, ...(body !== undefined ? { body } : {}) });
    expect(
      await r(() => client.artifacts.evaluate({ artifact: AR, if_none_match: "e1" })),
    ).toMatchObject({
      method: "POST",
      url: `/v1/artifacts/${AR}/evaluate`,
      body: { if_none_match: "e1" },
    });
    expect(
      await r(() =>
        client.artifacts.create({
          slot: "health",
          spec: { title: "t" },
          note: "n",
          idempotency_key: "k1",
        }),
      ),
    ).toEqual({
      method: "POST",
      url: "/v1/artifacts",
      body: { slot: "health", spec: { title: "t" }, note: "n" },
      key: "k1",
    });
    expect(
      await r(() => client.artifacts.update({ artifact: AR, base_rev: "3.0", spec: {} })),
    ).toMatchObject({
      method: "PATCH",
      url: `/v1/artifacts/${AR}`,
      body: { base_rev: "3.0", spec: {} },
    });
    expect(
      await r(() => client.artifacts.restore({ artifact: AR, base_rev: "3.0", to_rev: 1 })),
    ).toMatchObject({
      method: "POST",
      url: `/v1/artifacts/${AR}/restore`,
      body: { base_rev: "3.0", to_rev: 1 },
    });
    expect(
      await r(() =>
        client.artifacts.delete({ artifact: AR, base_rev: "3.0", idempotency_key: "k2" }),
      ),
    ).toEqual({
      method: "DELETE",
      url: `/v1/artifacts/${AR}?base_rev=3.0`,
      body: undefined,
      key: "k2",
    });
  });

  it("update, restore and delete take base_rev as given: required by their types, no default", () => {
    // Type checks only (never called): leaving base_rev out does not compile.
    const typed = (c: Client) => {
      // @ts-expect-error base_rev is required
      void c.artifacts.update({ artifact: AR, spec: {} });
      // @ts-expect-error base_rev is required
      void c.artifacts.restore({ artifact: AR, to_rev: 1 });
      // @ts-expect-error base_rev is required
      void c.artifacts.delete({ artifact: AR });
    };
    expect(typeof typed).toBe("function");
  });

  it("delete sends the base_rev it is given, and none of its own", async () => {
    const s = await sent(() => client.artifacts.delete({ artifact: AR, base_rev: "7.2" }));
    expect(new URL(s.url, "http://x").searchParams.getAll("base_rev")).toEqual(["7.2"]);
  });

  it("a Spec as JsonText goes into the body as it is written; one that is no JSON value is refused, nothing sent", async () => {
    const text = '{ "title" : "a\\u0062c",\n  "spec_version": 1 }';
    const s = await sent(() =>
      client.artifacts.create({ slot: "health", spec: new JsonText(text), note: "n" }),
    );
    expect(s.raw).toBe(`{"slot":"health","spec":${text},"note":"n"}`);
    seen = [];
    await expect(
      client.artifacts.update({ artifact: AR, base_rev: "1.0", spec: new JsonText("{nope") }),
    ).rejects.toBeInstanceOf(ClientUsageError);
    expect(seen).toEqual([]);
  });

  it.each([
    ["a value with something after it", '{"a":1} x'],
    ["two values", '{"a":1} {"b":2}'],
    ["a comment", '{"a":1} // note'],
    ["a block comment", '/* note */ {"a":1}'],
    ["a cut value", '{"a":'],
    ["nothing", ""],
    ["a key and a value of the body's own", '1, "slot": "other"'],
  ])("JsonText that is not exactly one JSON value (%s): refused, nothing sent", async (_, text) => {
    seen = [];
    await expect(
      client.artifacts.create({ slot: "health", spec: new JsonText(text) }),
    ).rejects.toBeInstanceOf(ClientUsageError);
    expect(seen).toEqual([]);
  });

  it("JsonText nested as deep as a body may hold it goes; one level deeper is refused, nothing sent (05-surfaces §13)", async () => {
    // `levels` objects one in another: in the body, one level deeper than that.
    const nested = (levels: number) => `${'{"a":'.repeat(levels - 1)}{}${"}".repeat(levels - 1)}`;
    const s = await sent(() =>
      client.artifacts.create({ slot: "health", spec: new JsonText(nested(63)) }),
    );
    expect(s.raw).toBe(`{"slot":"health","spec":${nested(63)}}`);
    seen = [];
    await expect(
      client.artifacts.create({ slot: "health", spec: new JsonText(nested(64)) }),
    ).rejects.toThrow(/nests deeper than 63 levels/);
    expect(seen).toEqual([]);
  });

  it("JsonText with a lone surrogate: refused, nothing sent (stored as written, or not at all)", async () => {
    seen = [];
    await expect(
      client.artifacts.create({
        slot: "health",
        spec: new JsonText(`{"title": "a${String.fromCodePoint(0xd800)}b"}`),
      }),
    ).rejects.toBeInstanceOf(ClientUsageError);
    expect(seen).toEqual([]);
  });

  it("the body spliced is one JSON object, whatever space the text has around it", async () => {
    const s = await sent(() =>
      client.artifacts.create({ slot: "health", spec: new JsonText('\n  {"a": [1, 2]}  \n') }),
    );
    expect(JSON.parse(s.raw)).toEqual({ slot: "health", spec: { a: [1, 2] } });
  });

  it("a JsonText for anything but spec: refused, nothing sent", async () => {
    seen = [];
    await expect(
      client.artifacts.create({ slot: "health", spec: {}, note: new JsonText('"n"') } as never),
    ).rejects.toBeInstanceOf(ClientUsageError);
    expect(seen).toEqual([]);
  });

  it("a JsonText anywhere but the body's top level: refused, never written as {text: …}", async () => {
    seen = [];
    await expect(
      client.artifacts.create({ slot: "health", spec: { inner: new JsonText("{}") } as never }),
    ).rejects.toBeInstanceOf(ClientUsageError);
    await expect(
      client.artifacts.create({
        slot: "health",
        spec: new JsonText("{}"),
        note: [new JsonText("1")] as never,
      }),
    ).rejects.toBeInstanceOf(ClientUsageError);
    expect(seen).toEqual([]);
  });

  it("an ID with a / or a ? in it stays one path segment", async () => {
    const s = await sent(() => client.artifacts.get({ artifact: "../slots?x=1" }));
    expect(s.url).toBe("/v1/artifacts/..%2Fslots%3Fx%3D1");
  });
});
