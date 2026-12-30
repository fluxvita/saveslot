// The Artifact changes on the command line (06-cli §4, the `saveslot artifact` rows; §5.3) against
// a stand-in service on a home's socket: a Spec's file sent as it is written; `--base-rev` sent as
// given and never filled in; deleting shown and confirmed y/N; and where a removal or a deletion
// touches a slot, the Artifacts that reference it listed, the slot removed by its ID.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { artifactWritten } from "./render/artifacts.ts";
import { deleteReceipt, deletionPreview } from "./render/deletion.ts";
import { type Boundary, render } from "./render/text.ts";
import { run } from "./run.ts";
import { TEXTS } from "./texts.ts";

const TOKEN = `slt_${"A".repeat(43)}`;
/** The user session of the home: `slot remove` is the user's own (06-cli §4), run without `SAVESLOT_TOKEN`. */
const SESSION = `sls_${"S".repeat(43)}`;
const AR = "ar_0123456789ABCDEF";
const SL = "sl_8VEZWJ3J7BMKMXTV";
const terminal: Boundary = { kind: "terminal", color: false };

const root = mkdtempSync(join(tmpdir(), "saveslot-cli-artifact-write-"));
const home = join(root, "home");
interface Seen {
  method: string;
  url: string;
  body: string;
}
const seen: Seen[] = [];
let answer: (req: IncomingMessage, res: ServerResponse) => void;
let server: Server;
beforeAll(async () => {
  mkdirSync(join(home, "run"), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, "credentials"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, "credentials", "session"), SESSION, { mode: 0o600 });
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      seen.push({
        method: req.method ?? "",
        url: req.url ?? "",
        body: Buffer.concat(chunks).toString("utf8"),
      });
      answer(req, res);
    });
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

async function cli(argv: string[], o: { answers?: string[]; session?: true } = {}) {
  let out = "";
  let err = "";
  const asked: string[] = [];
  seen.length = 0;
  const code = await run(
    ["--home", home, ...argv],
    o.session ? { NO_COLOR: "1" } : { SAVESLOT_TOKEN: TOKEN, NO_COLOR: "1" },
    {
      out: (s) => {
        out += s;
      },
      err: (s) => {
        err += s;
      },
      stdoutIsTTY: false,
      stderrIsTTY: false,
      stdinIsTTY: o.answers !== undefined,
      ask: async (prompt) => {
        asked.push(prompt);
        return o.answers?.shift();
      },
    },
  );
  return { code, out, err, asked };
}

const file = (name: string, text: string) => {
  const p = join(root, name);
  writeFileSync(p, text);
  return p;
};

const summary = (over: Record<string, unknown> = {}) => ({
  id: AR,
  slot: SL,
  title: "Weekly weight",
  rev: 5,
  rev_token: "5.0",
  updated_at: "2026-12-01T09:00:00Z",
  updated_by: { kind: "user", name: "robin" },
  health: "ok",
  ...over,
});
const written = (over: Record<string, unknown> = {}) => ({
  artifact: summary({ rev: 6, rev_token: "6.0" }),
  rev: 6,
  ...over,
});

/** A Spec's text as a person writes it: its own spacing, key order and an escape. */
const SPEC_TEXT = `{
  "title":   "Weekly \\u0077eight",
  "spec_version": 1,
  "queries": {"w": {"sql": "SELECT 1"}},
  "blocks": []
}
`;

describe("a replayed receipt", () => {
  it("whose Artifact moved on since: the revision it saved, then the current one with its token", () => {
    const lines = render(
      artifactWritten(
        written({
          artifact: summary({ rev: 7, rev_token: "7.0" }),
          rev: 5,
          replayed: true,
        }) as never,
        { local: false },
      ),
      terminal,
    );
    expect(lines).toContain("revision 5; it is now at revision 7 (revision token 7.0)");
    expect(lines).not.toContain("revision 5 (revision token 7.0)");
  });
});

describe("saveslot artifact create", () => {
  it("on the local service, which gives no link: saveslot open /artifacts/{id} in its place", async () => {
    answer = (_, res) => json(res, 200, written());
    const r = await cli(["artifact", "create", "health", file("local.json", SPEC_TEXT)]);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`saveslot open /artifacts/${AR}`);
  });

  it("from a server with no link to give: none, and no saveslot open (13-web-viewer/01-origins §2)", () => {
    const lines = render(artifactWritten(written() as never, { local: false }), terminal);
    expect(lines).not.toContain("saveslot open");
    expect(lines).not.toMatch(/^link /m);
    const linked = render(
      artifactWritten(
        written({ artifact: summary({ link: "https://view.example/a/1" }) }) as never,
        {
          local: false,
        },
      ),
      terminal,
    );
    expect(linked).toContain("https://view.example/a/1");
  });

  it("the Spec's file goes as it is written, not parsed and written again; the receipt", async () => {
    answer = (_, res) =>
      json(res, 200, written({ artifact: summary({ rev: 1, rev_token: "1.0" }), rev: 1 }));
    const r = await cli([
      "artifact",
      "create",
      "health",
      file("s.json", SPEC_TEXT),
      "--note",
      "first",
    ]);
    expect(r.code).toBe(0);
    expect([seen[0]?.method, seen[0]?.url]).toEqual(["POST", "/v1/artifacts"]);
    expect(seen[0]?.body).toBe(`{"slot":"health","spec":${SPEC_TEXT},"note":"first"}`);
    expect(r.out).toContain(`Saved ${AR}`);
    expect(r.out).toContain("revision 1 (revision token 1.0)");
  });

  it("a byte-order mark at the start is left out; the rest goes as written", async () => {
    answer = (_, res) => json(res, 200, written());
    await cli(["artifact", "create", "health", file("bom.json", `﻿${SPEC_TEXT}`)]);
    expect(seen[0]?.body).toBe(`{"slot":"health","spec":${SPEC_TEXT}}`);
  });

  it("a file that is not well-formed UTF-8: refused, nothing sent (stored as the file is, or not at all)", async () => {
    answer = (_, res) => json(res, 200, written());
    const p = join(root, "bad.json");
    writeFileSync(
      p,
      Buffer.concat([Buffer.from('{"title": "W'), Buffer.from([0xff]), Buffer.from('"}')]),
    );
    const r = await cli(["artifact", "create", "health", p]);
    expect([r.code, seen]).toEqual([2, []]);
    expect(r.err).toContain(TEXTS.artifactFileUnreadable);
  });

  it("artifact get --json's output: its spec is taken", async () => {
    answer = (_, res) => json(res, 200, written());
    const got = {
      artifact: summary(),
      spec: { title: "From get", spec_version: 1 },
      revisions: [],
    };
    await cli(["artifact", "create", "ledger", file("got.json", JSON.stringify(got))]);
    expect(JSON.parse(seen[0]?.body ?? "")).toEqual({
      slot: "ledger",
      spec: { title: "From get", spec_version: 1 },
    });
  });

  it.each([
    ["not JSON", "{title:"],
    ["an array", "[]"],
    ["get --json's output whose spec is no object", JSON.stringify({ artifact: {}, spec: "x" })],
  ])("a file that is %s: usage, exit 2, nothing sent", async (_, text) => {
    answer = (_, res) => json(res, 200, written());
    const r = await cli(["artifact", "create", "health", file("bad.json", text)]);
    expect([r.code, seen.length]).toEqual([2, 0]);
    expect(r.err).toContain(TEXTS.artifactFileUnreadable);
  });

  it("a validation failure: each path and code listed, exit 5", async () => {
    answer = (_, res) =>
      json(res, 400, {
        error: {
          code: "validation_failed",
          message: "the Spec is not valid",
          details: [{ path: "/blocks/0/query", code: "unknown_query" }],
        },
      });
    const r = await cli(["artifact", "create", "health", file("s.json", SPEC_TEXT)]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("/blocks/0/query");
    expect(r.err).toContain("unknown_query");
  });
});

describe("saveslot artifact update", () => {
  it("--base-rev as given, with the Spec's file as written", async () => {
    answer = (_, res) => json(res, 200, written());
    const r = await cli([
      "artifact",
      "update",
      "--id",
      AR,
      "--base-rev",
      "3.0",
      file("s.json", SPEC_TEXT),
    ]);
    expect(r.code).toBe(0);
    expect([seen[0]?.method, seen[0]?.url]).toEqual(["PATCH", `/v1/artifacts/${AR}`]);
    expect(seen[0]?.body).toBe(`{"base_rev":"3.0","spec":${SPEC_TEXT}}`);
    expect(r.out).toContain("revision 6 (revision token 6.0)");
  });

  it("--patch: the operations from the file", async () => {
    answer = (_, res) => json(res, 200, written());
    const ops = [{ op: "replace", path: "/title", value: "New" }];
    await cli([
      "artifact",
      "update",
      "--id",
      AR,
      "--base-rev",
      "3.0",
      "--patch",
      file("p.json", JSON.stringify(ops)),
      "--note",
      "rename",
    ]);
    expect(JSON.parse(seen[0]?.body ?? "")).toEqual({
      base_rev: "3.0",
      patch: ops,
      note: "rename",
    });
  });

  it.each([
    ["no --base-rev", ["--id", AR, "SPEC"], TEXTS.artifactBaseRevMissing],
    ["an empty --base-rev", ["--id", AR, "--base-rev", "", "SPEC"], TEXTS.artifactBaseRevMissing],
    ["no --id", ["--base-rev", "3.0", "SPEC"], TEXTS.artifactIdMissing],
    ["neither a file nor --patch", ["--id", AR, "--base-rev", "3.0"], TEXTS.artifactUpdateArgs],
    [
      "both",
      ["--id", AR, "--base-rev", "3.0", "SPEC", "--patch", "SPEC"],
      TEXTS.artifactUpdateArgs,
    ],
  ])("%s: usage, exit 2, nothing asked or sent", async (_, args, said) => {
    answer = (_, res) => json(res, 200, written());
    const spec = file("s.json", SPEC_TEXT);
    const r = await cli(["artifact", "update", ...args.map((a) => (a === "SPEC" ? spec : a))]);
    expect([r.code, seen.length]).toEqual([2, 0]);
    expect(r.err).toContain(said);
  });

  it("a byte-order mark at the start of the patch file is left out, as in a Spec's", async () => {
    answer = (_, res) => json(res, 200, written());
    const ops = [{ op: "replace", path: "/title", value: "New" }];
    const r = await cli([
      "artifact",
      "update",
      "--id",
      AR,
      "--base-rev",
      "3.0",
      "--patch",
      file("bom-p.json", `\uFEFF${JSON.stringify(ops)}`),
    ]);
    expect(r.code).toBe(0);
    expect(JSON.parse(seen[0]?.body ?? "{}").patch).toEqual(ops);
  });

  it("a patch file that is no array: usage, exit 2", async () => {
    const r = await cli([
      "artifact",
      "update",
      "--id",
      AR,
      "--base-rev",
      "3.0",
      "--patch",
      file("p.json", "{}"),
    ]);
    expect([r.code, seen.length]).toEqual([2, 0]);
  });

  it("artifact_outdated: exit 3, nothing tried again", async () => {
    answer = (_, res) =>
      json(res, 409, {
        error: { code: "artifact_outdated", message: "the base revision is not the current one" },
      });
    const r = await cli([
      "artifact",
      "update",
      "--id",
      AR,
      "--base-rev",
      "3.0",
      file("s.json", SPEC_TEXT),
    ]);
    expect([r.code, seen.length]).toEqual([3, 1]);
  });
});

describe("saveslot artifact restore", () => {
  it("--id, --base-rev as given, --to: the body; the receipt", async () => {
    answer = (_, res) => json(res, 200, written());
    const r = await cli(["artifact", "restore", "--id", AR, "--base-rev", "5.0", "--to", "2"]);
    expect(r.code).toBe(0);
    expect([seen[0]?.method, seen[0]?.url]).toEqual(["POST", `/v1/artifacts/${AR}/restore`]);
    expect(JSON.parse(seen[0]?.body ?? "")).toEqual({ base_rev: "5.0", to_rev: 2 });
  });

  it.each([
    ["no --to", ["--id", AR, "--base-rev", "5.0"], TEXTS.artifactRestoreTo],
    ["--to 0", ["--id", AR, "--base-rev", "5.0", "--to", "0"], TEXTS.artifactRestoreTo],
    ["no --base-rev", ["--id", AR, "--to", "2"], TEXTS.artifactBaseRevMissing],
  ])("%s: usage, exit 2, nothing sent", async (_, args, said) => {
    const r = await cli(["artifact", "restore", ...args]);
    expect([r.code, seen.length]).toEqual([2, 0]);
    expect(r.err).toContain(said);
  });
});

describe("saveslot artifact delete", () => {
  /** The service: the Artifact at revision 5.0, of 5 revisions; deleting it answers its receipt. */
  const stand = () => {
    answer = (req, res) => {
      if (req.method === "GET")
        return json(res, 200, { artifact: summary(), spec: {}, revisions: [], total: 5 });
      if (req.method === "DELETE") return json(res, 200, { artifact: summary(), revisions: 5 });
      json(res, 404, { error: { code: "not_found", message: "no route" } });
    };
  };
  const deleted = () => seen.filter((x) => x.method === "DELETE").map((x) => x.url);

  it("shown before it asks: the Artifact, its revisions, the slot untouched; y deletes with --base-rev as given", async () => {
    stand();
    // The current revision is 5.0; the token given is another: it goes as given, never replaced.
    const r = await cli(["artifact", "delete", "--id", AR, "--base-rev", "3.0"], {
      answers: ["y"],
    });
    expect(r.code).toBe(0);
    expect(r.asked[0]).toContain("Weekly weight");
    expect(r.asked[0]).toContain("all its 5 revisions");
    expect(r.asked[0]).toContain(`The data in slot ${SL} is not touched`);
    expect(r.asked[0]).toContain(TEXTS.artifactDeleteAsk);
    expect(deleted()).toEqual([`/v1/artifacts/${AR}?base_rev=3.0`]);
    // The token given is not the current one: said before the question.
    expect(r.asked[0]).toContain("--base-rev 3.0 is not its current revision token 5.0");
    expect(r.out).toContain("and its 5 revisions; the data in its slot was not touched");
  });

  it("one revision is said so, before and after", async () => {
    answer = (req, res) => {
      if (req.method === "GET")
        return json(res, 200, { artifact: summary(), spec: {}, revisions: [], total: 1 });
      if (req.method === "DELETE") return json(res, 200, { artifact: summary(), revisions: 1 });
      json(res, 404, { error: { code: "not_found", message: "no route" } });
    };
    const r = await cli(["artifact", "delete", "--id", AR, "--base-rev", "5.0"], {
      answers: ["y"],
    });
    expect(r.code).toBe(0);
    expect(r.asked[0]).toContain("and its one revision; this cannot be undone");
    expect(r.out).toContain("and its one revision; the data in its slot was not touched");
  });

  it.each([["n"], [""], ["delete"]])("answered %j: not done (8), nothing deleted", async (a) => {
    stand();
    const r = await cli(["artifact", "delete", "--id", AR, "--base-rev", "5.0"], { answers: [a] });
    expect([r.code, deleted()]).toEqual([8, []]);
    // The token given is the current one: no such line.
    expect(r.asked[0]).not.toContain("is not its current revision token");
  });

  it("no terminal and no --yes: not run (8), nothing asked or sent", async () => {
    stand();
    const r = await cli(["artifact", "delete", "--id", AR, "--base-rev", "5.0"]);
    expect([r.code, seen.length]).toEqual([8, 0]);
    expect(r.err).toContain(TEXTS.artifactDeleteNoTerminal);
  });

  it("--yes: neither shown nor asked; deleted with --base-rev as given", async () => {
    stand();
    const r = await cli(["artifact", "delete", "--id", AR, "--base-rev", "4.1", "--yes"]);
    expect(r.code).toBe(0);
    expect(seen.map((x) => x.method)).toEqual(["DELETE"]);
    expect(deleted()).toEqual([`/v1/artifacts/${AR}?base_rev=4.1`]);
  });

  it("no --base-rev: usage, exit 2, nothing asked or sent", async () => {
    stand();
    const r = await cli(["artifact", "delete", "--id", AR, "--yes"]);
    expect([r.code, seen.length]).toEqual([2, 0]);
    expect(r.err).toContain(TEXTS.artifactBaseRevMissing);
  });

  it("a replay of a deletion: no title, said so", async () => {
    answer = (_, res) =>
      json(res, 200, {
        artifact: { id: AR, rev: 5, rev_token: "5.0" },
        revisions: 5,
        replayed: true,
      });
    const r = await cli(["artifact", "delete", "--id", AR, "--base-rev", "5.0", "--yes"]);
    expect(r.out).toContain("made already");
    expect(r.out).toContain(`Deleted ${AR} and its 5 revisions`);
  });
});

describe("slot remove: the Artifacts that reference it shown before it asks", () => {
  const ID = `sl_${"4".repeat(16)}`;
  const A = `ar_${"A".repeat(16)}`;
  const B = `ar_${"B".repeat(16)}`;
  const stand = () => {
    answer = (req, res) => {
      const url = req.url ?? "";
      if (req.method === "GET" && url.startsWith("/v1/slots")) {
        return json(res, 200, {
          level: "list",
          slots: [{ slot: "spare", slot_id: ID, sv: 1, timezone: "UTC", tables: [] }],
        });
      }
      if (req.method === "GET" && url.startsWith("/v1/artifacts")) {
        // Two pages.
        return url.includes("cursor=")
          ? json(res, 200, {
              artifacts: [summary({ id: B, slot: ID, title: "Board B" })],
              total: 2,
            })
          : json(res, 200, {
              artifacts: [summary({ id: A, slot: ID, title: "Board A" })],
              total: 2,
              next_cursor: `cur_p2.${"A".repeat(43)}`,
            });
      }
      if (req.method === "DELETE") {
        return json(res, 200, {
          slot_id: ID,
          name: "spare",
          sv: 1,
          removed_at: "2026-12-01T10:00:00Z",
          affected_artifacts: [
            { id: A, title: "Board A" },
            { id: B, title: "Board B" },
          ],
        });
      }
      json(res, 404, { error: { code: "not_found", message: "no route" } });
    };
  };

  it("every page of them listed with the question; removed by its ID; the result lists them", async () => {
    stand();
    const r = await cli(["slot", "remove", "spare"], { answers: ["y"], session: true });
    expect(r.code).toBe(0);
    const listed = seen.filter((x) => x.url.startsWith("/v1/artifacts")).map((x) => x.url);
    expect(listed[0]).toBe(`/v1/artifacts?slot=${ID}&limit=100`);
    expect(listed).toHaveLength(2);
    expect(r.asked[0]).toContain(TEXTS.slotRemoveArtifactsWillKeep);
    expect(r.asked[0]).toContain(A);
    expect(r.asked[0]).toContain("Board B");
    expect(seen.filter((x) => x.method === "DELETE").map((x) => x.url)).toEqual([
      `/v1/slots/${ID}`,
    ]);
    expect(r.out).toContain(TEXTS.slotRemovedArtifactsKept);
  });

  it.each([["n"], [""], ["remove"]])(
    "answered %j: not done (8), the slot not removed",
    async (a) => {
      stand();
      const r = await cli(["slot", "remove", "spare"], { answers: [a], session: true });
      expect(r.code).toBe(8);
      expect(r.asked).toHaveLength(1);
      expect(seen.filter((x) => x.method === "DELETE")).toEqual([]);
    },
  );

  it("none: no such line before the question", async () => {
    answer = (req, res) => {
      const url = req.url ?? "";
      if (url.startsWith("/v1/slots") && req.method === "GET")
        return json(res, 200, {
          level: "list",
          slots: [{ slot: "spare", slot_id: ID, sv: 1, timezone: "UTC", tables: [] }],
        });
      if (url.startsWith("/v1/artifacts")) return json(res, 200, { artifacts: [], total: 0 });
      json(res, 200, { slot_id: ID, name: "spare", sv: 1, removed_at: "2026-12-01T10:00:00Z" });
    };
    const r = await cli(["slot", "remove", "spare"], { answers: ["n"], session: true });
    expect(r.code).toBe(8);
    expect(r.asked[0]).not.toContain(TEXTS.slotRemoveArtifactsWillKeep);
  });
});

describe("a deletion's preview and receipt: the Artifacts that reference its slot (06 §5.3)", () => {
  const A = `ar_${"A".repeat(16)}`;
  const affected = { affected_artifacts: [{ id: A, title: "Spending board" }] };
  it("listed after what it states, with what happens to them", () => {
    const preview = render(deletionPreview(affected as never, { handle: false }), terminal);
    expect(preview).toContain(TEXTS.deletionArtifacts);
    expect(preview).toContain(`  ${A} 「Spending board」`);
    const receipt = render(
      deleteReceipt({ deletion: { id: "pi_4KWKRM296X61WJ8V" }, ...affected } as never),
      terminal,
    );
    expect(receipt).toContain(TEXTS.deletionArtifacts);
    expect(receipt).toContain(A);
  });

  it.each([
    [1, "shared with 1 other account"],
    [3, "shared with 3 other accounts"],
  ])("one shared with %i: the number after its title", (n, says) => {
    const shared = { affected_artifacts: [{ ...affected.affected_artifacts[0], shared_with: n }] };
    expect(
      render(deletionPreview(shared as never, { handle: false }), terminal).split("\n"),
    ).toContain(`  ${A} 「Spending board」 · ${says}`);
  });

  it("a public one says that anyone with its link can see it", () => {
    const open = { affected_artifacts: [{ ...affected.affected_artifacts[0], public: true }] };
    expect(
      render(deletionPreview(open as never, { handle: false }), terminal).split("\n"),
    ).toContain(`  ${A} 「Spending board」 · public: anyone with its link can see it`);
  });

  it("none: no such line", () => {
    expect(render(deletionPreview({} as never, { handle: false }), terminal)).not.toContain(
      TEXTS.deletionArtifacts,
    );
  });
});

/** What a terminal acts on: an escape sequence, a bidirectional override, a newline. */
const NASTY = "x\u001b[2J‮y\nz";
describe("a caller's title is written inside the boundary, escaped", () => {
  const escaped = (s: string) => {
    expect(s).not.toContain("\u001b");
    expect(s).not.toContain("‮");
    expect(s).toContain("<U+202E>");
  };
  it.each<[string, () => Promise<string>]>([
    [
      "the delete question",
      async () => {
        answer = (req, res) =>
          req.method === "GET"
            ? json(res, 200, {
                artifact: summary({ title: NASTY }),
                spec: {},
                revisions: [],
                total: 1,
              })
            : json(res, 200, { artifact: summary({ title: NASTY }), revisions: 1 });
        return (
          await cli(["artifact", "delete", "--id", AR, "--base-rev", "5.0"], { answers: ["n"] })
        ).asked[0] as string;
      },
    ],
    [
      "the delete receipt",
      async () => {
        answer = (_, res) => json(res, 200, { artifact: summary({ title: NASTY }), revisions: 1 });
        return (await cli(["artifact", "delete", "--id", AR, "--base-rev", "5.0", "--yes"])).out;
      },
    ],
    [
      "a write's receipt",
      async () => {
        answer = (_, res) =>
          json(res, 200, written({ artifact: summary({ title: NASTY, link: NASTY }) }));
        return (await cli(["artifact", "restore", "--id", AR, "--base-rev", "5.0", "--to", "1"]))
          .out;
      },
    ],
    [
      "the slot remove question",
      async () => {
        answer = (req, res) => {
          const url = req.url ?? "";
          if (url.startsWith("/v1/slots"))
            return json(res, 200, {
              level: "list",
              slots: [{ slot: "spare", slot_id: SL, sv: 1, timezone: "UTC", tables: [] }],
            });
          json(res, 200, { artifacts: [summary({ title: NASTY })], total: 1 });
        };
        return (await cli(["slot", "remove", "spare"], { answers: ["n"], session: true }))
          .asked[0] as string;
      },
    ],
    [
      "a deletion's preview",
      async () =>
        render(
          deletionPreview({ affected_artifacts: [{ id: AR, title: NASTY }] } as never, {
            handle: false,
          }),
          terminal,
        ),
    ],
  ])("%s", async (_, get) => {
    escaped(await get());
  });
});
