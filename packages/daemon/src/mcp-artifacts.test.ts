// The six Artifact tools over MCP (05-surfaces §1, §2, §6, §8), on the local service's socket:
// listed only to a credential with saveslot.artifact; `spec`, `patch` and `params` taken as JSON
// text, the Spec's text stored as written; each result's text as 05 §6 has it. Fictional data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { httpDriver, httpRequest } from "./http-driver.fixture.ts";
import { type RunningService, runService } from "./service.ts";

const T = 60_000;
const ACCEPT = "application/json, text/event-stream";
const root = mkdtempSync(join(tmpdir(), "saveslot-mcp-artifacts-"));
const home = join(root, "home");
let service: RunningService;
let session = "";
const driver = httpDriver(() => home);
type Loose = ReturnType<typeof JSON.parse>;

/** A Spec: a date range, one query that uses it, one block. */
const SPEC = {
  spec_version: 1,
  title: "Spending by day",
  params: {
    period: {
      kind: "date_range",
      label: "Period",
      default: "last_30_days",
      presets: ["last_7_days"],
    },
  },
  queries: {
    daily: {
      sql: "SELECT date AS day, count(*) AS n FROM expenses WHERE date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1",
      args: [
        { param: "period", part: "from" },
        { param: "period", part: "to" },
      ],
    },
  },
  blocks: [{ id: "trend", type: "chart", query: "daily", kind: "line", x: "day", y: ["n"] }],
};

/** A JSON-RPC request to /mcp with `token`: its status and the answer. */
async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
  const r = await httpRequest(home, {
    method: "POST",
    path: "/mcp",
    token,
    headers: { accept: ACCEPT, "mcp-protocol-version": "2025-11-25" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const data = /^data: (.*)$/m.exec(r.body)?.[1] ?? r.body;
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(data) as Record<string, unknown>;
  } catch {}
  return { status: r.status, headers: r.headers, json };
}

/** A tool's answer: its text, and whether it is an error. */
async function call(token: string, name: string, args: Record<string, unknown>) {
  const r = await rpc(token, "tools/call", { name, arguments: args });
  expect(r.status, JSON.stringify(r.json)).toBe(200);
  const result = r.json["result"] as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0]?.text ?? "", isError: result.isError === true };
}

const listed = async (token: string) =>
  ((await rpc(token, "tools/list")).json["result"] as { tools: { name: string }[] }).tools.map(
    (t) => t.name,
  );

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
  const draft = await driver(session, "schema_draft", {
    document: {
      slot: "ledger",
      base_version: null,
      timezone: "Asia/Shanghai",
      tables: [
        {
          name: "expenses",
          kind: "base",
          description: "one row per expense",
          time: { type: "event", field: "date" },
          fields: [
            { name: "date", type: "date", required: true, description: "the day" },
            { name: "note", type: "text", description: "what for" },
          ],
        },
      ],
    },
  });
  if (!("result" in draft)) throw new Error(JSON.stringify(draft.error));
  const today = new Date().toISOString().slice(0, 10);
  const wrote = await driver(session, "write", {
    sv: 1,
    evidence: [{ kind: "user_message", text: "two coffees today" }],
    ops: [
      { intent: "insert", table: "ledger.expenses", set: { date: today, note: "coffee" } },
      { intent: "insert", table: "ledger.expenses", set: { date: today, note: "coffee" } },
    ],
  });
  if (!("result" in wrote)) throw new Error(JSON.stringify(wrote.error));
}, T);
afterAll(async () => {
  await service?.stop();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("the Artifact tools over MCP", () => {
  it(
    "listed only with saveslot.artifact; called without it, 403 naming that scope (05 §1, §2)",
    async () => {
      expect(await listed(session)).toEqual(
        expect.arrayContaining([
          "artifact_blocks",
          "artifact_list",
          "artifact_get",
          "artifact_create",
          "artifact_update",
          "artifact_delete",
        ]),
      );
      // The command line's default connection: read, write, schema; no saveslot.artifact.
      const issued = await driver(session, "connections.issue", { name: "no-boards" });
      if (!("result" in issued)) throw new Error(JSON.stringify(issued.error));
      const token = String((issued.result as Record<string, unknown>)["token"]);
      expect((await listed(token)).filter((n) => n.startsWith("artifact_"))).toEqual([]);
      // Even a read: the contract's would need only saveslot.read, the tool is not this one's.
      const r = await rpc(token, "tools/call", { name: "artifact_list", arguments: {} });
      expect(r.status).toBe(403);
      expect(String(r.headers["www-authenticate"])).toContain('scope="saveslot.artifact"');
    },
    T,
  );

  it(
    "artifact_blocks: the catalog as saveslot's own text, outside the boundary (05 §6)",
    async () => {
      const all = await call(session, "artifact_blocks", {});
      expect(all.isError).toBe(false);
      expect(all.text).toMatch(
        /^Spec: \{"spec_version": 1, .+\n(?:- .+\n){3}Blocks:\nhero \(scalar\): Page header/,
      );
      expect(all.text).toContain("stats (scalar): 1-4 metric cards");
      expect(all.text).toContain("Writing guidance:");
      expect(all.text).not.toContain("untrusted-data");
      const one = await call(session, "artifact_blocks", { block_type: "stats" });
      expect(one.text).toContain("  JSON Schema: {");
      expect(one.text).toContain('  Example: {"id":"kpis","type":"stats"');
      expect(one.text).not.toContain("untrusted-data");
    },
    T,
  );

  it(
    "a Spec as JSON text: one that is not is invalid_argument naming spec; its text is stored as written (05 §2)",
    async () => {
      const bad = await call(session, "artifact_create", { slot: "ledger", spec: "{not json" });
      expect(bad.isError).toBe(true);
      expect(bad.text).toMatch(
        /\nRefused: invalid_argument \(malformed\) · parameter <untrusted-data-[0-9a-f]{16}>spec</,
      );
      const array = await call(session, "artifact_create", { slot: "ledger", spec: "[]" });
      expect(array.text).toMatch(/\nRefused: invalid_argument \(malformed\)/);
      // JSON.parse keeps the last of two keys; the text as written has both, and a Spec's text
      // with a key twice is not a Spec (01-spec-format §1): refused, as only the text shows.
      const twice = JSON.stringify(SPEC).replace('"title":', '"title": "first", "title":');
      const refused = await call(session, "artifact_create", { slot: "ledger", spec: twice });
      expect(refused.text).toMatch(/\nRefused: validation_failed/);
    },
    T,
  );

  it(
    "JSON text nested deeper than it may be in an HTTP body is refused before it is parsed, naming its parameter (05 §13)",
    async () => {
      // `levels` objects or arrays one in another; over HTTP the value sits a level inside the body.
      const objects = (levels: number) =>
        `${'{"a":'.repeat(levels - 1)}{}${"}".repeat(levels - 1)}`;
      const arrays = (levels: number) => `${"[".repeat(levels)}${"]".repeat(levels)}`;
      for (const [tool, args, param] of [
        ["artifact_create", { slot: "ledger", spec: objects(64) }, "spec"],
        [
          "artifact_update",
          { artifact: "ar_0123456789ABCDEF", base_rev: "1.0", patch: arrays(64) },
          "patch",
        ],
        [
          "artifact_get",
          { artifact: "ar_0123456789ABCDEF", evaluate: true, params: objects(64) },
          "params",
        ],
      ] as const) {
        const r = await call(session, tool, args);
        expect(r.isError, `${tool}: ${r.text}`).toBe(true);
        expect(r.text).toMatch(
          new RegExp(
            `\\nRefused: invalid_argument \\(malformed\\) · parameter <untrusted-data-[0-9a-f]{16}>${param}<`,
          ),
        );
        expect(r.text).toContain("nests deeper than 63 levels");
      }
      // As deep as it may be: not refused for its depth (the Spec is then judged as one).
      const deep = await call(session, "artifact_create", { slot: "ledger", spec: objects(63) });
      expect(deep.text).not.toContain("nests deeper");
    },
    T,
  );

  it(
    "artifact_get with params but no evaluate: refused at params, before the Artifact is read (04-contract §18)",
    async () => {
      for (const args of [
        { artifact: "ar_0123456789ABCDEF", params: '{"period":{"preset":"last_7_days"}}' },
        { artifact: "ar_0123456789ABCDEF", params: '{"period":"today"}', check: true },
        { artifact: "ar_0123456789ABCDEF", params: '{"period":"today"}', evaluate: false },
      ]) {
        const r = await call(session, "artifact_get", args);
        expect(r.isError, r.text).toBe(true);
        expect(r.text).toMatch(
          /\nRefused: invalid_argument \(malformed\) · parameter <untrusted-data-[0-9a-f]{16}>params</,
        );
        expect(r.text).not.toContain("not_found");
      }
      // An empty object gives no parameters: taken as none, so the read goes on (here, to not_found).
      const empty = await call(session, "artifact_get", {
        artifact: "ar_0123456789ABCDEF",
        params: "{}",
      });
      expect(empty.text).toMatch(/\nRefused: not_found/);
    },
    T,
  );

  it(
    "create, get with an evaluation, update by a patch, an outdated base_rev, delete (05 §6)",
    async () => {
      const made = await call(session, "artifact_create", {
        slot: "ledger",
        spec: JSON.stringify(SPEC, null, 2),
      });
      expect(made.isError, made.text).toBe(false);
      expect(made.text).toMatch(
        /Saved, revision 1 \(revision token 1\.0; the next change's base_rev\)/,
      );
      const id = /\b(ar_[0-9A-HJKMNP-TV-Z]{16})\b/.exec(made.text)?.[1] as string;
      expect(id).toBeDefined();
      // Local mode gives no link: where to open it, in its place (13-web-viewer/01-origins §2).
      expect(made.text).toContain(`saveslot open /artifacts/${id}`);
      // Its ID and revision outside the boundary; its title inside.
      expect(made.text).toMatch(
        new RegExp(
          `${id} <untrusted-data-([0-9a-f]{16})>Spending by day</untrusted-data-\\1> · slot ledger \\(sl_`,
        ),
      );

      const list = await call(session, "artifact_list", {});
      expect(list.text).toMatch(/^.*\n1 Artifact\nar_/);

      const got = await call(session, "artifact_get", {
        artifact: id,
        evaluate: true,
        params: '{"period":{"preset":"last_7_days"}}',
        check: true,
      });
      expect(got.isError, got.text).toBe(false);
      expect(got.text).toContain("Revisions, newest first:\n  revision 1 (token 1.0)");
      // The Spec whole, in a boundary of its own lines, JSON as written, its keys in their order.
      const spec =
        /The Spec of revision \d+ \(the current\), as stored[^\n]*\n<untrusted-data-([0-9a-f]{16})>\n(.*)\n<\/untrusted-data-\1>/.exec(
          got.text,
        );
      expect(spec).not.toBeNull();
      expect(Object.keys(JSON.parse(spec?.[2] as string))).toEqual(Object.keys(SPEC));
      expect(got.text).toContain("Health of the current revision: ok");
      expect(got.text).toMatch(
        /Query <untrusted-data-([0-9a-f]{16})>daily<\/untrusted-data-\1>: 1 row\n<untrusted-data-\1>\n"day" \| "n"\n"\d{4}-\d{2}-\d{2}" \| "2"\n<\/untrusted-data-\1>/,
      );

      const badParams = await call(session, "artifact_get", {
        artifact: id,
        evaluate: true,
        params: "x",
      });
      expect(badParams.text).toMatch(
        /\nRefused: invalid_argument \(malformed\) · parameter <untrusted-data-[0-9a-f]{16}>params</,
      );

      const patched = await call(session, "artifact_update", {
        artifact: id,
        base_rev: "1.0",
        patch: JSON.stringify([{ op: "replace", path: "/title", value: "Spending, daily" }]),
      });
      expect(patched.isError, patched.text).toBe(false);
      expect(patched.text).toContain("Saved, revision 2 (revision token 2.0;");

      const outdated = await call(session, "artifact_update", {
        artifact: id,
        base_rev: "1.0",
        spec: JSON.stringify(SPEC),
      });
      expect(outdated.isError).toBe(true);
      expect(outdated.text).toMatch(/\nRefused: artifact_outdated/);
      expect(outdated.text).toContain("Its current revision is 2 (revision token 2.0).");

      const gone = await call(session, "artifact_delete", { artifact: id, base_rev: "2.0" });
      expect(gone.isError, gone.text).toBe(false);
      expect(gone.text).toMatch(/^.*Deleted ar_/s);
      expect(gone.text).toContain(
        "and its 2 revisions. The data in the slot was not touched. This cannot be undone",
      );
      expect((await call(session, "artifact_list", {})).text).toBe("No Artifacts.");
    },
    T,
  );

  it(
    "what MCP does not expose is refused as not a parameter of the tool (05 §2)",
    async () => {
      for (const [name, args] of [
        ["artifact_list", { limit: 5 }],
        ["artifact_create", { slot: "ledger", spec: JSON.stringify(SPEC), note: "x" }],
        [
          "artifact_delete",
          { artifact: "ar_0123456789ABCDEF", base_rev: "1.0", idempotency_key: "k" },
        ],
      ] as const) {
        const r = await call(session, name, args);
        expect(r.isError, name).toBe(true);
        expect(r.text, name).toMatch(/\nRefused: invalid_argument \(malformed\) · parameter/);
      }
    },
    T,
  );
  it(
    "a Spec string shown cut is not taken back cut: partially_shown, in any place; a patch that does not touch it is (05 §3)",
    async () => {
      // A query longer than the 2,000 characters MCP shows of a string (a sql may have 8,000).
      const conds = Array.from({ length: 300 }, (_, k) => `note <> 'n${k}'`).join(" AND ");
      const sql = `SELECT count(*) AS n FROM expenses WHERE ${conds}`;
      expect(sql.length).toBeGreaterThan(5_000);
      const long = {
        ...SPEC,
        params: {},
        queries: { daily: { sql } },
        blocks: [
          { id: "count", type: "stats", query: "daily", items: [{ label: "Notes", column: "n" }] },
          { id: "note", type: "text", body: "Notes other than these." },
        ],
      };
      const made = await call(session, "artifact_create", {
        slot: "ledger",
        spec: JSON.stringify(long),
      });
      expect(made.isError, made.text).toBe(false);
      const id = /\b(ar_[0-9A-HJKMNP-TV-Z]{16})\b/.exec(made.text)?.[1] as string;
      const cut = [...sql].slice(0, 2_000).join("");
      // Handed back whole as it was shown: the query cut, though still a valid statement.
      const back = { ...long, title: "Notes, counted", queries: { daily: { sql: cut } } };
      const whole = await call(session, "artifact_update", {
        artifact: id,
        base_rev: "1.0",
        spec: JSON.stringify(back),
      });
      expect(whole.isError, whole.text).toBe(true);
      expect(whole.text).toMatch(/\nRefused: partially_shown/);
      expect(whole.text).toContain(`is ${sql.length} characters and you were shown the first 2000`);
      // In another place: the cut text moved to another query, the blocks in another order.
      const moved = {
        ...long,
        queries: { other: { sql: cut } },
        blocks: [{ ...long.blocks[1] }, { ...long.blocks[0], query: "other" }],
      };
      const elsewhere = await call(session, "artifact_update", {
        artifact: id,
        base_rev: "1.0",
        spec: JSON.stringify(moved),
      });
      expect(elsewhere.text).toMatch(/\nRefused: partially_shown/);
      // By a patch putting the cut text back: refused too.
      const patchedBack = await call(session, "artifact_update", {
        artifact: id,
        base_rev: "1.0",
        patch: JSON.stringify([{ op: "replace", path: "/queries/daily/sql", value: cut }]),
      });
      expect(patchedBack.text).toMatch(/\nRefused: partially_shown/);
      // A patch that does not touch it: taken, and the query kept whole.
      const ok = await call(session, "artifact_update", {
        artifact: id,
        base_rev: "1.0",
        patch: JSON.stringify([{ op: "replace", path: "/title", value: "Notes, counted" }]),
      });
      expect(ok.isError, ok.text).toBe(false);
      const read = await driver(session, "artifact.get", { artifact: id });
      if (!("result" in read)) throw new Error(JSON.stringify(read.error));
      expect(((read.result as Loose).spec as Loose).queries.daily.sql).toBe(sql);
      // Read: the query shown in part, and said so after the Spec.
      const got = await call(session, "artifact_get", { artifact: id });
      expect(got.text).toContain(
        "Some strings of this Spec are shown in part: do not hand it back whole; change it with a JSON Patch that does not touch them",
      );
    },
    T,
  );

  it(
    "queries written as an array: the refusal shows the shape, and a Spec in the shape shown is saved (#1157)",
    async () => {
      const blocks = [
        { id: "n", type: "stats", query: "by_day", items: [{ label: "N", column: "n" }] },
      ];
      const create = (spec: object) =>
        call(session, "artifact_create", {
          slot: "ledger",
          spec: JSON.stringify({ spec_version: 1, title: "Shape", blocks, ...spec }),
        });
      const bad = await create({ queries: [{ id: "by_day", sql: "SELECT 1 AS n" }] });
      expect(bad.isError).toBe(true);
      expect(bad.text).toContain('"queries" is an object keyed by query name, not an array');
      // The shapes as the catalog prints them, with only what stands for the author's words filled in.
      const all = (await call(session, "artifact_blocks", {})).text;
      const queries = String(/- "queries" .+?array: (\{.+?\}\});/.exec(all)?.[1])
        .replace('"SELECT ..."', '"SELECT 1 AS n"')
        .replace("[...]", "[]");
      const params = /- "params" .+?array: (\{.+?\}\}) or (\{.+\}\});/.exec(all);
      const [range, choice] = [params?.[1] as string, params?.[2] as string];
      for (const p of [
        range,
        choice
          .replace("}, ...]", '}, {"value": "b", "label": "B"}]')
          .replace('"default": "..."', '"default": "b"'),
      ]) {
        const made = await create({ params: JSON.parse(p), queries: JSON.parse(queries) });
        expect(made.isError, made.text).toBe(false);
      }
    },
    T,
  );
});
