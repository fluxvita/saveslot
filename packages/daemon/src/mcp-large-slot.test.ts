// A slot whose schema document is past slot_definition's result over MCP (05-surfaces «Result
// budget»; 03-data-model/07 «Schema document format»): seventy-odd linked tables, made as a version
// without the rule on a document's size did. An agent with MCP alone, given `too_large` for the
// document, adds a table on the document the refusal gives without its tables, with slot_change:
// the new table is added, and the slot's other tables and its description stay as they were.
// Fictional names.

import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { httpDriver, httpRequest } from "./http-driver.fixture.ts";
import { mcpClient, observer, textOnly } from "./mcp-driver.fixture.ts";
import { LINKED_PROVIDER_NAME } from "./server-linked-provider.ts";
import { type RunningService, runService } from "./service.ts";

/** The rule off, to make a slot past the budget as a version without it did. */
const rule = vi.hoisted(() => ({ off: false }));
vi.mock("../../kernel/src/ops/schema-document-budget.ts", async (original) => {
  const real = await original<typeof import("../../kernel/src/ops/schema-document-budget.ts")>();
  return {
    ...real,
    refuseTooLargeDocument: async (
      ...a: Parameters<typeof real.refuseTooLargeDocument>
    ): Promise<void> => {
      if (!rule.off) await real.refuseTooLargeDocument(...a);
    },
  };
});

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const KEY = "large-slot-provider-key";
/** The result budget over MCP, in bytes (05 §3; contract-core RESULT_BUDGET). */
const RESULT_BUDGET = 36_000;
const LINKED = 75;
const DESCRIPTION = "what the watch measures, one slot for all of it";

const root = mkdtempSync(join(tmpdir(), "saveslot-mcp-large-slot-"));
const home = join(root, "home");
let session = "";
let token = "";
let service: RunningService | undefined;
let provider: Server | undefined;
const obs = observer();
const http = httpDriver(() => home);

/** A linked table of about six hundred bytes in the document. */
const linked = (i: number) => ({
  name: `watch_${i}`,
  kind: "linked",
  description: `readings ${i} from the watch `.padEnd(480, "r"),
  link: { provider: LINKED_PROVIDER_NAME, target: `watch/t${i}` },
});

/** A provider that resolves every target to one event table. */
async function startProvider(): Promise<string> {
  provider = createServer((req, res) => {
    const send = (status: number, body?: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    req.resume();
    req.on("end", () => {
      if (req.headers.authorization !== `Bearer ${KEY}`) return send(401);
      if (req.method === "GET" && req.url === "/capabilities")
        return send(200, { interface_versions: [1], calls: ["resolve", "channels"] });
      if (req.method === "POST" && req.url === "/resolve")
        return send(200, {
          outcome: "resolved",
          resolution: {
            fields: [{ name: "at", type: "zoned_datetime", description: "when it was measured" }],
            time: { type: "event", field: "at" },
            structure_version: "1",
          },
        });
      return send(404);
    });
  });
  await new Promise<void>((r) => provider?.listen(0, "127.0.0.1", () => r()));
  return `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
}

beforeAll(async () => {
  await initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: "2026-11-01T00:00:00.000Z",
  });
  session = readFileSync(sessionFile(home), "utf8").trim();
  const keyFile = join(root, "key");
  writeFileSync(keyFile, `${KEY}\n`, { mode: 0o600 });
  chmodSync(keyFile, 0o600);
  service = await runService({
    home,
    version: "t",
    signals: false,
    log: () => {},
    onToolResult: obs.onToolResult,
    evalClock: "2026-12-07T11:00:00+08:00",
    evalLinked: { url: await startProvider(), keyFile },
  });
  expect(service.state).toBe("ready");
  token = (
    (await http(session, "connections.issue", {
      name: "Agent A",
      scopes: ["saveslot.read", "saveslot.write", "saveslot.schema"],
    } as never)) as { result: { token: string } }
  ).result.token;
});

afterAll(async () => {
  await service?.stop();
  await new Promise<void>((r) => (provider ? provider.close(() => r()) : r()));
  rmSync(root, { recursive: true, force: true });
});

/** The slot's whole document, over HTTP (`GET /v1/slots/{slot}/schema`). */
async function documentNow(): Promise<Any> {
  const r = await httpRequest(home, {
    method: "GET",
    path: "/v1/slots/watch/schema",
    token: session,
  });
  expect(r.status, r.body).toBe(200);
  return (JSON.parse(r.body) as Any).document;
}

/** The JSON blocks of a text, each inside its own boundary (05 §5). */
const blocks = (text: string): Any[] =>
  [...text.matchAll(/<untrusted-data-([0-9a-f]+)>\n([\s\S]*?)\n<\/untrusted-data-\1>/g)].map((m) =>
    JSON.parse(m[2] as string),
  );

describe("a slot past slot_definition's budget, over MCP alone", () => {
  it("adds a table on the document too_large gives without its tables; the other tables and the description stay", async () => {
    const client = await mcpClient(home, token, "legacy");
    try {
      rule.off = true;
      try {
        const made = (await client.callTool({
          name: "slot_create",
          arguments: {
            document: {
              slot: "watch",
              base_version: null,
              timezone: "Asia/Shanghai",
              description: DESCRIPTION,
              tables: Array.from({ length: LINKED }, (_, i) => linked(i)),
            },
          },
        })) as Any;
        expect(made.isError ?? false, textOnly(made)).toBe(false);
      } finally {
        rule.off = false;
      }
      const before = await documentNow();
      expect(before.tables).toHaveLength(LINKED);
      expect(JSON.stringify(before).length).toBeGreaterThan(RESULT_BUDGET);

      // The document does not fit: the refusal gives it without its tables.
      const refused = (await client.callTool({
        name: "slot_definition",
        arguments: { slot: "watch" },
      })) as Any;
      expect(refused.isError).toBe(true);
      const text = textOnly(refused);
      expect(text).toContain("Refused: too_large");
      expect(text).toContain("listing only the tables to create, and give it to slot_change");
      const heads = blocks(text);
      expect(heads).toHaveLength(1);
      const head = heads[0];
      expect(head).toEqual({
        slot: "watch",
        base_version: before.base_version,
        timezone: "Asia/Shanghai",
        description: DESCRIPTION,
      });

      // As the text says: tables on it, only the new one, to slot_change.
      const changed = (await client.callTool({
        name: "slot_change",
        arguments: {
          document: {
            ...head,
            tables: [
              {
                name: "meals",
                kind: "base",
                description: "one row per meal",
                time: { type: "event", field: "date" },
                fields: [
                  { name: "date", type: "date", required: true, description: "the day" },
                  { name: "what", type: "text", required: true, description: "what was eaten" },
                ],
              },
            ],
          },
        },
      })) as Any;
      expect(changed.isError ?? false, textOnly(changed)).toBe(false);
      expect(obs.last()["changes"].map((c: Any) => c.change)).toEqual(["add_table"]);

      const after = await documentNow();
      expect(after.description).toBe(DESCRIPTION);
      expect(after.tables.map((t: Any) => t.name)).toEqual([
        ...before.tables.map((t: Any) => t.name),
        "meals",
      ]);
      expect(after.tables.slice(0, LINKED)).toEqual(before.tables);
    } finally {
      await client.close();
    }
  });
});
