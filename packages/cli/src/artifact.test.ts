// The Artifact reads on the command line (06-cli §4, the `saveslot artifact` rows) against a
// stand-in service on a home's socket: the routes asked, the text written, and every text the
// service stores from a caller written inside the boundary, never as the terminal would act on it.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addProfile, writeProfileCredentials } from "@fluxvita/saveslot-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { run } from "./run.ts";
import { TEXTS } from "./texts.ts";

const TOKEN = `slt_${"A".repeat(43)}`;
const AR = "ar_0123456789ABCDEF";
const SL = "sl_8VEZWJ3J7BMKMXTV";

const root = mkdtempSync(join(tmpdir(), "saveslot-cli-artifact-"));
const home = join(root, "home");
const seen: IncomingMessage[] = [];
let answer: (req: IncomingMessage, res: ServerResponse) => void;
let server: Server;
beforeAll(async () => {
  mkdirSync(join(home, "run"), { recursive: true, mode: 0o700 });
  server = createServer((req, res) => {
    seen.push(req);
    req.resume();
    req.on("end", () => answer(req, res));
  });
  await new Promise<void>((r) => server.listen(join(home, "run", "saveslot.sock"), r));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});

const json = (res: ServerResponse, status: number, v: unknown) =>
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));

async function cli(argv: string[], o: { tty?: boolean } = {}) {
  let out = "";
  let err = "";
  seen.length = 0;
  const code = await run(
    ["--home", home, ...argv],
    { SAVESLOT_TOKEN: TOKEN, NO_COLOR: "1" },
    {
      out: (s) => {
        out += s;
      },
      err: (s) => {
        err += s;
      },
      stdoutIsTTY: o.tty ?? false,
      stderrIsTTY: o.tty ?? false,
    },
  );
  return { code, out, err };
}

const summary = (over: Record<string, unknown> = {}) => ({
  id: AR,
  slot: SL,
  title: "Weekly weight",
  rev: 3,
  rev_token: "3.0",
  updated_at: "2026-12-01T09:00:00Z",
  updated_by: { kind: "user", id: "u_x", name: "robin" },
  health: "ok",
  ...over,
});
const SPEC = { title: "Weekly weight", queries: { w: { sql: "SELECT 1" } }, blocks: [] };
const gotten = (over: Record<string, unknown> = {}) => ({
  artifact: summary(),
  spec: SPEC,
  revisions: [
    {
      rev: 3,
      rev_token: "3.0",
      at: "2026-12-01T09:00:00Z",
      actor: { kind: "user", name: "robin" },
      note: "tidy",
    },
    {
      rev: 2,
      rev_token: "2.0",
      at: "2026-11-30T09:00:00Z",
      actor: { kind: "user", name: "robin" },
    },
  ],
  ...over,
});
const EVALUATION = {
  artifact: AR,
  rev: 3,
  at: "2026-12-01T09:01:00Z",
  params: {
    period: { kind: "date_range", preset: "last_30_days", from: "2026-11-01", to: "2026-11-30" },
  },
  sv: 4,
  etag: "e1",
  queries: {
    w: {
      status: "ok",
      columns: [
        { name: "day", type: "date" },
        { name: "kg", type: "decimal" },
      ],
      rows: [
        ["2026-11-29", "71.5"],
        ["2026-11-30", "71.2"],
      ],
    },
    broken: { status: "failed", error: { code: "unknown_field", reason: "field" } },
    later: { status: "skipped" },
  },
};

describe("saveslot artifact blocks", () => {
  it("a line per kind of block; with a type, its schema and example", async () => {
    answer = (_, res) =>
      json(res, 200, {
        spec_version: 1,
        blocks: [
          { type: "kpi", shape: "scalar", summary: "one number" },
          { type: "line", shape: "series", summary: "values over time" },
        ],
      });
    const all = await cli(["artifact", "blocks"]);
    expect([all.code, seen[0]?.url]).toEqual([0, "/v1/artifacts/catalog"]);
    expect(all.out).toContain("kpi (scalar)");
    expect(all.out).toContain("line (series)");
    // The version as a Spec writes it (#1049), not the number alone.
    expect(all.out).toContain('"spec_version": 1');
    expect(all.out).not.toMatch(/Spec version \d/);
    answer = (_, res) =>
      json(res, 200, {
        spec_version: 1,
        blocks: [
          {
            type: "kpi",
            shape: "scalar",
            summary: "one number",
            schema: { type: "object" },
            example: { type: "kpi", query: "w" },
          },
        ],
      });
    const one = await cli(["artifact", "blocks", "kpi"]);
    expect(seen[0]?.url).toBe("/v1/artifacts/catalog?block_type=kpi");
    expect(one.out).toContain("schema:");
    expect(one.out).toContain("example:");
  });

  it("two types: usage, exit 2", async () => {
    expect((await cli(["artifact", "blocks", "a", "b"])).code).toBe(2);
  });
});

describe("saveslot artifact list", () => {
  it("one line each: ID, title, slot, revision with its token, health; --slot and the page", async () => {
    answer = (_, res) =>
      json(res, 200, {
        artifacts: [
          summary(),
          summary({ id: "ar_FEDCBA9876543210", health: "source_removed" }),
          summary({ id: "ar_FEDCBA9876543211", slot_name: "health" }),
        ],
        next_cursor: `cur_abc.${"A".repeat(43)}`,
      });
    const r = await cli(["artifact", "list", "--slot", "health", "--limit", "2"]);
    expect([r.code, seen[0]?.url]).toEqual([0, "/v1/artifacts?slot=health&limit=2"]);
    expect(r.out).toContain(`${AR} `);
    expect(r.out).toContain(`slot ${SL} · rev 3 (3.0) · ok`);
    expect(r.out).toContain("source_removed");
    // The slot's name as it is now, beside its ID; none when it is removed.
    expect(r.out).toContain(`slot health (${SL}) · rev 3 (3.0) · ok`);
    expect(r.out).toContain("--cursor cur_abc.");
    // The title is the caller's: inside.
    expect(r.out).toMatch(/<untrusted-data-[0-9a-f]{16}>[^\n]*Weekly weight/);
  });

  it("--json: the contract's result as it is", async () => {
    const result = { artifacts: [summary()] };
    answer = (_, res) => json(res, 200, result);
    expect(JSON.parse((await cli(["artifact", "list", "--json"])).out)).toEqual(result);
  });
});

describe("saveslot artifact get", () => {
  it("on the local service, which gives no link: saveslot open /artifacts/{id} in its place", async () => {
    answer = (_, res) => json(res, 200, gotten());
    const r = await cli(["artifact", "get", AR]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`saveslot open /artifacts/${AR}`);
  });

  it("the summary, the revisions with their tokens and notes, the Spec source", async () => {
    answer = (_, res) => json(res, 200, gotten());
    const r = await cli(["artifact", "get", AR]);
    expect([r.code, seen[0]?.url]).toEqual([0, `/v1/artifacts/${AR}`]);
    expect(r.out).toContain("rev 3 (3.0) 2026-12-01T09:00:00Z");
    expect(r.out).toContain("rev 2 (2.0)");
    expect(r.out).toContain("Spec of rev 3 (the current):");
    expect(r.out).toContain('"SELECT 1"');
  });

  it("--rev of an earlier revision: the Spec says which revision it is", async () => {
    answer = (_, res) => json(res, 200, gotten());
    const r = await cli(["artifact", "get", AR, "--rev", "2"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Spec of rev 2:");
  });

  it("--rev and --eval with its parameters: the query string; each query as saveslot record sql writes it", async () => {
    answer = (_, res) => json(res, 200, gotten({ evaluation: EVALUATION }));
    const r = await cli([
      "artifact",
      "get",
      AR,
      "--rev",
      "3",
      "--eval",
      "--param",
      "period=last_30_days",
      "--param",
      "range=2026-01-01..2026-02-01",
    ]);
    expect(r.code).toBe(0);
    const url = new URL(seen[0]?.url ?? "", "http://x");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      rev: "3",
      evaluate: "true",
      "p.period": "last_30_days",
      "p.range": "2026-01-01..2026-02-01",
    });
    expect(r.out).toContain("evaluated rev 3 at 2026-12-01T09:01:00Z · schema v4");
    expect(r.out).toContain("query w: ok");
    expect(r.out).toContain("2 rows");
    expect(r.out).toContain("day | kg");
    expect(r.out).toContain("| 71.5");
    expect(r.out).toContain("query broken: failed");
    expect(r.out).toContain("unknown_field");
    expect(r.out).toContain("query later: skipped");
  });

  it.each([
    ["no Artifact", ["artifact", "get"], TEXTS.artifactGetArgs],
    ["two", ["artifact", "get", AR, AR], TEXTS.artifactGetArgs],
    ["--rev 0", ["artifact", "get", AR, "--rev", "0"], TEXTS.artifactRevInvalid],
    ["--rev x", ["artifact", "get", AR, "--rev", "x"], TEXTS.artifactRevInvalid],
    [
      "--param without --eval",
      ["artifact", "get", AR, "--param", "a=b"],
      TEXTS.artifactParamNeedsEval,
    ],
    [
      "--param with no name",
      ["artifact", "get", AR, "--eval", "--param", "=b"],
      TEXTS.artifactParamForm,
    ],
    [
      "--param with no =",
      ["artifact", "get", AR, "--eval", "--param", "ab"],
      TEXTS.artifactParamForm,
    ],
    [
      "--param twice",
      ["artifact", "get", AR, "--eval", "--param", "a=1", "--param", "a=2"],
      TEXTS.artifactParamTwice,
    ],
  ])("%s: usage, exit 2, nothing asked", async (_, argv, said) => {
    answer = (_, res) => json(res, 200, gotten());
    const r = await cli(argv);
    expect([r.code, seen.length]).toEqual([2, 0]);
    expect(r.err).toContain(said);
  });

  it("not_found: exit 4", async () => {
    answer = (_, res) =>
      json(res, 404, {
        error: { code: "not_found", message: "no such Artifact", reason: "artifact" },
      });
    expect((await cli(["artifact", "get", AR])).code).toBe(4);
  });
});

describe("saveslot artifact health", () => {
  it("the state, and each problem: its path, code, reason and blocks", async () => {
    answer = (_, res) =>
      json(res, 200, {
        health: "broken",
        problems: [
          {
            path: "/queries/w/sql",
            code: "unknown_field",
            sql_reason: "field",
            blocks: ["b1", "b2"],
          },
        ],
      });
    const r = await cli(["artifact", "health", AR]);
    expect([r.code, seen[0]?.url]).toEqual([0, `/v1/artifacts/${AR}/health`]);
    expect(r.out).toContain("health broken · 1 problem");
    expect(r.out).toContain("unknown_field");
  });

  it("a source not reached for the moment: why, and that there is nothing to repair", async () => {
    const problem = { path: "/queries/w", code: "unavailable", blocks: ["b1"] };
    const problems = [
      { ...problem, reason: "linked_unreachable", retry_after: 30 },
      { ...problem, reason: "linked_unsupported" },
    ];
    answer = (_, res) => json(res, 200, { health: "ok", problems });
    const lines = (await cli(["artifact", "health", AR])).out.split("\n");
    expect(lines.find((x) => x.includes("(linked_unreachable)"))).toContain(
      "for the moment only: check again later, nothing to repair",
    );
    expect(lines.find((x) => x.includes("(linked_unsupported)"))).not.toContain("moment");
  });
});

/**
 * Each text the service gives that came from a caller, with what a terminal acts on in it: an
 * escape sequence (here, one that would clear the screen), a bidirectional override, a newline. It
 * must be written inside the boundary, escaped: no raw control character reaches the output.
 */
const NASTY = "x\u001b[2J‮y\nz";
const ESCAPED = (out: string) => {
  expect(out).not.toContain("\u001b");
  expect(out).not.toContain("‮");
  expect(out).toContain("<U+202E>");
};

describe("what a caller stored is written inside the boundary, escaped", () => {
  it.each<[string, string[], unknown]>([
    ["a title (list)", ["artifact", "list"], { artifacts: [summary({ title: NASTY })] }],
    ["a title (get)", ["artifact", "get", AR], gotten({ artifact: summary({ title: NASTY }) })],
    [
      "a revision's note",
      ["artifact", "get", AR],
      gotten({
        revisions: [
          {
            rev: 1,
            rev_token: "1.0",
            at: "2026-12-01T09:00:00Z",
            actor: { kind: "user", name: "r" },
            note: NASTY,
          },
        ],
      }),
    ],
    ["the Spec source", ["artifact", "get", AR], gotten({ spec: { title: NASTY } })],
    [
      "a link",
      ["artifact", "get", AR],
      gotten({ artifact: summary({ link: `https://v.example/${NASTY}` }) }),
    ],
    [
      "an actor's name",
      ["artifact", "get", AR],
      gotten({ artifact: summary({ updated_by: { kind: "user", name: NASTY } }) }),
    ],
    [
      "a query's value",
      ["artifact", "get", AR, "--eval"],
      gotten({
        evaluation: {
          ...EVALUATION,
          queries: {
            w: { status: "ok", columns: [{ name: "note", type: "text" }], rows: [[NASTY]] },
          },
        },
      }),
    ],
    [
      "a parameter's value",
      ["artifact", "get", AR, "--eval"],
      gotten({
        evaluation: {
          ...EVALUATION,
          params: { unit: { kind: "choice", value: NASTY } },
          queries: {},
        },
      }),
    ],
    [
      "a problem's path and blocks",
      ["artifact", "health", AR],
      { health: "broken", problems: [{ path: NASTY, code: "unknown_field", blocks: [NASTY] }] },
    ],
    [
      "a block's summary",
      ["artifact", "blocks"],
      { spec_version: 1, blocks: [{ type: "kpi", shape: "scalar", summary: NASTY }] },
    ],
  ])("%s", async (_, argv, result) => {
    answer = (_, res) => json(res, 200, result);
    const r = await cli(argv);
    expect(r.code).toBe(0);
    ESCAPED(r.out);
  });

  it.each<[string, string[], unknown]>([
    // A field the CLI writes outside when it has its shape: of another shape, it goes inside.
    [
      "a revision token",
      ["artifact", "list"],
      { artifacts: [summary({ rev_token: `3.0${NASTY}` })] },
    ],
    ["an Artifact ID", ["artifact", "list"], { artifacts: [summary({ id: `ar_${NASTY}` })] }],
    ["a health state", ["artifact", "list"], { artifacts: [summary({ health: NASTY })] }],
    [
      "a block type",
      ["artifact", "blocks"],
      { spec_version: 1, blocks: [{ type: NASTY, shape: "x", summary: "s" }] },
    ],
    [
      "a query's name",
      ["artifact", "get", AR, "--eval"],
      gotten({ evaluation: { ...EVALUATION, queries: { [NASTY]: { status: "skipped" } } } }),
    ],
    [
      "a problem's code",
      ["artifact", "health", AR],
      { health: "broken", problems: [{ path: "/a", code: NASTY, blocks: [] }] },
    ],
  ])("%s not of its shape", async (_, argv, result) => {
    answer = (_, res) => json(res, 200, result);
    const r = await cli(argv);
    expect(r.code).toBe(0);
    ESCAPED(r.out);
  });

  it("on a terminal too: the same escaping, between its brackets", async () => {
    answer = (_, res) => json(res, 200, { artifacts: [summary({ title: NASTY })] });
    const r = await cli(["artifact", "list"], { tty: true });
    ESCAPED(r.out);
    expect(r.out).toContain("「");
  });
});

// A server profile (06-cli §3.2): a server with no link to give (no viewer, no
// SAVESLOT_ARTIFACT_URL) gives none, and the command line writes no `saveslot open` in its place:
// that is the local service's only (13-web-viewer/01-origins §2).
describe("an Artifact from a server profile with no link", () => {
  const ACCESS = `sls_${"a".repeat(43)}`;
  const remoteHome = join(root, "remote-home");
  let remoteAnswer: unknown;
  let remote: Server;
  beforeAll(async () => {
    mkdirSync(remoteHome, { recursive: true, mode: 0o700 });
    remote = createServer((req, res) => {
      req.resume();
      req.on("end", () =>
        res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify(remoteAnswer)),
      );
    });
    await new Promise<void>((r) => remote.listen(0, "127.0.0.1", r));
    const origin = `http://127.0.0.1:${(remote.address() as AddressInfo).port}`;
    await addProfile(remoteHome, "lab", origin);
    await writeProfileCredentials(remoteHome, "lab", {
      server: origin,
      access_token: ACCESS,
      access_expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      refresh_token: `slr_${"r".repeat(43)}`,
    });
  });
  afterAll(async () => {
    remote.closeAllConnections();
    await new Promise((r) => remote.close(r));
  });
  const remoteCli = async (argv: string[]) => {
    let out = "";
    const code = await run(
      ["--home", remoteHome, "--profile", "lab", ...argv],
      { NO_COLOR: "1" },
      {
        out: (x) => {
          out += x;
        },
        err: () => {},
        stdoutIsTTY: false,
        stderrIsTTY: false,
      },
    );
    return { code, out };
  };

  it("artifact get: no link line, and no saveslot open", async () => {
    remoteAnswer = gotten();
    const r = await remoteCli(["artifact", "get", AR]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("rev 3 (3.0)");
    expect(r.out).not.toContain("saveslot open");
  });

  it("artifact create: the receipt, with no saveslot open", async () => {
    remoteAnswer = { artifact: summary({ rev: 1, rev_token: "1.0" }), rev: 1 };
    const spec = join(root, "remote-spec.json");
    writeFileSync(spec, JSON.stringify(SPEC));
    const r = await remoteCli(["artifact", "create", "health", spec]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`Saved ${AR}`);
    expect(r.out).not.toContain("saveslot open");
  });
});
