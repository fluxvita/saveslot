// The page for accepting an invitation (05-surfaces §15 "The page for accepting an invitation"):
// what it says to whom, its answers, and that nothing is said before a login. Its script runs in
// packages/daemon/src/invite-page.browser.test.ts.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContractError, TenantPoolError } from "@fluxvita/saveslot-service";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { inviteBed, PEOPLE, TENANT } from "../testing/invite-page.fixture.ts";
import { INVITE_SCRIPT } from "./invite-page.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-invite-page-"));
let b: Awaited<ReturnType<typeof inviteBed>>;
beforeAll(async () => {
  b = await inviteBed(root);
}, T);
afterAll(async () => {
  await b?.close();
  rmSync(root, { recursive: true, force: true });
}, T);
beforeEach(() => b.reset(), T);

const GONE = "This link can no longer be used. Ask for a new one.";
type Who = keyof typeof PEOPLE | undefined;

async function post(who: Who, fields: Record<string, string>, lang = "en") {
  const r = await fetch(`${b.base}/invite`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "accept-language": lang,
      ...(who === undefined ? {} : { cookie: `who=${who}` }),
    },
    body: new URLSearchParams(fields).toString(),
  });
  return { status: r.status, headers: r.headers, html: await r.text() };
}
const formToken = (html: string) => /name="form_token" value="([^"]+)"/.exec(html)?.[1] as string;
/** Opens the link as `who`, then answers the page's form. */
async function answer(who: Who, token: string, decision: string) {
  const { html } = await post(who, { token });
  return post(who, { token, form_token: formToken(html), decision });
}
const row = async () =>
  (
    await b.bed.control.read((tx) =>
      tx.query("SELECT status, accepted_by, account_name FROM invitations"),
    )
  ).rows[0];

describe("the page for accepting an invitation", () => {
  it("GET is one page for everyone, its script allowed by its hash; the way back from a login only moves on", async () => {
    const pages = await Promise.all(
      ["", "who=ann"].map((cookie) => fetch(`${b.base}/invite`, { headers: { cookie } })),
    );
    const [one, two] = await Promise.all(pages.map((r) => r.text()));
    expect(one).toBe(two);
    const csp = pages[0]?.headers.get("content-security-policy") ?? "";
    expect(csp).toContain(createHash("sha256").update(INVITE_SCRIPT).digest("base64"));
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(pages[0]?.headers.get("cache-control")).toBe("no-store");
    const back = await fetch(`${b.base}/oauth/invite?x=1`, { redirect: "manual" });
    expect([back.status, back.headers.get("location")]).toEqual([302, "/invite"]);
    expect((await fetch(`${b.base}/oauth/invite`, { method: "POST" })).status).toBe(405);
  });

  it("nobody logged in: a page that moves on to the login, the same for a link that works and one that does not", async () => {
    const { token } = await b.send();
    const good = await post(undefined, { token });
    const bad = await post(undefined, { token: "x".repeat(43) });
    expect(good.status).toBe(200);
    expect(good.html).toMatch(/http-equiv="refresh" content="0;url=http:\/\/localhost/);
    expect(good.headers.get("set-cookie")).toContain("pending=1");
    expect(bad.html).toBe(good.html);
    expect(b.begun).toEqual([
      { returnTo: "/oauth/invite", promptLogin: false },
      { returnTo: "/oauth/invite", promptLogin: false },
    ]);
  });

  it("shows who invited, their tenant, what is given and the account; accepting records the name shown and gives a code", async () => {
    const { token, invitation } = await b.send();
    await b.bed.cp.names.rename(TENANT, PEOPLE.owner, { name: "Home & co", userName: "Olive O" });
    const shown = await post("ann", { token });
    expect(shown.status).toBe(200);
    for (const text of ["Olive O", "Home &amp; co", "Recipes &lt;i&gt;", "Ann &lt;b&gt;"]) {
      expect(shown.html).toContain(`<bdi>${text}</bdi>`);
    }
    expect(shown.html).toContain(invitation.expiresAt.slice(0, 10));
    expect(shown.html).toContain(
      "Accepting doesn't let you see anything yet".replace("'", "&#39;"),
    );
    const done = await answer("ann", token, "accept");
    expect(done.status).toBe(200);
    const listed = (await b.service.list(TENANT, "artifact"))[0];
    expect(listed).toMatchObject({
      state: "accepted",
      acceptedBy: PEOPLE.ann,
      accountName: "Ann <b>",
    });
    const code = /<bdi>([0-9A-Z]{6})<\/bdi>/.exec(done.html)?.[1];
    expect(code).toBeDefined();
    // Opened again: the same. For somebody else: the one wording.
    expect((await post("ann", { token })).html).toContain(`<bdi>${code}</bdi>`);
    expect((await post("ben", { token })).html).toContain(GONE);
  });

  it("an Artifact: live results, no SQL, viewing recorded; deleted since, the one wording; not to be read now, 503", async () => {
    const { token } = await b.send();
    const { html } = await post("ann", { token });
    for (const text of ["live results", "The SQL", "is recorded"]) expect(html).toContain(text);
    b.read.fails = new ContractError("not_found", "gone", { reason: "artifact" });
    expect((await post("ann", { token })).html).toContain(GONE);
    b.read.fails = new TenantPoolError("pool_full", "full");
    const busy = await post("ann", { token });
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("5");
    b.read.fails = Object.assign(new Error("lost"), { name: "PostgresStoreError" });
    expect((await post("ann", { token })).status).toBe(503);
    delete b.read.fails;
    expect((await post("ann", { token })).status).toBe(200);
  });

  it("with no name filled in, says so, and does not use the account's name", async () => {
    const { token } = await b.send();
    const { html } = await post("ann", { token });
    expect(html).toContain("They gave no name.");
    // Its two tokens are random, and may hold any few letters.
    expect(html.replaceAll(/ value="[\w-]{43,}"/g, "")).not.toMatch(/Olive|owner/);
  });

  it("the account's name changed since the page was shown: not accepted, shown again with the new one", async () => {
    const { token } = await b.send();
    const form_token = formToken((await post("ann", { token })).html);
    b.names.ann = "Anna";
    const r = await post("ann", { token, form_token, decision: "accept" });
    expect(r.status).toBe(400);
    expect(r.html).toContain("<bdi>Anna</bdi>");
    expect(await row()).toMatchObject({ status: "sent", accepted_by: null });
    expect((await answer("ann", token, "accept")).status).toBe(200);
    expect(await row()).toMatchObject({ account_name: "Anna" });
  });

  it("a form is good once, for its login and its invitation only", async () => {
    const [one, two] = [await b.send(), await b.send()];
    const made = async () => formToken((await post("ann", { token: one.token })).html);
    for (const [who, token] of [
      ["ben", one.token],
      ["ann", two.token],
    ] as const) {
      const r = await post(who, { token, form_token: await made(), decision: "accept" });
      expect(r.status).toBe(400);
    }
    const form_token = await made();
    expect((await post("ann", { token: one.token, form_token, decision: "decline" })).status).toBe(
      200,
    );
    expect((await post("ann", { token: one.token, form_token, decision: "accept" })).status).toBe(
      400,
    );
    expect((await b.service.list(TENANT, "artifact")).map((i) => i.state)).toEqual([
      "waiting",
      "waiting",
    ]);
  });

  it("declining records nothing, and the link still works", async () => {
    const { token } = await b.send();
    expect((await answer("ann", token, "decline")).html).toContain("You declined");
    expect(await row()).toEqual({ status: "sent", accepted_by: null, account_name: null });
    expect((await answer("ben", token, "accept")).html).toContain("Accepted, waiting");
  });

  it("another account: ends this login and asks for a new one, back to the same place", async () => {
    const { token } = await b.send();
    const r = await answer("ann", token, "switch");
    expect(r.html).toContain('http-equiv="refresh"');
    expect(r.headers.get("set-cookie")).toMatch(/who=;.*pending=1/);
    expect(b.begun).toEqual([{ returnTo: "/oauth/invite", promptLogin: true }]);
  });

  it("one wording for a wrong token, an expired and a withdrawn one; the person's own and what they have already are told", async () => {
    const wrong = await post("ann", { token: "x".repeat(43) });
    expect([wrong.status, wrong.html.includes(GONE)]).toEqual([404, true]);
    expect((await post("ann", { token: "short" })).html).toBe(wrong.html);
    const past = await b.send();
    await b.bed.control.write((tx) =>
      tx.query("UPDATE invitations SET expires_at = '2020-01-01T00:00:00.000Z'"),
    );
    expect((await post("ann", { token: past.token })).html).toBe(wrong.html);
    const taken = await b.send();
    await b.service.withdraw(TENANT, taken.invitation.id);
    expect((await post("ann", { token: taken.token })).html).toBe(wrong.html);
    const { token } = await b.send();
    expect((await post("owner", { token })).html).toContain("from your own account");
    b.has.add(PEOPLE.ben);
    expect((await post("ben", { token })).html).toContain("You can already see this page.");
  });

  it("the tenant that sent it is being deleted: 503 with Retry-After, and the link is kept", async () => {
    const { token } = await b.send();
    await b.bed.control.write((tx) => tx.query("UPDATE tenants SET state = 'deleting'"));
    const r = await post("ann", { token });
    expect(r.status).toBe(503);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(r.html).not.toContain("data-done>");
  });

  it("in Chinese for a browser that asks for it; the token is in no line of the log", async () => {
    const { token } = await b.send();
    expect((await post("ann", { token }, "zh-CN")).html).toContain("对方没有填名字");
    expect(b.log.map((l) => l["route"])).toEqual(["invite.page"]);
    expect(JSON.stringify(b.log)).not.toContain(token);
  });
});
