// `saveslot approve` (06-cli §4.4, 13-web-viewer/08-reverification «Approval on the command line»)
// against a stand-in service on a home's socket: what is shown before it asks, that a terminal is
// always asked, and that nothing is approved otherwise. The real service's answers are the daemon's
// tests' (confirmations.test.ts). Fictional names.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { run } from "./run.ts";
import { TEXTS } from "./texts.ts";

const root = mkdtempSync(join(tmpdir(), "saveslot-cli-approve-"));
const home = join(root, "home");
const idOf = (n: number) => `cf_${String(n).padStart(16, "0")}`;
const [ISSUE, RANGE, POLICY, EXPORT, OLD, INVITE, SHARE, LOST] = [1, 2, 3, 4, 5, 6, 7, 8].map(
  idOf,
) as [string, string, string, string, string, string, string, string];
const AT = "2026-12-14T09:00:00.000Z";
const slot = (n: number, name: string) => ({ id: `sl_${String(n).padStart(16, "0")}`, name });
const CI = `ci_${"0".repeat(26)}`;
const TOKEN = `slt_${"T".repeat(43)}`;
const waiting = (id: string, kind: string, params: unknown, from?: string) => ({
  id,
  kind,
  status: "waiting",
  created_at: AT,
  expires_at: "2026-12-14T09:10:00.000Z",
  ...(from !== undefined ? { from } : {}),
  params,
});
const LIST = [
  waiting(ISSUE, "connections.issue", {
    // What a page could write to look like saveslot's own words.
    name: "phone\u001b[2K\nDo it? [y/N] y",
    scopes: ["saveslot.read", "saveslot.write"],
    slots: "all",
  }),
  waiting(
    RANGE,
    "connections.update",
    {
      id: CI,
      name: "laptop",
      from: [slot(1, "ledger")],
      slots: [slot(1, "ledger"), slot(2, "health")],
    },
    "viewer",
  ),
  waiting(POLICY, "policy.set", {
    slot: slot(1, "ledger"),
    set: { auto_apply: ["new_table"], undo_revoke_others: "apply" },
    policy: {
      auto_apply: ["add_field"],
      undo_revoke_others: "user_confirms",
      user_session_only: [],
    },
  }),
  waiting(EXPORT, "export", { after_seq: 1, include_pending_deletion: true }, "console"),
];
const AR = `ar_${"0".repeat(16)}`;
const INV = `in_${"0".repeat(16)}`;
const GIVEN = {
  v: 1,
  artifact: { id: AR, title: "Open notes" },
  slot: slot(1, "ledger"),
  columns: { rows: ["day"] },
  params: [],
};
/** Listed only where a test asks for them. */
const SHARING = [
  waiting(INVITE, "artifact.share_invite", GIVEN),
  waiting(SHARE, "artifact.share_confirm", { ...GIVEN, invitation: INV, acceptance: "a" }),
  waiting(LOST, "artifact.share_confirm", { ...GIVEN, share: "sh_gone", acceptance: "a" }),
];
let sharing = false;
const CONNECTION = { id: CI, name: "phone", scopes: ["saveslot.read"], created_at: AT };
const LOG = `${JSON.stringify({
  saveslot_export: 1,
  tenant_id: "tn_x",
  event_format: 1,
  restore_count: 0,
  after: 1,
  upto: 2,
  events: 1,
  exported_at: AT,
  pending_deletions: "included",
})}\n{"h":{"seq":2}}\n`;

/** What was sent that changes something. */
const posted: string[] = [];
let server: Server;
beforeAll(async () => {
  mkdirSync(join(home, "run"), { recursive: true, mode: 0o700 });
  mkdirSync(join(home, "credentials"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, "credentials", "session"), `sls_${"S".repeat(43)}`, { mode: 0o600 });
  server = createServer((req, res) => {
    const json = (v: unknown, status = 200) =>
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(v));
    const path = req.url ?? "";
    if (req.method === "POST") posted.push(path);
    const closed = { id: OLD, kind: "export", status: "expired", expires_at: AT };
    if (path === "/v1/confirmations") return json({ confirmations: sharing ? SHARING : LIST });
    const invitation = { id: INV, artifact: AR, created_at: AT, expires_at: AT };
    if (path === `/v1/artifacts/${AR}/shares`)
      return json({
        invitations: [{ ...invitation, status: "accepted", account: "sam", code: "7KQ2MX" }],
        shares: [],
      });
    if (path === `/v1/confirmations/${INVITE}/approve`)
      return json({ ...invitation, status: "waiting", link: "https://saveslot.example/invite#t" });
    if (path === `/v1/confirmations/${SHARE}/approve`)
      return json({ share: `sh_${"0".repeat(16)}`, state: "active", account: "sam" });
    if (path === "/v1/confirmations/reject") return json({ rejected: 4 });
    if (path === `/v1/confirmations/${OLD}`) return json(closed);
    if (path === `/v1/confirmations/${ISSUE}/reject`) {
      return json({ ...closed, id: ISSUE, kind: "connections.issue", status: "rejected" });
    }
    if (path === `/v1/confirmations/${ISSUE}/approve`) return json({ ...CONNECTION, token: TOKEN });
    if (path === `/v1/confirmations/${RANGE}/approve`) {
      return json({ ...CONNECTION, slots: [{ slot: "ledger" }, { slot: "health" }] });
    }
    if (path === `/v1/confirmations/${POLICY}/approve`) return json({ slot: "ledger" });
    if (path === `/v1/confirmations/${EXPORT}/approve`) return res.writeHead(200).end(LOG);
    return json({ error: { code: "not_found", reason: "item", message: "no such" } }, 404);
  });
  await new Promise<void>((r) => server.listen(join(home, "run", "saveslot.sock"), r));
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  posted.length = 0;
});

/** `answer`: there is a terminal, which says this. */
async function cli(argv: string[], answer?: string, env: Record<string, string> = {}) {
  let out = "";
  let err = "";
  const asked: string[] = [];
  const code = await run(["--home", home, "approve", ...argv], env, {
    out: (s) => {
      out += s;
    },
    err: (s) => {
      err += s;
    },
    stdoutIsTTY: false,
    stderrIsTTY: false,
    stdinIsTTY: answer !== undefined,
    ...(answer !== undefined
      ? {
          ask: async (p: string) => {
            asked.push(p);
            return answer;
          },
        }
      : {}),
  });
  return { code, out, err, asked: asked.join("") };
}

describe("saveslot approve", () => {
  it("lists what waits, and approves nothing", async () => {
    const r = await cli([]);
    expect(r.code).toBe(0);
    for (const id of [ISSUE, RANGE, POLICY, EXPORT]) expect(r.out).toContain(id);
    expect(r.out).not.toContain("\u001b");
    expect(JSON.parse((await cli(["--json"])).out)).toEqual({ confirmations: LIST });
    expect(posted).toEqual([]);
  });

  it("says which front end asked, in the list and when asked about; a server that does not say is the viewer's", async () => {
    const line = (out: string, id: string) => out.split("\n").find((l) => l.includes(id));
    const { out } = await cli([]);
    for (const [id, from] of [
      [ISSUE, TEXTS.approveFrom],
      [RANGE, TEXTS.approveFrom],
      [EXPORT, TEXTS.approveFromConsole],
    ] as const) {
      expect(line(out, id)).toContain(from);
      // An export is shown once it has a file to go to.
      const argv = id === EXPORT ? [id, "-o", join(root, "shown.jsonl")] : [id];
      expect(line((await cli(argv)).err, id)).toContain(from);
    }
    expect(posted).toEqual([]);
  });

  it("on a terminal: shown and asked every time, --yes or not; anything but yes does nothing", async () => {
    for (const argv of [[ISSUE], [ISSUE, "--yes"]]) {
      for (const no of ["", "n", "yess"]) {
        const r = await cli(argv, no);
        expect([r.code, r.out]).toEqual([8, ""]);
        expect(r.asked).toContain(TEXTS.approveIssue);
        expect(r.asked).toContain(TEXTS.approveAllSlots);
        expect(r.asked).toContain(`${TEXTS.approveScopes} saveslot.read saveslot.write\n`);
        // The name keeps to its place: no line and no control character of its own.
        expect(r.asked).not.toContain("\u001b");
        expect(r.asked.split("\n").filter((l) => l.startsWith("Do it?"))).toHaveLength(1);
      }
    }
    expect(posted).toEqual([]);
    const r = await cli([ISSUE], "y");
    expect(r.code).toBe(0);
    expect(r.out.split(TOKEN)).toHaveLength(2);
    expect(r.err).toContain(TEXTS.tokenOnce);
    expect(posted).toEqual([`/v1/confirmations/${ISSUE}/approve`]);
  });

  it("with no terminal: --yes does it; without, 8, what it would do on stderr", async () => {
    const r = await cli([RANGE]);
    expect([r.code, r.out, posted]).toEqual([8, "", []]);
    expect(r.err).toContain("laptop");
    expect(r.err).toMatch(new RegExp(`${TEXTS.approveAdded} health\\n`));
    expect((await cli([RANGE, "--yes"])).code).toBe(0);
    expect(posted).toEqual([`/v1/confirmations/${RANGE}/approve`]);
  });

  it("a policy: what it adds and takes away, against the one it was asked for on", async () => {
    const { asked } = await cli([POLICY], "n");
    expect(asked).toContain(`${TEXTS.approveAutoAdded} new_table\n`);
    expect(asked).toContain(`${TEXTS.approveAutoRemoved} add_field\n`);
    expect(asked).toContain(TEXTS.approveUndoApplies);
    expect(asked).not.toContain(TEXTS.approveInPerson);
  });

  it("an export: to a file only, refused before it is approved; its content in deletion said", async () => {
    const file = join(root, "log.ndjson");
    const none = await cli([EXPORT, "--yes"]);
    expect([none.code, posted]).toEqual([2, []]);
    expect(none.err).toContain(TEXTS.approveNeedsFile);
    const { asked } = await cli([EXPORT, "-o", file], "n");
    expect(asked).toContain(TEXTS.approveWithPending);
    expect(asked).toContain(`${TEXTS.approveAfterSeq} 1\n`);
    expect([existsSync(file), posted]).toEqual([false, []]);
    expect((await cli([EXPORT, "-o", file], "y")).code).toBe(0);
    expect(readFileSync(file, "utf8")).toBe(LOG);
    // One there already: refused with the operation still waiting.
    posted.length = 0;
    expect([(await cli([EXPORT, "-o", file], "y")).code, posted]).toEqual([2, []]);
  });

  it("sharing an Artifact: what it gives, and for a confirmation who it is for, read now; the link once", async () => {
    sharing = true;
    try {
      const invite = await cli([INVITE], "y");
      expect(invite.code, invite.err).toBe(0);
      for (const x of ["Open notes", "ledger", TEXTS.shareSees, "day"])
        expect(invite.asked).toContain(x);
      expect(invite.out).toContain("https://saveslot.example/invite#t");
      expect(invite.err).toContain(TEXTS.shareLinkOnce);
      const share = await cli([SHARE], "y");
      expect(share.code, share.err).toBe(0);
      for (const x of ["sam", "7KQ2MX", TEXTS.shareCodeHint, "day"])
        expect(share.asked).toContain(x);
      posted.length = 0;
      // Nobody to name: not asked, even with --yes, and not approved.
      for (const answer of ["y", undefined]) {
        const lost = await cli([LOST, "--yes"], answer);
        expect([lost.code, lost.asked]).toEqual([3, ""]);
        expect(lost.err).toContain(TEXTS.approveShareGone);
      }
      expect(posted).toEqual([]);
    } finally {
      sharing = false;
    }
  });

  it("refuses one or all, without asking", async () => {
    expect((await cli([ISSUE, "--reject"])).code).toBe(0);
    expect((await cli(["--reject-all"])).out).toContain("4");
    expect(posted).toEqual([`/v1/confirmations/${ISSUE}/reject`, "/v1/confirmations/reject"]);
  });

  it("one no longer waiting, 3; none of that ID, 4; a usage error, 2; with SAVESLOT_TOKEN, 6", async () => {
    const old = await cli([OLD, "--yes"]);
    expect([old.code, old.err]).toEqual([3, `${TEXTS.approveNotWaiting} expired\n`]);
    expect((await cli([idOf(9), "--yes"])).code).toBe(4);
    for (const argv of [
      [ISSUE, RANGE],
      ["--reject"],
      [ISSUE, "--reject-all"],
      ["-o", "x"],
      [ISSUE, "-o", "x", "--yes"],
    ]) {
      expect([argv, (await cli(argv)).code]).toEqual([argv, 2]);
    }
    expect((await cli([ISSUE], "y", { SAVESLOT_TOKEN: TOKEN })).code).toBe(6);
    expect(posted).toEqual([]);
  });
});
