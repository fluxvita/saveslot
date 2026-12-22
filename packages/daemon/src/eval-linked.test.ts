// An evaluation run's provider of linked tables (02-architecture §11 «What the evals require of the
// implementation»; 06-cli «A provider of linked tables for an eval»): a local service started
// with the test clock and `evalLinked` serves the channels of that provider, and lists
// `channel_list` and `channel_tables`; without it, local mode has no provider. Given without the
// test clock, with an address the server would not take, or with a key it cannot use, the service
// does not start.

import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { serviceCommand } from "./commands.ts";
import { homeTemplate } from "./home-copy.fixture.ts";
import { httpDriver } from "./http-driver.fixture.ts";
import { localRequest } from "./local-request.ts";
import { mcpClient } from "./mcp-driver.fixture.ts";
import { LINKED_PROVIDER_NAME } from "./server-linked-provider.ts";
import { type EvalLinked, evalMarkFile, runService, socketFile } from "./service.ts";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const root = mkdtempSync(join(tmpdir(), "ssd-eval-linked-"));
let n = 0;
const START = "2026-11-10T09:00:00+08:00";
const KEY = "eval-provider-key";

/** A provider that answers the two calls listing needs, to its key only: one connected channel. */
let provider: Server;
let url = "";
const got: string[] = [];
beforeAll(async () => {
  provider = createServer((req, res) => {
    got.push(`${req.method} ${req.url}`);
    const send = (status: number, body?: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    req.resume();
    req.on("end", () => {
      if (req.headers.authorization !== `Bearer ${KEY}`) return send(401);
      if (req.method === "GET" && req.url === "/capabilities")
        return send(200, { interface_versions: [1], calls: ["channels"] });
      if (req.method === "POST" && req.url === "/channels")
        return send(200, {
          outcome: "channels",
          channels: [
            {
              channel: "ch_phone",
              name: "Phone health",
              connected: true,
              last_sync: "2026-11-10T08:00:00+08:00",
              tables: ["sleep", "resting_heart_rate"],
            },
          ],
        });
      return send(404);
    });
  });
  await new Promise<void>((r) => provider.listen(0, "127.0.0.1", () => r()));
  url = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => provider.close(() => r()));
  rmSync(root, { recursive: true, force: true });
});

const template = homeTemplate(join(root, "template"), (home) =>
  initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: "2026-11-01T00:00:00.000Z",
  }),
);
async function newHome(): Promise<{ home: string; session: string }> {
  const home = await template.copy(join(root, String(n++)));
  return { home, session: readFileSync(sessionFile(home), "utf8").trim() };
}

/** A key file as the server's secret files are: the owner's alone. */
function keyFile(content = `${KEY}\n`): string {
  const f = join(root, `key-${n++}`);
  writeFileSync(f, content, { mode: 0o600 });
  chmodSync(f, 0o600);
  return f;
}

const run = (home: string, o: { evalClock?: string; evalLinked?: EvalLinked }) =>
  runService({ home, version: "t", signals: false, readsFlushMs: 50, log: () => {}, ...o });

/** The tool names a connection with every slot in range is listed, and its `channel_list` text. */
async function seen(home: string, session: string): Promise<{ tools: string[]; text?: string }> {
  const call = httpDriver(() => home);
  const token = (
    (await call(session, "connections.issue", {
      name: "Eval A",
      scopes: ["saveslot.read", "saveslot.write", "saveslot.schema"],
    } as never)) as { result: { token: string } }
  ).result.token;
  const client = await mcpClient(home, token, "legacy");
  try {
    const tools = (await client.listTools()).tools.map((t) => t.name);
    if (!tools.includes("channel_list")) return { tools };
    const r = (await client.callTool({ name: "channel_list", arguments: {} })) as {
      content: { type: string; text: string }[];
    };
    return { tools, text: r.content.map((c) => c.text).join("\n") };
  } finally {
    await client.close();
  }
}

describe("an evaluation run's provider of linked tables", () => {
  it("lists the channel tools, and channel_list gives the provider's channels", async () => {
    const { home, session } = await newHome();
    const s = await run(home, { evalClock: START, evalLinked: { url, keyFile: keyFile() } });
    try {
      expect(s.state).toBe("ready");
      const r = await seen(home, session);
      expect(r.tools).toEqual(expect.arrayContaining(["channel_list", "channel_tables"]));
      expect(r.text).toContain("Phone health");
      expect(got).toContain("POST /channels");
    } finally {
      await s.stop();
    }
  });

  it("is not there without it: local mode has no provider, the channel tools are not listed", async () => {
    const { home, session } = await newHome();
    const s = await run(home, { evalClock: START });
    try {
      const r = await seen(home, session);
      expect(r.tools).not.toContain("channel_list");
      expect(r.tools).not.toContain("channel_tables");
    } finally {
      await s.stop();
    }
  });

  it("refuses the start without the test clock, or at an address the server would not take, and leaves no mark", async () => {
    for (const o of [
      { evalLinked: { url, keyFile: keyFile() } },
      { evalClock: START, evalLinked: { url: "ftp://127.0.0.1/", keyFile: keyFile() } },
      { evalClock: START, evalLinked: { url: `${url}/?q=1`, keyFile: keyFile() } },
    ]) {
      const { home } = await newHome();
      const s = await run(home, o);
      expect([s.state, s.reason]).toEqual(["failed", "eval_linked_invalid"]);
      expect(existsSync(evalMarkFile(home))).toBe(false);
    }
  });

  it("refuses the start with a key it cannot use: no file, an empty one, one open to others", async () => {
    const open = keyFile();
    chmodSync(open, 0o644);
    for (const f of [join(root, "no-such-key"), keyFile(""), open]) {
      const { home } = await newHome();
      const s = await run(home, { evalClock: START, evalLinked: { url, keyFile: f } });
      expect([s.state, s.reason]).toEqual(["failed", "eval_linked_refused"]);
      expect(existsSync(evalMarkFile(home))).toBe(false);
    }
  });

  it("saveslot start takes both options together, with --eval-clock, at an http(s) address", async () => {
    const { home } = await newHome();
    const k = keyFile();
    for (const [args, says] of [
      [["--eval-linked-provider", url], "go together"],
      [["--eval-linked-key-file", k], "go together"],
      [["--eval-linked-provider", url, "--eval-linked-key-file", k], "give --eval-clock"],
      [
        ["--eval-clock", START, "--eval-linked-provider", "not a url", "--eval-linked-key-file", k],
        "not a URL",
      ],
    ] as const) {
      const err: string[] = [];
      expect(
        await serviceCommand("start", ["--home", home, ...args], {
          out: () => {},
          err: (l) => err.push(l),
        }),
      ).toBe(2);
      expect(err.join("\n")).toContain(says);
    }
    expect(existsSync(evalMarkFile(home))).toBe(false);
  });
});

// `POST /v1/query` with `valid_at` on a linked event table (04-contract «Time parameters»; 05-surfaces
// §14): refused as on a base event table, before the provider is asked, with the day holding the
// moment in the slot's time zone as `valid_during`.
describe("valid_at on a linked event table, over HTTP", () => {
  it("400 invalid_argument (event_table_valid_at), the example the day's valid_during; the provider not asked to read", async () => {
    // A provider that resolves one event table, sleep, and counts what it is asked to read.
    const reads: string[] = [];
    const sleepy = createServer((req, res) => {
      const send = (status: number, body?: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(body === undefined ? undefined : JSON.stringify(body));
      };
      req.resume();
      req.on("end", () => {
        if (req.headers.authorization !== `Bearer ${KEY}`) return send(401);
        if (req.method === "GET" && req.url === "/capabilities")
          return send(200, { interface_versions: [1], calls: ["resolve", "read", "channels"] });
        if (req.method === "POST" && req.url === "/resolve")
          return send(200, {
            outcome: "resolved",
            resolution: {
              fields: [
                { name: "start_at", type: "zoned_datetime", description: "when the night began" },
                { name: "minutes", type: "integer", description: "how long it lasted" },
              ],
              time: { type: "event", field: "start_at" },
              structure_version: "1",
              default_window_hours: 336,
            },
          });
        if (req.method === "POST" && req.url === "/read") {
          reads.push("read");
          return send(200, { outcome: "rows", rows: [] });
        }
        return send(404);
      });
    });
    await new Promise<void>((r) => sleepy.listen(0, "127.0.0.1", () => r()));
    const fake = {
      url: `http://127.0.0.1:${(sleepy.address() as AddressInfo).port}`,
      close: () => new Promise<void>((r) => sleepy.close(() => r())),
    };
    const { home, session } = await newHome();
    const s = await run(home, {
      evalClock: "2026-12-07T11:00:00+08:00",
      evalLinked: { url: fake.url, keyFile: keyFile() },
    });
    try {
      expect(s.state).toBe("ready");
      const call = httpDriver(() => home);
      const drafted = (await call(
        session,
        "schema_draft" as never,
        {
          document: {
            slot: "health",
            base_version: null,
            timezone: "Asia/Shanghai",
            tables: [
              {
                name: "sleep",
                kind: "linked",
                description: "nights from the watch",
                link: { provider: LINKED_PROVIDER_NAME, target: "watch/sleep" },
              },
            ],
          },
        } as never,
      )) as { result?: unknown; error?: unknown };
      expect(drafted.error).toBeUndefined();
      const a = await localRequest({
        socketPath: socketFile(home),
        method: "POST",
        path: "/v1/query",
        headers: {
          authorization: `Bearer ${session}`,
          accept: "application/json",
          "content-type": "application/json",
        },
        body: Buffer.from(
          JSON.stringify({ table: "health.sleep", valid_at: "2026-06-05T16:00:00Z" }),
        ),
        timeoutMs: 10_000,
      });
      const body = JSON.parse(a.body.toString("utf8")) as { error: Record<string, unknown> };
      expect([a.status, body.error["code"], body.error["reason"], body.error["param"]]).toEqual([
        400,
        "invalid_argument",
        "event_table_valid_at",
        "valid_at",
      ]);
      // The day holding the moment in the slot's zone (the 6th in Asia/Shanghai), not in UTC.
      expect(body.error["example"]).toEqual({ valid_during: ["2026-06-06", "2026-06-07"] });
      expect(reads).toEqual([]);
    } finally {
      await s.stop();
      await fake.close();
    }
  });
});
