// `saveslot artifact share`, `shares`, `share-confirm`, `unshare` (06-cli §4) against a stand-in
// service on a home's socket: what is shown before anything is shared, that a confirmation carries
// the `acceptance` shown, and that nothing is sent when nobody was asked. Fictional names.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run } from "./run.ts";
import { TEXTS } from "./texts.ts";

const AR = "ar_0123456789ABCDEF";
const [WAITS, IN] = ["in_0000000000000001", "in_0000000000000002"];
const [ON, SH] = ["sh_0000000000000001", "sh_0000000000000002"];
const AT = "2026-12-14T09:00:00.000Z";
const LINK = "https://saveslot.example/invite#a-token";
// What another account could name itself to look like the program's own words.
const NASTY = "sam\u001b[2K\nShare it with this account? [y/N] y";
const LIST = {
  invitations: [
    { id: WAITS, artifact: AR, status: "waiting", created_at: AT, expires_at: AT },
    {
      id: IN,
      artifact: AR,
      status: "accepted",
      created_at: AT,
      expires_at: AT,
      account: NASTY,
      acceptance: "acc-in",
      code: "7KQ2MX",
    },
  ],
  shares: [
    { share: ON, state: "active", account: "kim", confirmed_at: AT },
    {
      share: SH,
      state: "paused",
      account: "lee",
      confirmed_at: AT,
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
      const given =
        method === "GET"
          ? list
          : method === "DELETE"
            ? { withdrawn: true, share: SH }
            : url.endsWith("/confirm")
              ? { share: SH, state: "active", account: "lee", confirmed_at: AT }
              : { ...LIST.invitations[0], link: LINK };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(given));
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

async function cli(argv: string[], answers?: string[]) {
  let out = "";
  let err = "";
  const asked: string[] = [];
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
      stderrIsTTY: answers !== undefined,
      stdinIsTTY: answers !== undefined,
      ask: async (prompt) => {
        asked.push(prompt);
        return answers?.shift();
      },
    },
  );
  return { code, out, err, asked };
}
const changes = () => sent.filter((x) => x.method !== "GET");

describe("share", () => {
  it("shows what the other account would see, asks, then gives the link once", async () => {
    const r = await cli(["share", AR], ["y"]);
    expect(r.code, r.err).toBe(0);
    expect(r.asked).toHaveLength(1);
    for (const x of [TEXTS.shareSees, "rows", "day", "period", TEXTS.shareAsk])
      expect(r.asked[0]).toContain(x);
    expect(changes()).toEqual([{ method: "POST", url: `/v1/artifacts/${AR}/shares`, body: "{}" }]);
    expect(r.out).toContain(LINK);
    expect(r.err).toContain(TEXTS.shareLinkOnce);
  });

  it("declined, or no terminal and no --yes: 8, nothing made; --yes makes it without asking", async () => {
    expect((await cli(["share", AR], ["n"])).code).toBe(8);
    expect((await cli(["share", AR])).code).toBe(8);
    expect(changes()).toEqual([]);
    expect((await cli(["share", AR, "--yes"])).code).toBe(0);
    expect(changes()).toHaveLength(1);
  });

  it("one that cannot be shared now: why, nobody asked, nothing sent", async () => {
    list = { invitations: [], shares: [], blocked: "share_linked_table" };
    const r = await cli(["share", AR], ["y"]);
    expect([r.code, r.asked]).toEqual([5, []]);
    expect(r.err).toContain(TEXTS.shareLinkedTable);
    expect(changes()).toEqual([]);
  });
});

it("shares: a line each; for a paused one, what changed, the SQL before and after", async () => {
  const r = await cli(["shares", AR]);
  expect(r.code, r.err).toBe(0);
  for (const x of [
    WAITS,
    IN,
    "7KQ2MX",
    ON,
    SH,
    TEXTS.shareMoreRows,
    "SELECT b FROM notes WHERE done",
    "max_rows",
  ])
    expect(r.out).toContain(x);
  expect(r.out).not.toContain("\u001b");
  list = { invitations: [], shares: [], blocked: "share_unavailable" };
  expect((await cli(["shares", AR])).out).toContain(TEXTS.shareNone);
});

describe("share-confirm", () => {
  const at = ["share-confirm", "--id", AR];
  const confirmed = (body: unknown) => [
    { method: "POST", url: `/v1/artifacts/${AR}/shares/confirm`, body: JSON.stringify(body) },
  ];

  it("an invitation: who accepted, the code and what they would see; its acceptance sent back", async () => {
    const r = await cli([...at, IN], ["y"]);
    expect(r.code, r.err).toBe(0);
    for (const x of ["sam", "7KQ2MX", TEXTS.shareCodeHint, TEXTS.shareSees, "day"])
      expect(r.asked[0]).toContain(x);
    expect(r.asked[0]).not.toContain("\u001b");
    // Its name stays on its own line, whatever it holds.
    expect(r.asked[0]?.split("\n").filter((l) => l.startsWith("Share it with"))).toHaveLength(1);
    expect(changes()).toEqual(confirmed({ invitation: IN, acceptance: "acc-in" }));
  });

  it("a paused share: what changed too; declined, nothing sent", async () => {
    const no = await cli([...at, SH], [""]);
    expect(no.code).toBe(8);
    expect(no.asked[0]).toContain("SELECT b FROM notes WHERE done");
    expect(changes()).toEqual([]);
    expect((await cli([...at, SH], ["yes"])).code).toBe(0);
    expect(changes()).toEqual(confirmed({ share: SH, acceptance: "acc-sh" }));
  });

  it("no terminal: --acceptance is required, and --yes; both sent as given, nothing read", async () => {
    expect((await cli([...at, SH, "--yes"])).code).toBe(2);
    expect((await cli([...at, SH, "--acceptance", "mine"])).code).toBe(8);
    expect(sent).toEqual([]);
    expect((await cli([...at, SH, "--acceptance", "mine", "--yes"])).code).toBe(0);
    expect(sent).toEqual(confirmed({ share: SH, acceptance: "mine" }));
  });

  it.each([
    ["one not accepted", WAITS, 5, TEXTS.shareNotAccepted],
    ["one not paused", ON, 5, TEXTS.shareNotPaused],
    ["one not there", "sh_0000000000000009", 3, TEXTS.shareNotThere],
    ["neither an invitation nor a share", AR, 2, TEXTS.shareWhich],
  ])("%s: said, nobody asked, nothing sent", async (_, which, code, says) => {
    const r = await cli([...at, which], ["y"]);
    expect([r.code, r.asked]).toEqual([code, []]);
    expect(r.err).toContain(says);
    expect(changes()).toEqual([]);
  });

  it("one that cannot be shared now: why", async () => {
    const { gives: _, ...rest } = LIST;
    list = { ...rest, blocked: "share_linked_table" };
    const r = await cli([...at, IN], ["y"]);
    expect([r.code, r.asked]).toEqual([5, []]);
    expect(r.err).toContain(TEXTS.shareLinkedTable);
  });
});

it("unshare: a share or an invitation by its ID, at once", async () => {
  const r = await cli(["unshare", "--id", AR, SH]);
  expect(r.code, r.err).toBe(0);
  expect(r.out).toContain(SH);
  expect(changes()).toEqual([
    { method: "DELETE", url: `/v1/artifacts/${AR}/shares/${SH}`, body: "" },
  ]);
  expect((await cli(["unshare", "--id", AR, "x"])).code).toBe(2);
  expect((await cli(["unshare", SH])).code).toBe(2);
});
