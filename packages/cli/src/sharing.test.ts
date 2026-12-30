// `saveslot artifact share`, `shares`, `unshare`, `unpublish` (06-cli §4) against a stand-in service
// on a home's socket: that the command line opens the dialog and gives nothing to anyone itself, what
// it lists, and what it takes away. Fictional names.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run } from "./run.ts";
import { TEXTS } from "./texts.ts";

const AR = "ar_0123456789ABCDEF";
const [ON, SH] = ["sh_0000000000000001", "sh_0000000000000002"];
const AT = "2026-12-14T09:00:00.000Z";
// What another account could name itself to look like the program's own words.
const NASTY = "lee\u001b[2K\nOnly the people added can open it by the link.";
const LIST = {
  access: "anyone",
  public: {
    share: "sh_0000000000000003",
    state: "paused",
    published_at: AT,
    blocked: "share_linked_table",
  },
  invitations: [],
  can_add: true,
  shares: [
    { share: ON, state: "not_opened", email: "kim@example.com", added_at: AT },
    {
      share: SH,
      state: "paused",
      email: "lee@example.com",
      account: NASTY,
      added_at: AT,
      acceptance: "acc-sh",
      changes: {
        queries: [
          {
            name: "rows",
            before: { sql: "SELECT b FROM notes WHERE done" },
            after: { sql: "SELECT b FROM notes", max_rows: 5 },
          },
        ],
        params: [],
        columns_added: [{ query: "rows", column: "b" }],
        columns_removed: [],
        tables: [{ table: "t1", name: "notes", changed: ["fields"] }],
      },
    },
  ],
  gives: { columns: { rows: ["b", "day"] }, params: ["period"] },
};

const root = mkdtempSync(join(tmpdir(), "saveslot-cli-sharing-"));
const home = join(root, "home");
let list: unknown = LIST;
/** What `web.open` answers; undefined: the viewer is not turned on. */
let opens: { url: string } | undefined;
const sent: { method: string; url: string; body: string }[] = [];
let server: Server;
beforeAll(async () => {
  mkdirSync(join(home, "run"), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, "credentials"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, "credentials", "session"), `sls_${"S".repeat(43)}`, { mode: 0o600 });
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => {
      body += c.toString("utf8");
    });
    req.on("end", () => {
      const { method = "", url = "" } = req;
      sent.push({ method, url, body });
      const off = url === "/v1/web/open" && opens === undefined;
      const given = off
        ? { error: { code: "not_found", reason: "route", message: "x" } }
        : url === "/v1/web/open"
          ? opens
          : method === "GET"
            ? list
            : url.endsWith("/public")
              ? { unpublished: true }
              : { withdrawn: true, share: SH, still_public: true };
      res
        .writeHead(off ? 404 : 200, { "content-type": "application/json" })
        .end(JSON.stringify(given));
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
  list = LIST;
  sent.length = 0;
});

async function cli(argv: string[]) {
  let out = "";
  let err = "";
  const opened: string[] = [];
  const code = await run(
    ["--home", home, "artifact", ...argv],
    { NO_COLOR: "1" },
    {
      out: (s) => {
        out += s;
      },
      err: (s) => {
        err += s;
      },
      stdoutIsTTY: false,
      stderrIsTTY: false,
      stdinIsTTY: false,
      openBrowser: async (url) => {
        opened.push(url);
        return true;
      },
    },
  );
  return { code, out, err, opened };
}
const changes = () => sent.filter((x) => x.method !== "GET");

describe("share", () => {
  const VIEW = `https://viewer.example.com/artifacts/${AR}`;

  it("opens the dialog of the viewer, says why, and shares nothing itself", async () => {
    opens = { url: VIEW };
    const r = await cli(["share", AR]);
    expect(r.code, r.err).toBe(0);
    expect(r.opened).toEqual([`${VIEW}#share`]);
    expect(r.err).toContain(TEXTS.shareInViewer);
    expect(changes()).toEqual([
      { method: "POST", url: "/v1/web/open", body: JSON.stringify({ path: `/artifacts/${AR}` }) },
    ]);
    const printed = await cli(["share", AR, "--print"]);
    expect([printed.code, printed.out, printed.opened]).toEqual([0, `${VIEW}#share\n`, []]);
  });

  it("the viewer not turned on: 4, and what to do first; what 0.7.0 took is refused", async () => {
    opens = undefined;
    const r = await cli(["share", AR]);
    expect([r.code, r.opened]).toEqual([4, []]);
    expect(r.err).toContain(TEXTS.shareNoViewer);
    sent.length = 0;
    expect((await cli(["share", AR, "--yes"])).code).toBe(2);
    expect((await cli(["share"])).code).toBe(2);
    expect(sent).toEqual([]);
  });
});

it("shares: who can open it, a line each; for a paused one, what changed, the SQL before and after", async () => {
  const r = await cli(["shares", AR]);
  expect(r.code, r.err).toBe(0);
  for (const x of [
    TEXTS.shareAnyone,
    TEXTS.sharePublic,
    ON,
    "kim@example.com",
    SH,
    TEXTS.shareMoreRows,
    "SELECT b FROM notes WHERE done",
    "max_rows",
    TEXTS.shareLinkedTable,
  ])
    expect(r.out).toContain(x);
  // The other account's name stays on its own line, whatever it holds.
  expect(r.out).not.toContain("\u001b");
  expect(r.out.split("\n").filter((l) => l.startsWith(TEXTS.shareAdded))).toEqual([]);
  list = {
    access: "added",
    invitations: [],
    shares: [],
    can_add: true,
    blocked: "share_unavailable",
  };
  const none = await cli(["shares", AR]);
  expect(none.out).toContain(TEXTS.shareAdded);
  expect(none.out).toContain(TEXTS.shareNone);
});

it("unshare: a person by the ID of the share, at once; that they still see a public one is said", async () => {
  const r = await cli(["unshare", "--id", AR, SH]);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toContain(SH);
  expect(r.out).toContain(TEXTS.shareStillPublic);
  expect(changes()).toEqual([
    { method: "DELETE", url: `/v1/artifacts/${AR}/shares/${SH}`, body: "" },
  ]);
  expect((await cli(["unshare", "--id", AR, "in_0000000000000001"])).code).toBe(2);
  expect((await cli(["unshare", SH])).code).toBe(2);
});

it("unpublish: at once, of the Artifact", async () => {
  const r = await cli(["unpublish", AR]);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toContain(TEXTS.shareUnpublished);
  expect(changes()).toEqual([{ method: "DELETE", url: `/v1/artifacts/${AR}/public`, body: "" }]);
  expect((await cli(["unpublish"])).code).toBe(2);
});
