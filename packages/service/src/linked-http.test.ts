// A provider of linked tables over HTTP (02-architecture §4 «The provider of linked tables»), against a local
// server standing in for one: the key on every request; capabilities asked once and kept 10
// minutes, asked again at once when a call is not known, at most once until they expire, and read
// by a list of what this process knows; the time bound, 5xx, 429 and Retry-After as unreachable; a
// key refused as the deployment's; no redirect followed; an answer read within its size limit and
// by its shape, the provider's text cut; one capabilities request shared by the calls waiting on it.
// Fictional names.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fakeLinkedProvider } from "@fluxvita/saveslot-contract/linked-provider/fake";
import { checkResolution } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HttpLinkedProvider } from "./linked-http.ts";

type Reply = {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
  hang?: boolean;
  /** A body that does not end: 64 KiB chunks until the client goes. */
  endless?: boolean;
};
const CALLER = { principal: `u_${"1".repeat(26)}` as never, kind: "user" as const, allSlots: true };
const TENANT = `tn_${"7".repeat(26)}` as never;
const SLEEP = {
  fields: [
    { name: "start_at", type: "zoned_datetime", description: "when the night began" },
    { name: "minutes", type: "integer", description: "how long" },
  ],
  time: { type: "event", field: "start_at" },
  structure_version: "1",
};

let server: Server;
let base = "";
/** What the provider answers each path with, in turn (the last again once they run out). */
let replies: Record<string, Reply[]> = {};
/** The requests it got: path, authorization, body. */
let got: { path: string; auth: string | undefined; body: unknown }[] = [];

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
    });
    req.on("end", () => {
      const path = (req.url ?? "").replace(/^\//, "");
      got.push({
        path,
        auth: req.headers.authorization,
        body: raw === "" ? undefined : JSON.parse(raw),
      });
      const list = replies[path] ?? [{ status: 404 }];
      const r = (list.length > 1 ? list.shift() : list[0]) as Reply;
      if (r.hang === true) return;
      if (r.endless === true) {
        res.writeHead(200, { "content-type": "application/json" });
        const chunk = `{"outcome":"refused","reason":"${"x".repeat(65_536)}`;
        const more = () => {
          if (res.destroyed) return;
          res.write(chunk, () => setImmediate(more));
        };
        return more();
      }
      res.writeHead(r.status, { "content-type": "application/json", ...(r.headers ?? {}) });
      res.end(
        r.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body),
      );
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((ok) => server.close(ok));
});
beforeEach(() => {
  replies = {};
  got = [];
});

const CAPS: Reply = {
  status: 200,
  body: { interface_versions: [1], calls: ["resolve", "read", "channels", "channel_tables"] },
};
let clock = 0;
const provider = (callMs = 2_000) =>
  new HttpLinkedProvider({ url: base, key: "k-secret", now: () => clock, callMs });
const resolve = (p: HttpLinkedProvider, target = "sleep") =>
  p.resolve({ tenant: TENANT, target, caller: CALLER });

describe("HttpLinkedProvider", () => {
  it("resolves with the key; capabilities asked once and kept, asked again after 10 minutes", async () => {
    clock = 0;
    replies = {
      capabilities: [CAPS],
      resolve: [{ status: 200, body: { outcome: "resolved", resolution: SLEEP } }],
    };
    const p = provider();
    expect(await resolve(p)).toEqual({ outcome: "resolved", resolution: SLEEP });
    expect(await resolve(p)).toMatchObject({ outcome: "resolved" });
    expect(got.map((g) => g.path)).toEqual(["capabilities", "resolve", "resolve"]);
    expect(new Set(got.map((g) => g.auth))).toEqual(new Set(["Bearer k-secret"]));
    expect(got[1]?.body).toEqual({
      tenant: TENANT,
      target: "sleep",
      caller: { principal: CALLER.principal, kind: "user", all_slots: true },
    });
    clock = 600_000;
    await resolve(p);
    expect(got.map((g) => g.path).filter((x) => x === "capabilities")).toHaveLength(2);
  });

  it("not found and refused as the port's; the refusal's reason as given (the kernel cuts it)", async () => {
    replies = {
      capabilities: [CAPS],
      resolve: [
        { status: 200, body: { outcome: "not_found" } },
        { status: 200, body: { outcome: "refused", reason: "withdrawn a minute ago" } },
      ],
    };
    const p = provider();
    expect(await resolve(p)).toEqual({ outcome: "not_found" });
    expect(await resolve(p)).toEqual({ outcome: "refused", reason: "withdrawn a minute ago" });
  });

  it("a call not listed: unsupported, not made; capabilities read by what this process knows", async () => {
    replies = {
      capabilities: [
        { status: 200, body: { interface_versions: [1], calls: ["read", "drop_everything"] } },
      ],
    };
    expect(await resolve(provider())).toEqual({ outcome: "unsupported" });
    expect(got.map((g) => g.path)).toEqual(["capabilities"]);
    // An interface version it does not speak: no call taken.
    got = [];
    replies = {
      capabilities: [{ status: 200, body: { interface_versions: [9], calls: ["resolve"] } }],
    };
    expect(await resolve(provider())).toEqual({ outcome: "unsupported" });
    expect(got.map((g) => g.path)).toEqual(["capabilities"]);
  });

  it("a call the provider says it does not know: asked again at once, once until they expire", async () => {
    clock = 0;
    replies = {
      capabilities: [CAPS, { status: 200, body: { interface_versions: [1], calls: ["read"] } }],
      resolve: [{ status: 404 }],
    };
    const p = provider();
    expect(await resolve(p)).toEqual({ outcome: "unsupported" });
    expect(got.map((g) => g.path)).toEqual(["capabilities", "resolve", "capabilities"]);
    // A provider listing it and still not knowing it: no further asking until they expire.
    got = [];
    replies = { capabilities: [CAPS], resolve: [{ status: 404 }] };
    const q = provider();
    expect(await resolve(q)).toEqual({ outcome: "unsupported" });
    expect(await resolve(q)).toEqual({ outcome: "unsupported" });
    expect(got.map((g) => g.path)).toEqual([
      "capabilities",
      "resolve",
      "capabilities",
      "resolve",
      "resolve",
    ]);
  });

  it("not answered in time, a 5xx or a 429: unreachable, with its Retry-After within 1 s and 1 h, else 30 s", async () => {
    replies = { capabilities: [CAPS], resolve: [{ status: 200, hang: true }] };
    expect(await resolve(provider(200))).toEqual({ outcome: "unreachable", retry_after: 30 });
    replies = {
      capabilities: [CAPS],
      resolve: [
        { status: 503, headers: { "retry-after": "5" } },
        { status: 429, headers: { "retry-after": "99999" } },
        { status: 500 },
      ],
    };
    const p = provider();
    expect(await resolve(p)).toEqual({ outcome: "unreachable", retry_after: 5 });
    expect(await resolve(p)).toEqual({ outcome: "unreachable", retry_after: 3600 });
    expect(await resolve(p)).toEqual({ outcome: "unreachable", retry_after: 30 });
  });

  it("capabilities not reached: unreachable, and not kept", async () => {
    replies = {
      capabilities: [{ status: 503 }, CAPS],
      resolve: [{ status: 200, body: { outcome: "not_found" } }],
    };
    const p = provider();
    expect(await resolve(p)).toEqual({ outcome: "unreachable", retry_after: 30 });
    expect(await resolve(p)).toEqual({ outcome: "not_found" });
  });

  it("the key refused (401, 403): the key_refused answer, never a throw", async () => {
    replies = { capabilities: [{ status: 401 }] };
    expect(await resolve(provider())).toEqual({ outcome: "key_refused" });
    replies = { capabilities: [CAPS], resolve: [{ status: 403 }] };
    expect(await resolve(provider())).toEqual({ outcome: "key_refused" });
  });

  it("a redirect is not followed: answer_shape, nothing sent to where it points", async () => {
    replies = {
      capabilities: [CAPS],
      resolve: [{ status: 307, headers: { location: `${base}elsewhere` } }],
      elsewhere: [{ status: 200, body: { outcome: "resolved", resolution: SLEEP } }],
    };
    expect(await resolve(provider())).toEqual({ outcome: "answer_shape" });
    expect(got.map((g) => g.path)).toEqual(["capabilities", "resolve"]);
  });

  it("an answer over 1 MiB: answer_shape, read no further than the limit", async () => {
    const reason = "x".repeat((1 << 20) - 64);
    const body = { outcome: "refused", reason };
    const at = JSON.stringify(body).length;
    replies = { capabilities: [CAPS], resolve: [{ status: 200, body }] };
    expect(at).toBeLessThanOrEqual(1 << 20);
    expect(await resolve(provider())).toMatchObject({ outcome: "refused" });
    const over = { outcome: "refused", reason: `${reason}${"y".repeat((1 << 20) - at + 1)}` };
    expect(JSON.stringify(over).length).toBe((1 << 20) + 1);
    replies = { capabilities: [CAPS], resolve: [{ status: 200, body: over }] };
    expect(await resolve(provider())).toEqual({ outcome: "answer_shape" });
    // A body that never ends is stopped at the limit, not waited out to the time bound.
    replies = { capabilities: [CAPS], resolve: [{ status: 200, endless: true }] };
    const t0 = Date.now();
    expect(await resolve(provider(30_000))).toEqual({ outcome: "answer_shape" });
    expect(Date.now() - t0).toBeLessThan(10_000);
  });

  it("a name given back to the provider (channel, table, target) over 512 code points: answer_shape, not cut", async () => {
    const long = "c".repeat(513);
    const ok = "c".repeat(512);
    const channel = (c: string) => ({
      outcome: "channels",
      channels: [{ channel: c, name: "Watch", connected: true, tables: ["sleep"] }],
    });
    const table = (target: string) => ({
      outcome: "tables",
      tables: [{ ...SLEEP, table: "sleep", target }],
    });
    const caller = CALLER;
    for (const [reply, expected] of [
      [channel(ok), "channels"],
      [channel(long), "answer_shape"],
      [
        { ...channel(ok), channels: [{ ...channel(ok).channels[0], tables: [long] }] },
        "answer_shape",
      ],
    ] as const) {
      replies = { capabilities: [CAPS], channels: [{ status: 200, body: reply }] };
      expect(await provider().channels({ tenant: TENANT, caller })).toMatchObject({
        outcome: expected,
      });
    }
    for (const [target, expected] of [
      [ok, "tables"],
      [long, "answer_shape"],
    ] as const) {
      replies = { capabilities: [CAPS], channel_tables: [{ status: 200, body: table(target) }] };
      expect(
        await provider().channelTables({ tenant: TENANT, channel: "ch_watch", caller }),
      ).toMatchObject({ outcome: expected });
    }
  });

  it("a channel read as the interface's schemas have it: its tables held to a resolution's rules, its moments with an offset", async () => {
    const caller = CALLER;
    const tables = (t: Record<string, unknown>) => ({
      outcome: "tables",
      tables: [{ ...SLEEP, table: "sleep", target: "watch/sleep", ...t }],
    });
    for (const [reply, expected] of [
      [tables({}), "tables"],
      [tables({ fields: [] }), "answer_shape"],
      [tables({ default_window_hours: 1.5 }), "answer_shape"],
      [tables({ default_window_hours: 0 }), "answer_shape"],
    ] as const) {
      replies = { capabilities: [CAPS], channel_tables: [{ status: 200, body: reply }] };
      expect(
        await provider().channelTables({ tenant: TENANT, channel: "ch_watch", caller }),
      ).toMatchObject({ outcome: expected });
    }
    const channel = (c: Record<string, unknown>) => ({
      outcome: "channels",
      channels: [{ channel: "ch_watch", name: "Watch", connected: true, tables: [], ...c }],
    });
    for (const [reply, expected] of [
      [channel({ last_sync: "2026-12-06T22:45:00+08:00" }), "channels"],
      [channel({ last_sync: "2026-12-06" }), "answer_shape"],
      [channel({ last_sync: "yesterday" }), "answer_shape"],
    ] as const) {
      replies = { capabilities: [CAPS], channels: [{ status: 200, body: reply }] };
      expect(await provider().channels({ tenant: TENANT, caller })).toMatchObject({
        outcome: expected,
      });
    }
  });

  it("catalog: one request for all the targets; each entry read by its shape", async () => {
    const caps = { status: 200, body: { interface_versions: [1], calls: ["catalog"] } };
    const ask = () =>
      provider().catalog({
        tenant: TENANT,
        caller: CALLER,
        targets: [
          { target: "sleep", structure_version: "1" },
          { target: "gone", structure_version: "1" },
        ],
      });
    replies = {
      capabilities: [caps],
      catalog: [
        {
          status: 200,
          body: {
            outcome: "catalog",
            entries: [
              {
                target: "sleep",
                rows: 3,
                earliest: "2026-12-01T23:00:00+08:00",
                latest: "2026-12-03T22:45:00+08:00",
              },
              { target: "gone", unavailable: true },
            ],
          },
        },
      ],
    };
    expect(await ask()).toEqual({
      outcome: "catalog",
      entries: [
        {
          target: "sleep",
          rows: 3,
          earliest: "2026-12-01T23:00:00+08:00",
          latest: "2026-12-03T22:45:00+08:00",
        },
        { target: "gone", unavailable: true },
      ],
    });
    expect(got.find((g) => g.path === "catalog")?.body).toMatchObject({
      targets: [
        { target: "sleep", structure_version: "1" },
        { target: "gone", structure_version: "1" },
      ],
    });
    for (const entry of [
      { target: "sleep", rows: -1 },
      { target: "sleep", rows: 1.5 },
      { target: "sleep", earliest: "yesterday" },
      { target: "gone", unavailable: true, rows: 3 },
      { target: "gone", unavailable: false },
    ]) {
      replies = {
        capabilities: [caps],
        catalog: [{ status: 200, body: { outcome: "catalog", entries: [entry] } }],
      };
      expect(await ask()).toEqual({ outcome: "answer_shape" });
    }
  });

  it("calls at once while capabilities are asked share that one request", async () => {
    replies = {
      capabilities: [CAPS],
      resolve: [{ status: 200, body: { outcome: "not_found" } }],
    };
    const p = provider();
    await Promise.all([resolve(p), resolve(p), resolve(p)]);
    expect(got.filter((g) => g.path === "capabilities")).toHaveLength(1);
  });

  it.each([
    ["not JSON", "<html>"],
    ["an outcome it does not have", { outcome: "maybe" }],
    [
      "a field of a type it does not have",
      {
        outcome: "resolved",
        resolution: { ...SLEEP, fields: [{ name: "x", type: "ref", description: "d" }] },
      },
    ],
    ["a reason that is not text", { outcome: "refused", reason: 7 }],
  ] as const)(
    "an answer not of the interface's shape (%s): the answer_shape answer, never a throw",
    async (_, body) => {
      replies = { capabilities: [CAPS], resolve: [{ status: 200, body }] };
      expect(await resolve(provider())).toEqual({ outcome: "answer_shape" });
    },
  );

  it("a read: the recorded structure version sent; rows, filtered (cut and said), the version not served, or the target gone", async () => {
    const long = "x".repeat(600);
    replies = {
      capabilities: [CAPS],
      read: [
        {
          status: 200,
          body: {
            outcome: "rows",
            rows: [{ minutes: 420 }],
            filtered: [{ from: "2026-12-01T00:00:00+08:00", reason: long }],
          },
        },
        { status: 200, body: { outcome: "structure_unavailable", current_version: "2" } },
        { status: 200, body: { outcome: "target_not_found" } },
        { status: 200, body: { outcome: "rows", rows: [{}, {}, {}] } },
      ],
    };
    const p = provider();
    const ask = () =>
      p.read({
        tenant: TENANT,
        target: "sleep",
        structure_version: "1",
        caller: CALLER,
        range: { from: "2026-11-01" },
        fields: ["minutes"],
        limits: { rows: 2, bytes: 1 << 20 },
      });
    expect(await ask()).toEqual({
      outcome: "rows",
      rows: [{ minutes: 420 }],
      filtered: [
        { from: "2026-12-01T00:00:00+08:00", reason: "x".repeat(512), reason_truncated: true },
      ],
    });
    expect(got.find((g) => g.path === "read")?.body).toMatchObject({ structure_version: "1" });
    expect(await ask()).toEqual({ outcome: "structure_unavailable", current_version: "2" });
    // The target gone at the provider (a channel disconnected).
    expect(await ask()).toEqual({ outcome: "target_not_found" });
    // More rows than asked for: the provider's defect, as the port's answer.
    expect(await ask()).toEqual({ outcome: "answer_shape" });
  });

  it("against the fake provider the conformance kit passes: every call read, its resolution one the kernel compiles", async () => {
    const f = await fakeLinkedProvider();
    try {
      const p = new HttpLinkedProvider({ url: f.url, key: f.key });
      const caller = {
        principal: f.scenario.caller.principal as never,
        kind: "user" as const,
        allSlots: true,
      };
      const tenant = f.scenario.tenant as never;
      const r = await p.resolve({ tenant, target: f.scenario.target, caller });
      if (r.outcome !== "resolved") throw new Error(r.outcome);
      expect(() => checkResolution(r.resolution)).not.toThrow();
      const read = await p.read({
        tenant,
        target: f.scenario.target,
        structure_version: r.resolution.structure_version,
        caller,
        range: f.scenario.range,
        fields: r.resolution.fields.map((x) => x.name),
        limits: { rows: 10, bytes: 1 << 20 },
      });
      expect(read).toMatchObject({ outcome: "rows", filtered: [] });
      if (read.outcome !== "rows") throw new Error(read.outcome);
      expect(read.rows).toHaveLength(3);
      expect(await p.channels({ tenant, caller })).toMatchObject({ outcome: "channels" });
      const tables = await p.channelTables({ tenant, channel: f.scenario.channel, caller });
      expect(tables).toMatchObject({ outcome: "tables", tables: [{ target: f.scenario.target }] });
      expect(await p.channelTables({ tenant, channel: f.scenario.missingChannel, caller })).toEqual(
        { outcome: "not_found" },
      );
    } finally {
      await f.close();
    }
  });
});
