// A row a deletion in its grace period affects, over MCP against a running service (03-deletion
// «Cancelling a deletion and the grace period»; 05-surfaces §4): `record_read` marks it, and the text of a
// `record_write` of several rows names the deletion, when it is due, and that it can no longer be
// cancelled, on the op that wrote to the row; cancelling it is then refused. Fictional data.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { LEDGER } from "./contract-suite.fixture.ts";
import { httpDriver } from "./http-driver.fixture.ts";
import { mcpClient } from "./mcp-driver.fixture.ts";
import { type RunningService, runService } from "./service.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-mcp-pending-deletion-"));
const home = join(root, "home");
let session = "";
let service: RunningService | undefined;
const http = httpDriver(() => home);

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const api = async (operation: Parameters<typeof http>[1], params: Record<string, unknown>) => {
  const r = (await http(session, operation, params)) as Any;
  expect(r.error, JSON.stringify(r)).toBeUndefined();
  return r.result;
};
async function text(name: string, args: Record<string, unknown>): Promise<string> {
  const c = await mcpClient(home, session, "legacy");
  try {
    const r = (await c.callTool({ name, arguments: args })) as Any;
    expect(r.isError ?? false, JSON.stringify(r)).toBe(false);
    return r.content.map((x: Any) => x.text ?? "").join("\n");
  } finally {
    await c.close();
  }
}

beforeAll(async () => {
  await initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  });
  session = readFileSync(sessionFile(home), "utf8").trim();
  service = await runService({ home, version: "t", signals: false, log: () => {} });
  await api("schema_draft", { document: LEDGER });
}, T);
afterAll(async () => {
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

it(
  "a write of two rows, one of them affected: the text says it of that op, with the deletion and when it is due",
  async () => {
    const write = (said: string, ...ops: object[]) =>
      api("write", { sv: 1, evidence: [{ kind: "user_message", text: said }], ops });
    const insert = (note: string) => ({
      intent: "insert",
      table: "ledger.expenses",
      set: { date: "2026-11-10", note },
    });
    const made = await write("two expenses", insert("tram"), insert("bus"));
    const [a, b] = made.ops.map((o: Any) => ({ row: o.target.row, ver: o.ver }));
    const later = await write("the bus was a taxi", {
      intent: "correct",
      table: "ledger.expenses",
      ...b,
      set: { note: "taxi" },
    });
    const found = await api("sources", { mode: "find", q: "the bus was a taxi" });
    const source = found.sources[0].id;
    const { confirm } = await api("deletion_preview", { kind: "privacy", sources: [source] });
    const deleted = await api("delete", { confirm });
    const id = deleted.deletion.id;
    const due = deleted.deletion.expires_at ?? deleted.grace_until;
    expect(later.ops).toHaveLength(1);

    const read = await text("record_read", { table: "ledger.expenses" });
    expect(read.split(`a deletion in its grace period (${id})`)).toHaveLength(2);

    const now = (await api("query", { table: "ledger.expenses" })).rows as Any[];
    const set = (row: string, note: string) => ({
      intent: "correct",
      table: "ledger.expenses",
      row,
      ver: now.find((x) => x.row === row).ver,
      set: { note },
    });
    const wrote = await text("record_write", {
      sv: 1,
      evidence: [{ kind: "user_message", text: "a tram pass, and a ferry" }],
      ops: [set(a.row, "tram pass"), set(b.row, "ferry")],
    });
    const said = wrote.split("\n").filter((l) => l.includes(id));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(
      `a row written to or named as a premise is affected by a deletion in its grace period (${id}, due ${due}): after this write, that deletion can no longer be cancelled`,
    );
    const cancel = (await http(session, "resolve", { id, decision: "cancel" })) as Any;
    expect(cancel.error).toMatchObject({ kind: "ops_after_deletion" });
  },
  T,
);
