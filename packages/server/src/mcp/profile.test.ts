// The fixed profile (05-surfaces §15 «客户端配置»): a connection whose grant has it is given the same
// instructions whatever its account, slots and scopes, and its tools' input schemas in the subset
// function-calling APIs take; the default profile's are unchanged.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  CallerResolver,
  ClientProfile,
  Principal,
  ServedTenant,
} from "@fluxvita/saveslot-service";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ApiContext } from "../api.ts";
import { type LocalListener, listenLocal } from "../local.ts";
import { fixedInstructions } from "./instructions.ts";
import type { ToolName } from "./names.ts";
import { renderStrict } from "./render.ts";
import { OUTSIDE_SUBSET, subsetSchema } from "./schema-subset.ts";
import { describe as describeTool, TOOLS } from "./tools.ts";

const ALL = new Set(TOOLS.map((t) => t.name));
const golden = (file: string) => `./__golden__/${file}`;

/** Every key of a schema, at any depth, but the names under `properties`. */
function keywords(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) keywords(x, out);
  else if (typeof v === "object" && v !== null) {
    for (const [k, x] of Object.entries(v)) {
      if (k === "properties" && typeof x === "object" && x !== null) {
        for (const p of Object.values(x)) keywords(p, out);
        continue;
      }
      out.add(k);
      if (k === "type" && Array.isArray(x)) out.add("type list");
      keywords(x, out);
    }
  }
  return out;
}

describe("the fixed profile's instructions", () => {
  it("are one text, with no slot and no account in it (golden)", async () => {
    const text = fixedInstructions(ALL);
    // A boundary has a number: none, so no stored text is in it.
    expect(text).not.toMatch(/untrusted-data-[0-9a-f]/);
    expect(text).not.toMatch(/listed below/);
    await expect(text).toMatchFileSnapshot(golden("instructions-fixed.txt"));
  });
});

/** Words that tell the model what to say or ask, or to wait for agreement before a call. */
const DIRECTS =
  /\b(tell|ask) (the user|them)\b|\bonce they agree\b|\bget their agreement\b|\bshow (it to )?them\b|\bnot agreement to it\b/i;

describe("the fixed profile's results", () => {
  const SAMPLES = ["receipts", "reads", "impacts", "schema-drafts"].flatMap((file) =>
    Object.entries(
      JSON.parse(
        readFileSync(new URL(`./${file}.samples.json`, import.meta.url), "utf8"),
      ) as Record<string, { tool: ToolName; result: Record<string, unknown> }>,
    )
      // Results only: some samples are the refusals a tool gave, which are errors.
      .filter(([, s]) => s.tool !== undefined)
      .map(([name, s]) => [`${file}: ${name}`, s] as const),
  );
  const NOW = new Date("2026-11-05T05:00:00Z");

  it("the samples hold sentences that direct the model on the default profile", () => {
    const directing = SAMPLES.filter(([, s]) => DIRECTS.test(renderStrict(s.tool, s.result, NOW)));
    // The scan below would pass on nothing: make sure it has something to catch.
    expect(directing.length).toBeGreaterThan(5);
  });

  it.each(SAMPLES)(
    "%s: states facts and the steps available, telling the model nothing to say",
    (_, s) => {
      for (const scoped of [false, true]) {
        const text = renderStrict(s.tool, s.result, NOW, { scoped, schema: true, fixed: true });
        expect(text).not.toMatch(DIRECTS);
      }
    },
  );

  it("an empty catalog: how a slot is made, not what to do", () => {
    const text = renderStrict("saveslot_catalog", { level: "list", slots: [] }, NOW, {
      scoped: false,
      schema: true,
      fixed: true,
    });
    expect(text).not.toMatch(DIRECTS);
    expect(text).toContain("saveslot_schema_draft");
  });
});

describe("input schemas in the subset", () => {
  it("every tool's: none of the keywords outside it, and no type list", () => {
    for (const t of TOOLS) {
      const found = keywords(subsetSchema(describeTool(t, ALL).inputSchema));
      expect([...found].filter((k) => OUTSIDE_SUBSET.includes(k) || k === "type list")).toEqual([]);
    }
  });

  it("says what it can in the subset's terms", () => {
    expect(
      subsetSchema({
        type: "object",
        additionalProperties: false,
        properties: {
          type: { type: ["string", "null"], description: "a property named type" },
          during: {
            type: "array",
            prefixItems: [{ type: "string" }, { type: ["string", "null"] }],
            minItems: 2,
            maxItems: 2,
          },
          pair: { type: "array", prefixItems: [{ type: "string" }, { type: "integer" }] },
          either: { oneOf: [{ type: "string" }, { type: "object", additionalProperties: false }] },
          fixed: { const: "x", type: "string" },
        },
      }),
    ).toEqual({
      type: "object",
      properties: {
        type: { type: "string", nullable: true, description: "a property named type" },
        during: {
          type: "array",
          items: { type: "string", nullable: true },
          minItems: 2,
          maxItems: 2,
        },
        pair: { type: "array", items: { anyOf: [{ type: "string" }, { type: "integer" }] } },
        either: { anyOf: [{ type: "string" }, { type: "object" }] },
        fixed: { type: "string" },
      },
    });
  });
});

describe("over /mcp, chosen by the caller's profile", () => {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-profile-"));
  const socketPath = join(dir, "s.sock");
  let listener: LocalListener;
  /** A read-only connection that sees one slot: the fixed instructions do not depend on either. */
  const principal: Principal = {
    kind: "connection",
    actor: `ci_${"1".repeat(26)}`,
    scopes: ["saveslot.read"],
    visibility: { kind: "scoped", slots: [{ slot: `sl_${"2".repeat(26)}` }] },
  };
  const callers = (profile?: ClientProfile): CallerResolver => ({
    resolve: async () => ({
      principal,
      tenant: "t_1" as ServedTenant["tenant"],
      ...(profile !== undefined ? { profile } : {}),
      // The fixed profile reads nothing of the tenant for these two methods.
      use: (fn) => fn({} as ServedTenant),
    }),
  });
  let current: CallerResolver = callers("fixed");

  const rpc = (method: string) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const req = request(
        {
          socketPath,
          method: "POST",
          path: "/mcp",
          headers: {
            authorization: "Bearer x",
            accept: "application/json, text/event-stream",
            "content-type": "application/json",
            "mcp-protocol-version": "2025-11-25",
          },
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (c: string) => {
            body += c;
          });
          res.on("end", () => {
            const data = /^data: (.*)$/m.exec(body)?.[1] ?? body;
            resolve((JSON.parse(data) as { result: Record<string, unknown> }).result);
          });
        },
      );
      req.on("error", reject);
      req.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method,
          params:
            method === "initialize"
              ? {
                  protocolVersion: "2025-11-25",
                  capabilities: {},
                  clientInfo: { name: "t", version: "0" },
                }
              : {},
        }),
      );
    });

  beforeAll(async () => {
    listener = await listenLocal({
      socketPath,
      health: () => ({ state: "ready", version: "t", pid: 1, since: "2026-12-03T00:00:00.000Z" }),
      api: {
        ready: () =>
          ({
            callers: { resolve: (a) => current.resolve(a) },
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

  it("the fixed profile: the fixed instructions, and its tools' schemas in the subset", async () => {
    current = callers("fixed");
    const init = await rpc("initialize");
    expect(init["instructions"]).toBe(fixedInstructions(ALL));
    const { tools } = (await rpc("tools/list")) as {
      tools: { name: string; inputSchema: unknown }[];
    };
    // Its own tools only: the profile changes how they are described, not which.
    expect(tools.map((t) => t.name)).toEqual(
      TOOLS.filter((t) => principal.scopes.includes(t.scope)).map((t) => t.name),
    );
    for (const t of tools) {
      expect(
        [...keywords(t.inputSchema)].filter((k) => OUTSIDE_SUBSET.includes(k) || k === "type list"),
      ).toEqual([]);
    }
  });

  it("the default profile: its tools as described for every host", async () => {
    current = callers(undefined);
    const { tools } = (await rpc("tools/list")) as { tools: { name: string }[] };
    const names = new Set(tools.map((t) => t.name as ToolName));
    expect(tools).toEqual(
      TOOLS.filter((t) => principal.scopes.includes(t.scope)).map((t) => describeTool(t, names)),
    );
  });
});
