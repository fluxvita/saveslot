// The fixed profile (05-surfaces §15 «客户端配置»): a connection whose grant has it is given the same
// `instructions` and the same tool texts whatever the account, its slots and its scopes, and input
// schemas in a function declaration's OpenAPI subset; its tool list is still cut to its scopes.
// Through `/mcp` with stand-in callers whose tenant has no storage: the fixed profile reads no slot
// to make its `instructions`. Golden files show the texts in review.

import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallerResolver, Principal } from "@fluxvita/saveslot-service";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ApiContext } from "../api.ts";
import { type LocalListener, listenLocal } from "../local.ts";
import {
  ALL_TOOLS,
  describeFixed,
  SUBSET_KEYS,
  subsetProblems,
  subsetSchema,
} from "./fixed-profile.ts";
import { fixedInstructions } from "./instructions.ts";
import { INSTRUCTIONS } from "./texts.ts";
import { describe as describeTool, TOOLS, toolsFor } from "./tools.ts";

const EVERY: Principal["scopes"] = [
  "saveslot.read",
  "saveslot.write",
  "saveslot.schema",
  "saveslot.delete",
];

/** Tokens: `fixed-all` every scope and slot; `fixed-read` reading only, two slots of its range. */
const PRINCIPALS: Record<string, Principal> = {
  "fixed-all": {
    kind: "connection",
    actor: `ci_${"1".repeat(26)}`,
    scopes: EVERY,
    visibility: { kind: "all" },
  },
  "fixed-read": {
    kind: "connection",
    actor: `ci_${"2".repeat(26)}`,
    scopes: ["saveslot.read"],
    visibility: { kind: "scoped", slots: [{ slot: `sl_${"3".repeat(26)}` }] },
  },
};

const callers: CallerResolver = {
  async resolve(authorization) {
    const token = /^Bearer (.+)$/.exec(authorization ?? "")?.[1] ?? "";
    const principal = PRINCIPALS[token];
    if (principal === undefined) return { code: "unauthenticated", reason: "invalid" };
    const tenant = `tn_${token === "fixed-all" ? "a" : "b"}` as `tn_${string}`;
    return {
      principal,
      tenant,
      profile: "fixed",
      // No storage: whatever reads the tenant (the slot list) fails the request.
      use: async (fn) =>
        fn({
          tenant,
          store: undefined as never,
          anchor: undefined as never,
          connections: undefined as never,
        }),
    };
  },
};

const dir = mkdtempSync(join(tmpdir(), "saveslot-fixed-"));
const socketPath = join(dir, "s.sock");
let listener: LocalListener;

beforeAll(async () => {
  listener = await listenLocal({
    socketPath,
    health: () => ({ state: "ready", version: "t", pid: 1, since: "2026-12-03T00:00:00.000Z" }),
    api: {
      ready: () =>
        ({
          callers,
          cursors: undefined as never,
          windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
          now: () => "2026-12-03T00:00:00.000Z",
          warn: () => {},
        }) satisfies ApiContext,
      log: () => {},
    },
  });
});

afterAll(async () => {
  await listener.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A JSON-RPC request to `/mcp` with `token`: its `result`. */
function rpc(
  token: string,
  method: string,
  params: unknown = {},
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath,
        method: "POST",
        path: "/mcp",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
        },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8").on("data", (c: string) => {
          body += c;
        });
        res.on("end", () => {
          try {
            // A JSON body, or one event whose data is it.
            const data = body.startsWith("{")
              ? body
              : (body.split("\n").find((l) => l.startsWith("data: ")) ?? "").slice(6);
            const r = JSON.parse(data) as { result?: Record<string, unknown> };
            if (r.result === undefined) reject(new Error(`no result: ${res.statusCode} ${body}`));
            else resolve(r.result);
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on("error", reject);
    req.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
    req.end();
  });
}

const initialize = (token: string) =>
  rpc(token, "initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });

interface Listed {
  readonly name: string;
  readonly inputSchema: unknown;
}

describe("the fixed profile through /mcp", () => {
  it("the same instructions whatever the scopes and the slot range, and no slot read", async () => {
    const all = (await initialize("fixed-all"))["instructions"];
    const read = (await initialize("fixed-read"))["instructions"];
    expect(all).toBe(fixedInstructions(ALL_TOOLS));
    expect(read).toBe(all);
  });

  it("tools/list: cut to the scopes, the same text for a tool in both lists, schemas in the subset", async () => {
    const all = (await rpc("fixed-all", "tools/list"))["tools"] as Listed[];
    const read = (await rpc("fixed-read", "tools/list"))["tools"] as Listed[];
    expect(all.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
    const reading = TOOLS.filter((t) => t.scope === "saveslot.read").map((t) => t.name);
    expect(read.map((t) => t.name)).toEqual(reading);
    for (const t of read) expect(t).toEqual(all.find((x) => x.name === t.name));
    // Every listed schema is one a function declaration's `parameters` takes.
    expect(all.flatMap((t) => subsetProblems(t.inputSchema, t.name))).toEqual([]);
  });
});

describe("the fixed profile's texts", () => {
  it("instructions: nothing of an account, within the limits, the slots seen with the catalog (golden)", async () => {
    const text = fixedInstructions(ALL_TOOLS);
    const points = Array.from(text).length;
    expect(points).toBeLessThanOrEqual(4096);
    const lines = text.split("\n");
    expect(lines[0]).toMatch(/^saveslot is this user's long-term record:/);
    expect(lines[1]).toMatch(/^When to read:/);
    expect(lines[1]).not.toContain("listed below");
    expect(Array.from(lines.slice(0, 2).join("\n")).length).toBeLessThanOrEqual(512);
    expect(lines.at(-1)).toBe(INSTRUCTIONS.fixedSlots);
    expect(text).not.toContain(INSTRUCTIONS.slotsLead);
    // No boundary: nothing of an account goes in, so none is drawn.
    expect(text).not.toMatch(/untrusted-data-[0-9a-f]{32}/);
    await expect(text).toMatchFileSnapshot("./__golden__/instructions-fixed.txt");
  });

  it("tools/list with every scope (golden)", async () => {
    const list = TOOLS.map((t) => describeFixed(t));
    await expect(`${JSON.stringify(list, null, 2)}\n`).toMatchFileSnapshot(
      "./__golden__/tools-list-fixed.txt",
    );
  });

  it("the default profile's schemas are not in the subset: the check would see it", () => {
    const listed = new Set(TOOLS.map((t) => t.name));
    const problems = TOOLS.flatMap((t) =>
      subsetProblems(describeTool(t, listed).inputSchema, t.name),
    );
    expect(problems).toContain("saveslot_catalog/additionalProperties: not in the subset");
    expect(problems.some((p) => p.endsWith("/prefixItems: not in the subset"))).toBe(true);
    expect(problems.some((p) => p.endsWith("/type: not one type"))).toBe(true);
    expect(problems.some((p) => p.endsWith("/oneOf: not in the subset"))).toBe(true);
  });
});

describe("subsetSchema", () => {
  it("a pair with a null second: items of the one type, nullable", () => {
    expect(
      subsetSchema({
        type: "array",
        prefixItems: [{ type: "string" }, { type: ["string", "null"] }],
        minItems: 2,
        maxItems: 2,
      }),
    ).toEqual({
      type: "array",
      items: { type: "string", nullable: true },
      minItems: 2,
      maxItems: 2,
    });
  });

  it("several types: alternatives, nullable when null is one", () => {
    expect(subsetSchema({ type: ["string", "number", "boolean", "null"] })).toEqual({
      anyOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }],
      nullable: true,
    });
  });

  it("oneOf as anyOf, closed objects opened, all the way down", () => {
    expect(
      subsetSchema({
        type: "object",
        properties: {
          at: {
            oneOf: [
              { type: "integer", minimum: 1 },
              {
                type: "object",
                properties: { read: { type: "string" } },
                required: ["read"],
                additionalProperties: false,
              },
            ],
          },
          list: {
            type: "array",
            items: { type: "object", properties: {}, additionalProperties: false },
          },
        },
        additionalProperties: false,
      }),
    ).toEqual({
      type: "object",
      properties: {
        at: {
          anyOf: [
            { type: "integer", minimum: 1 },
            { type: "object", properties: { read: { type: "string" } }, required: ["read"] },
          ],
        },
        list: { type: "array", items: { type: "object", properties: {} } },
      },
    });
  });

  it("the subset's keys are those of a function declaration's schema", () => {
    for (const k of ["additionalProperties", "prefixItems", "oneOf", "const", "$ref"])
      expect(SUBSET_KEYS.has(k)).toBe(false);
  });
});

describe("the default profile is unchanged", () => {
  it("a tool described with no profile is the default's", () => {
    const listed = new Set(toolsFor(PRINCIPALS["fixed-all"] as Principal).map((t) => t.name));
    for (const t of TOOLS)
      expect(describeTool(t, listed, "default")).toEqual(describeTool(t, listed));
  });
});
