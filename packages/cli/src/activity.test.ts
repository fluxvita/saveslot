// `saveslot activity list` and `activity tables` (06-cli §4.7) against a stand-in service on a home's
// socket: what each asks, the lines it writes, and `--follow`: one line per entry as it comes,
// NDJSON with `--json`, a position invalidated by a restore ending it with exit code 3, an error
// that can be retried waited out. And `connection list`'s last call of `activity`. Fictional IDs.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run } from "./run.ts";

const TOKEN = `slt_${"A".repeat(43)}`;
const CONN = `ci_${"1".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;

const root = mkdtempSync(join(tmpdir(), "saveslot-cli-activity-"));
const home = join(root, "home");
/** The request URLs, in order. */
const urls: string[] = [];
/** The answers to give, in order; the last one is given again. */
let answers: ((res: ServerResponse) => void)[] = [];
let server: Server;
beforeAll(async () => {
  mkdirSync(join(home, "run"), { recursive: true, mode: 0o700 });
  server = createServer((req: IncomingMessage, res) => {
    urls.push(req.url ?? "");
    req.resume();
    req.on("end", () => {
      const a = answers.length > 1 ? answers.shift() : answers[0];
      a?.(res);
    });
  });
  await new Promise<void>((r) => server.listen(join(home, "run", "saveslot.sock"), r));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  urls.length = 0;
});

const json =
  (status: number, v: unknown, headers: Record<string, string> = {}) =>
  (res: ServerResponse) =>
    res
      .writeHead(status, { "content-type": "application/json", ...headers })
      .end(JSON.stringify(v));

async function cli(argv: string[]) {
  let out = "";
  let err = "";
  const code = await run(
    ["--home", home, ...argv],
    { SAVESLOT_TOKEN: TOKEN },
    {
      out: (s) => {
        out += s;
      },
      err: (s) => {
        err += s;
      },
      stdoutIsTTY: false,
      stderrIsTTY: false,
    },
  );
  return { code, out, err };
}

const entry = (seq: number, o: Record<string, unknown> = {}) => ({
  seq,
  at: "2026-12-18T09:00:00.000Z",
  slot_id: "sl_8VEZWJ3J7BMKMXTV",
  slot: "home",
  actor: { id: CONN, kind: "connection", name: "Laptop · Codex" },
  kind: "write",
  event_type: "write.base",
  tables: [{ table_id: "t1", name: "plans" }],
  ...o,
});
const page = (entries: unknown[], next: number, o: Record<string, unknown> = {}) => ({
  mode: "feed",
  restore_count: 0,
  head_seq: next,
  entries,
  next_position: { seq: next, restore_count: 0 },
  has_more: false,
  ...o,
});
const query = (url: string) => Object.fromEntries(new URL(url, "http://x").searchParams);

describe("activity list", () => {
  it("asks the feed with the options as the query string has them; a line per entry, then where to read on", async () => {
    answers = [json(200, page([entry(13), entry(15, { tables: [], kind: "slot" })], 15))];
    const r = await cli([
      "activity",
      "list",
      "--slot",
      "home",
      "--after",
      "12:0",
      "--order",
      "asc",
      "--exclude-self",
      "--limit",
      "5",
    ]);
    expect(r.code).toBe(0);
    expect(urls[0]?.startsWith("/v1/activity?")).toBe(true);
    expect(query(urls[0] as string)).toEqual({
      slot: "home",
      after: "12:0",
      order: "asc",
      exclude_actor: "self",
      limit: "5",
    });
    const lines = r.out.trimEnd().split("\n");
    // The connection's name is its user's text: inside the boundary.
    expect(
      lines.some((l) =>
        /#13 .*home.*<untrusted-data-[0-9a-f]{16}>Laptop · Codex<\/untrusted-data-/.test(l),
      ),
    ).toBe(true);
    expect(lines.some((l) => /#15 .*\(no table\)/.test(l))).toBe(true);
    expect(lines.at(-1)).toBe("read on with --after 15:0");
  });

  it("reading back (--order desc): where to read on from is --before, as next_position is passed then", async () => {
    answers = [json(200, page([entry(15), entry(13)], 13))];
    const r = await cli(["activity", "list", "--order", "desc", "--before", "16:0"]);
    expect(r.code).toBe(0);
    expect(query(urls[0] as string)).toEqual({ order: "desc", before: "16:0" });
    expect(r.out.trimEnd().split("\n").at(-1)).toBe("read on with --before 13:0");
  });

  it("--json: the contract's result", async () => {
    const p = page([entry(13)], 13);
    answers = [json(200, p)];
    const r = await cli(["activity", "list", "--json"]);
    expect(JSON.parse(r.out)).toEqual(p);
  });

  it("a position not of its form, or an order not asc or desc: a usage error, nothing sent", async () => {
    for (const argv of [
      ["activity", "list", "--after", "12"],
      // Beyond what a number holds exactly.
      ["activity", "list", "--after", "9007199254740993:0"],
      ["activity", "list", "--before", "end"],
      ["activity", "list", "--order", "up"],
      ["activity", "list", "--follow", "--before", "3:0"],
      ["activity", "tables"],
    ]) {
      const r = await cli(argv);
      expect({ argv, code: r.code }).toEqual({ argv, code: 2 });
    }
    expect(urls).toEqual([]);
  });
});

describe("activity tables", () => {
  it("the slot in the path, the position in the query; a line per table, then the end seen", async () => {
    answers = [
      json(200, {
        mode: "tables",
        slot: "home",
        slot_id: "sl_8VEZWJ3J7BMKMXTV",
        restore_count: 0,
        head_seq: 40,
        sv: 3,
        tables: [
          {
            table_id: "t1",
            table: "plans",
            kind: "base",
            last_op: 39,
            last_at: "2026-12-18T09:00:00.000Z",
            last_actor: USER,
          },
        ],
      }),
    ];
    const r = await cli(["activity", "tables", "home", "--after", "12:0"]);
    expect(r.code).toBe(0);
    expect(urls[0]).toBe("/v1/slots/home/activity/tables?after=12%3A0");
    const lines = r.out.trimEnd().split("\n");
    expect(lines[0]).toMatch(/^plans {2}base {2}#39 2026-12-18T09:00:00\.000Z {2}u_2+$/);
    expect(lines.at(-1)).toBe("end seen: 40:0");
  });
});

describe("activity list --follow", () => {
  it("reads on forward with long polls; --json: an NDJSON line per entry with its position, one for a position moved on alone; a restore ends it with exit code 3", async () => {
    answers = [
      json(200, page([entry(13), entry(14)], 14)),
      // An operation this credential does not see: the position moves on, no entry.
      json(200, page([], 16)),
      json(410, {
        error: {
          code: "handle_expired",
          reason: "restored",
          message: "restored",
          current: { seq: 20, restore_count: 1 },
        },
      }),
    ];
    const r = await cli(["activity", "list", "--follow", "--json", "--after", "12:0"]);
    expect(r.code).toBe(3);
    const q = urls.map(query);
    expect(q[0]).toMatchObject({ after: "12:0", order: "asc", wait_ms: "25000" });
    expect(q[1]).toMatchObject({ after: "14:0" });
    expect(q[2]).toMatchObject({ after: "16:0" });
    const lines = r.out
      .trimEnd()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines.map((l) => l.position)).toEqual([
      { seq: 13, restore_count: 0 },
      { seq: 14, restore_count: 0 },
      { seq: 16, restore_count: 0 },
    ]);
    expect(lines[0]).toMatchObject({ seq: 13, kind: "write" });
    expect(lines[2]).toEqual({ position: { seq: 16, restore_count: 0 } });
    // Both restore counts, and where to read on from.
    expect(r.err).toContain("restore count 0");
    expect(r.err).toContain("restore count 1");
    expect(r.err).toContain("--after 20:1");
  });

  it("without --after, from the end; an error that can be retried is waited out and read on from the same position", async () => {
    answers = [
      json(200, page([], 30)),
      // More refusals than the client asks again after (3): the command waits and reads on.
      ...Array.from({ length: 5 }, () =>
        json(
          429,
          { error: { code: "rate_limited", reason: "busy", message: "busy", retry_after: 0 } },
          { "retry-after": "0" },
        ),
      ),
      json(200, page([entry(31)], 31)),
      json(410, {
        error: {
          code: "handle_expired",
          reason: "restored",
          message: "restored",
          current: { seq: 31, restore_count: 1 },
        },
      }),
    ];
    const r = await cli(["activity", "list", "--follow"]);
    expect(r.code).toBe(3);
    const after = urls.map((u) => query(u)["after"]);
    expect(after[0]).toBe("end");
    // The refused read is asked again from the same position.
    expect(after.slice(1)).toEqual(expect.arrayContaining(["30:0", "31:0"]));
    expect(after.filter((x) => x === "30:0").length).toBe(6);
    expect(r.out).toMatch(/#31 /);
  });
});

describe("connection list", () => {
  it("a connection's last use and the moment it last called activity, each only once there is one", async () => {
    const c = (id: string, last?: string, used?: string) => ({
      id,
      name: "Laptop · Codex",
      scopes: ["saveslot.read"],
      via: "connect",
      created_at: "2026-12-01T09:00:00.000Z",
      ...(used !== undefined ? { last_used_at: used } : {}),
      ...(last !== undefined ? { last_activity_at: last } : {}),
    });
    answers = [
      json(200, {
        connections: [
          c(CONN, "2026-12-18T09:30:00.000Z", "2026-12-18T10:15:00.000Z"),
          c(`ci_${"3".repeat(26)}`),
          { ...c(`ci_${"4".repeat(26)}`), issued_via: "recent_login" },
        ],
      }),
    ];
    // A user session's command (06-cli §8.3).
    mkdirSync(join(home, "credentials"), { recursive: true, mode: 0o700 });
    writeFileSync(join(home, "credentials", "session"), `sls_${"S".repeat(43)}`, { mode: 0o600 });
    let out = "";
    const code = await run(
      ["--home", home, "connection", "list"],
      {},
      {
        out: (s) => {
          out += s;
        },
        err: () => {},
        stdoutIsTTY: false,
        stderrIsTTY: false,
      },
    );
    expect(code).toBe(0);
    const lines = out.trimEnd().split("\n");
    expect(lines[1]).toContain(
      "last used 2026-12-18T10:15:00.000Z  last activity 2026-12-18T09:30:00.000Z",
    );
    expect(lines[2]).not.toContain("last activity");
    expect(lines[2]).not.toContain("last used");
    // One the deployer's front end issued with nobody asked again says so; the others do not.
    const recent = "(from your provider's web app, soon after you signed in)";
    expect(lines.map((l) => l.includes(recent))).toEqual([false, false, false, true]);
  });
});

it("--follow --json from the end: the first page's position, though it has no entry", async () => {
  answers = [
    json(200, page([], 40)),
    json(410, {
      error: {
        code: "handle_expired",
        reason: "restored",
        message: "restored",
        current: { seq: 40, restore_count: 1 },
      },
    }),
  ];
  const r = await cli(["activity", "list", "--follow", "--json"]);
  expect(r.code).toBe(3);
  expect(query(urls[0] as string)["after"]).toBe("end");
  expect(
    r.out
      .trimEnd()
      .split("\n")
      .map((l) => JSON.parse(l)),
  ).toEqual([{ position: { seq: 40, restore_count: 0 } }]);
});
