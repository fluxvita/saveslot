// The operations a person asks for here and confirms elsewhere (docs/spec/13-web-viewer/05-browsing.md
// «Operations that need confirmation»), in a real browser: what is sent, what the page says while each
// waits, and that it never says nothing happened when something may have.

import type { Page, Route } from "playwright";
import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import {
  MOCK_HEALTH_SLOT_ID,
  MOCK_LEDGER_SLOT_ID,
  MOCK_SCRATCH_SLOT_ID,
} from "./mock/browsing-fixtures.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const { open, skipped } = viewerOnMock();
const s = getStrings("en");
const t = s.asked;

const button = (page: Page, words: string) =>
  page.getByRole("button", { name: words, exact: true });
const row = (page: Page, name: string) => page.locator(".wv-pending-row", { hasText: name });
const dialogOf = (page: Page) => page.getByRole("dialog");
const send = (page: Page, words: string) =>
  dialogOf(page).getByRole("button", { name: words, exact: true });
const asked = (page: Page) => page.locator(".wv-asked");

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
  readonly key: string | undefined;
}

/** What the page sends that changes something. */
function sentBy(page: Page): Sent[] {
  const sent: Sent[] = [];
  page.on("request", (r) => {
    if (r.method() === "GET") return;
    sent.push({
      method: r.method(),
      path: new URL(r.url()).pathname,
      body: r.postDataJSON(),
      key: r.headers()["idempotency-key"],
    });
  });
  return sent;
}

/** Has every read of a status answered by `answer`. */
const statusIs = (page: Page, status: string) =>
  page.route("**/web/confirmations/*", (r) =>
    r.fulfill({
      json: {
        id: new URL(r.request().url()).pathname.split("/").at(-1),
        kind: "x",
        status,
        expires_at: "2026-12-14T10:20:00.000Z",
      },
    }),
  );

const waits = (r: Route, more: Record<string, unknown> = {}) =>
  r.fulfill({
    status: 403,
    json: {
      error: {
        code: "reverification_required",
        message: "x",
        pending: `cf_${"9".repeat(16)}`,
        expires_at: "2026-12-14T10:20:00.000Z",
        ...more,
      },
    },
  });

it(
  "issuing: nothing is chosen beforehand, no range sends nothing, and it is followed to its end",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/connections");
    const sent = sentBy(page);
    await button(page, t.issue).click();
    const dialog = dialogOf(page);
    expect(await dialog.locator("input:checked").count()).toBe(0);
    await dialog.getByLabel(t.issueName).fill(" Bookkeeping script ");
    await dialog.getByLabel("saveslot.write").check();
    await dialog.getByLabel(t.issueAll).check();
    // Without `saveslot.read` it would be refused.
    expect(await send(page, t.submit).isDisabled()).toBe(true);
    await dialog.getByLabel("saveslot.read").check();
    expect(await send(page, t.submit).isDisabled()).toBe(false);
    await dialog.getByLabel(t.issueSome).check();
    await dialog.getByLabel("ledger").waitFor();
    expect(await send(page, t.submit).isDisabled()).toBe(true);
    await dialog.getByLabel("ledger").check();
    await send(page, t.submit).click();

    await asked(page)
      .locator("h3:focus", { hasText: t.titleIssue("Bookkeeping script") })
      .waitFor();
    expect(await page.locator(".wv-told").innerText()).toBe("");
    expect(sent).toEqual([
      {
        method: "POST",
        path: "/web/connections",
        body: {
          name: "Bookkeeping script",
          scopes: ["saveslot.read", "saveslot.write"],
          slots: [MOCK_LEDGER_SLOT_ID],
        },
        key: expect.stringMatching(/^[0-9a-f]{32}$/),
      },
    ]);
    const link = asked(page).getByRole("link", { name: t.openPage });
    expect(await link.getAttribute("href")).toMatch(/^https:\/\/saveslot\.example\/confirm\//);
    expect(await link.getAttribute("target")).toBe("_blank");
    expect(await link.getAttribute("rel")).toContain("noopener");
    expect(await asked(page).innerText()).toContain("saveslot approve");

    // Another page of the viewer, and back: it is still there, and only read here.
    await page.getByRole("link", { name: s.navSlots, exact: true }).first().click();
    await page.getByRole("heading", { name: s.slotsHeading }).waitFor();
    expect(await asked(page).count()).toBe(0);
    await page.getByRole("link", { name: s.navConnections, exact: true }).click();
    await asked(page).getByText(t.executing).waitFor();
    expect(await button(page, t.issue).isDisabled()).toBe(true);
    await asked(page).getByText(t.doneIssue("Bookkeeping script")).waitFor();
    await row(page, "Bookkeeping script").waitFor();
    await asked(page).getByRole("button", { name: s.close }).click();
    expect(await asked(page).count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "issuing for every slot leaves the range out; no answer is not told as a refusal, and the key stays",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/connections");
    const sent = sentBy(page);
    await statusIs(page, "waiting");
    let times = 0;
    await page.route("**/web/connections", (r) => {
      if (r.request().method() !== "POST") return r.fallback();
      times += 1;
      if (times === 1) return r.abort();
      if (times === 2) return r.fulfill({ status: 502, body: "Bad Gateway" });
      if (times === 3)
        return r.fulfill({
          status: 429,
          json: { error: { code: "rate_limited", message: "x", reason: "quota", retry_after: 7 } },
        });
      return waits(r);
    });
    await button(page, t.issue).click();
    const dialog = dialogOf(page);
    await dialog.getByLabel(t.issueName).fill("Script");
    await dialog.getByLabel("saveslot.read").check();
    await dialog.getByLabel(t.issueAll).check();
    await send(page, t.submit).click();
    await dialog.getByText(t.noAnswer).waitFor();
    await send(page, t.submit).click();
    await expect.poll(() => times).toBe(2);
    await dialog.getByText(t.noAnswer).waitFor();
    await send(page, t.submit).click();
    // Both reasons, and the way out.
    await dialog.getByText(t.tooMany(7).replaceAll("`", "")).waitFor();
    await send(page, t.submit).click();
    await asked(page).waitFor();
    expect(sent.map((x) => x.body)).toEqual(
      Array(4).fill({ name: "Script", scopes: ["saveslot.read"] }),
    );
    const keys = sent.map((x) => x.key);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).toBe(keys[0]);
    // Answered: a new one.
    expect(keys[3]).not.toBe(keys[0]);
    // No page to confirm on: only the terminal is named.
    expect(await asked(page).getByRole("link").count()).toBe(0);
    expect(await asked(page).innerText()).toContain(t.inTerminal);
    await page.context().close();
  },
  T,
);

it(
  "widening starts from the range as it is when the dialog opens",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/connections");
    const name = "Health sync connector";
    await row(page, name).waitFor();
    // Given another slot elsewhere, after the page read its list.
    await page.route("**/web/connections?*", async (r) => {
      const res = await r.fetch();
      const body = await res.json();
      for (const c of body.connections)
        if (c.name === name) c.slots.push({ slot: "scratch", slot_id: MOCK_SCRATCH_SLOT_ID });
      await r.fulfill({ response: res, json: body });
    });
    const sent = sentBy(page);
    await statusIs(page, "failed");
    await row(page, name).getByRole("button", { name: t.widen, exact: true }).click();
    const dialog = dialogOf(page);
    await dialog.getByLabel("ledger").waitFor();
    expect(await dialog.getByLabel("scratch").count()).toBe(0);
    expect(await dialog.getByLabel("health").count()).toBe(0);
    expect(await send(page, t.submit).isDisabled()).toBe(true);
    await dialog.getByLabel("ledger").check();
    await send(page, t.submit).click();
    await asked(page).getByText("it may have taken effect").waitFor();
    expect(sent[0]?.body).toEqual({
      slots: [MOCK_HEALTH_SLOT_ID, MOCK_SCRATCH_SLOT_ID, MOCK_LEDGER_SLOT_ID],
    });

    // To every slot.
    await row(page, name).getByRole("button", { name: t.widen, exact: true }).click();
    await dialog.getByLabel(t.issueAll).check();
    expect(await dialog.getByLabel("ledger").count()).toBe(0);
    await send(page, t.submit).click();
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1]?.body).toEqual({ slots: "all" });
    await page.context().close();
  },
  T,
);

it(
  "a range that cannot be read sends nothing",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/connections");
    const one = row(page, "Health sync connector");
    await one.waitFor();
    await page.route("**/web/connections?*", (r) =>
      r.fulfill({ status: 503, json: { error: { code: "busy", message: "x" } } }),
    );
    await one.getByRole("button", { name: t.widen, exact: true }).click();
    await dialogOf(page).getByText(t.unreadFirst).waitFor();
    expect(await send(page, t.submit).isDisabled()).toBe(true);
    await page.context().close();
  },
  T,
);

it(
  "one that was being carried out is told as an earlier status once it cannot be read",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/slots");
    await statusIs(page, "executing");
    await button(page, t.export).click();
    await send(page, t.submit).click();
    await asked(page).getByText(t.executing).waitFor();
    await page.unroute("**/web/confirmations/*");
    await page.route("**/web/confirmations/*", (r) => r.abort());
    await asked(page).getByText(t.wasExecuting).waitFor();
    expect(await asked(page).getByText(t.executing).count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "a narrowing with no answer may have been done, and the dialog says so",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/connections");
    await page.route("**/web/connections/*", (r) => r.fulfill({ status: 502, body: "x" }));
    await row(page, "Desktop assistant")
      .getByRole("button", { name: s.connectionNarrow, exact: true })
      .click();
    await dialogOf(page).getByLabel("health").uncheck();
    await send(page, s.connectionNarrow).click();
    await dialogOf(page).getByText(t.noAnswerNarrow).waitFor();
    expect(await dialogOf(page).getByText(t.noAnswer).count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "a narrowing that waits is shown as waiting, not as an error",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/connections");
    const sent = sentBy(page);
    await statusIs(page, "waiting");
    await page.route("**/web/connections/*", (r) => waits(r));
    await row(page, "Desktop assistant")
      .getByRole("button", { name: s.connectionNarrow, exact: true })
      .click();
    await dialogOf(page).getByLabel("health").uncheck();
    await send(page, s.connectionNarrow).click();
    await page.locator(".wv-told:focus", { hasText: t.recordedWider }).waitFor();
    await asked(page).getByText(t.titleUpdate("Desktop assistant")).waitFor();
    expect(sent[0]?.key).toMatch(/^[0-9a-f]{32}$/);
    await page.context().close();
  },
  T,
);

it(
  "a policy: what changes is written out, only the changed keys are sent, and the page shows the new one",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(`/slots/${MOCK_LEDGER_SLOT_ID}`);
    const sent = sentBy(page);
    await page.getByText(t.policyAutoAll).waitFor();
    await button(page, t.policyChange).click();
    const dialog = dialogOf(page);
    await dialog.getByText(t.policyNoChange).waitFor();
    expect(await send(page, t.submit).isDisabled()).toBe(true);
    // Turned over and back is no change.
    const table = dialog.getByLabel(t.classes.add_table, { exact: true });
    await table.uncheck();
    await dialog.getByText(t.policyFromNow(t.classes.add_table)).waitFor();
    await table.check();
    await dialog.getByText(t.policyNoChange).waitFor();
    await table.uncheck();
    await dialog.getByLabel(t.policyUndo).check();
    await dialog.getByText(t.policyFromNow(t.policyUndo)).waitFor();
    await send(page, t.submit).click();
    await asked(page).getByText(t.titlePolicy("ledger")).waitFor();
    expect(sent).toMatchObject([
      {
        method: "PUT",
        path: "/web/slots/ledger/policy",
        body: {
          auto_apply: [
            "add_derived_table",
            "add_optional_field",
            "description",
            "rename_unused",
            "loosen_constraint",
            "duplicate_keys",
            "restructure_unused",
          ],
          undo_revoke_others: "user_confirms",
        },
      },
    ]);
    await asked(page).getByText(t.donePolicy("ledger")).waitFor();
    await page.locator(".wv-policy").getByText(t.policyUndoOn).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "an export: no parameters, its page to confirm it on, and its end is not said to be here",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/slots");
    const sent = sentBy(page);
    await page.route("**/web/export", (r) =>
      waits(r, { confirm_url: "https://saveslot.example/confirm/x" }),
    );
    await statusIs(page, "waiting");
    await button(page, t.export).click();
    await send(page, t.submit).click();
    const link = asked(page).getByRole("link", { name: t.openPage });
    await link.waitFor();
    expect(await link.getAttribute("href")).toBe("https://saveslot.example/confirm/x");
    expect(sent.map((x) => [x.method, x.path, x.body])).toEqual([["POST", "/web/export", {}]]);
    await statusIs(page, "executed");
    await asked(page).getByText(t.doneExport).waitFor();
    expect(await asked(page).getByRole("link").count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "a status that cannot be read, and one the service has no more, are not told as expired",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/slots");
    let gone = false;
    await page.route("**/web/confirmations/*", (r) =>
      gone
        ? r.fulfill({ status: 404, json: { error: { code: "not_found", message: "x" } } })
        : r.fulfill({ status: 503, json: { error: { code: "busy", message: "x" } } }),
    );
    await button(page, t.export).click();
    await send(page, t.submit).click();
    await asked(page).getByText(t.unread).waitFor();
    // It may have been confirmed elsewhere since: only as what was read last.
    await asked(page).getByText("When last read, it waited").waitFor();
    expect(await asked(page).getByText("Not done yet").count()).toBe(0);
    gone = true;
    await asked(page).getByText(t.unknownExport).waitFor();
    expect(await asked(page).getByText(t.unread).count()).toBe(0);
    await page.context().close();
  },
  T,
);

it.for([
  ["rejected", t.notDone.rejected],
  ["expired", t.notDone.expired],
  ["voided", t.notDone.voided],
] as const)("one that is %s was not done, and is read no more", { timeout: T }, async (x, ctx) => {
  if (skipped()) return ctx.skip();
  const page = await open("/slots");
  let reads = 0;
  await statusIs(page, x[0]);
  page.on("request", (r) => {
    if (r.url().includes("/web/confirmations/")) reads += 1;
  });
  await button(page, t.export).click();
  await send(page, t.submit).click();
  await asked(page).getByText(x[1]).waitFor();
  await page.waitForTimeout(3_500);
  expect(reads).toBe(1);
  await page.context().close();
});

it.for(["/connections", "/slots", `/slots/${MOCK_LEDGER_SLOT_ID}`])(
  "the buttons fit a phone's width: %s",
  { timeout: T },
  async (path, ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(path);
    await page.setViewportSize({ width: 390, height: 800 });
    for (const lang of ["en", "zh-CN"]) {
      await page.evaluate((x) => localStorage.setItem("saveslot.web.locale.v1", x), lang);
      await page.reload();
      const words = getStrings(lang === "en" ? "en" : "zh-CN").asked;
      const name =
        path === "/slots"
          ? words.export
          : path === "/connections"
            ? words.issue
            : words.policyChange;
      await button(page, name).waitFor();
      for (const b of await page.locator("main button:visible").all()) {
        const box = await b.boundingBox();
        expect((box?.x ?? 0) + (box?.width ?? 0), await b.innerText()).toBeLessThanOrEqual(390);
      }
    }
    await page.context().close();
  },
);

it.for([
  ["/connections", t.issue],
  [`/slots/${MOCK_LEDGER_SLOT_ID}`, t.policyChange],
] as const)(
  "on a short screen a dialog scrolls and its buttons stay in view: %s",
  { timeout: T },
  async ([path, name], ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(path);
    await page.setViewportSize({ width: 390, height: 667 });
    await button(page, name).click();
    const last = dialogOf(page).getByText(t.notYet);
    await last.waitFor();
    if (path !== "/connections") await dialogOf(page).getByText(t.policyNoChange).waitFor();
    if (path === "/connections") {
      await dialogOf(page).getByLabel(t.issueSome).check();
      await dialogOf(page).getByLabel("scratch").waitFor();
    }
    const body = dialogOf(page).locator(".wv-drawer-body");
    expect(
      await body.evaluate((e) => {
        const { scrollHeight, clientHeight } = e as unknown as Record<string, number>;
        return Number(scrollHeight) > Number(clientHeight);
      }),
    ).toBe(true);
    // What says that nothing is done yet is there too, without scrolling.
    for (const x of [last, send(page, s.cancel), send(page, t.submit)]) {
      const box = await x.boundingBox();
      expect(box).not.toBeNull();
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(667);
    }
    await page.context().close();
  },
);

// Last: it signs the mock's session out.
it(
  "a session that cannot confirm in the browser: each of the four says so before anything is filled in, and what waits has no link there",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/connections");
    const words = dialogOf(page).getByText(t.notHere);
    await button(page, t.issue).click();
    await dialogOf(page).getByLabel(t.issueName).waitFor();
    expect(await words.count()).toBe(0);
    await page.route("**/web/session", async (r) => {
      const a = await r.fetch();
      await r.fulfill({ response: a, json: { ...(await a.json()), confirms_in_browser: false } });
    });
    await page.reload();
    const told = async () => {
      await words.waitFor();
      // What is read first moves the dialog, which is centered, when it comes: both are measured
      // after it, and at once.
      await dialogOf(page).getByText(s.loading, { exact: true }).waitFor({ state: "detached" });
      const FIRST = "input, fieldset, p";
      const [at, first] = await dialogOf(page)
        .locator(`.wv-not-here, ${FIRST}`)
        .evaluateAll(
          // biome-ignore lint/suspicious/noExplicitAny: elements of the page; no DOM types here.
          (all: any[], of) =>
            of.map((x) => all.find((e) => e.matches(x))?.getBoundingClientRect().y as number),
          [".wv-not-here", FIRST],
        );
      expect(at).toBeLessThan(first ?? 0);
      const note = dialogOf(page).locator(".wv-not-here");
      expect(await note.locator("code").innerText()).toBe("saveslot approve");
      expect(await note.getByRole("button", { name: s.pendingCopyCommand }).count()).toBe(1);
    };
    const closed = async () => {
      await send(page, s.cancel).click();
      await dialogOf(page).waitFor({ state: "detached" });
    };
    await page.getByRole("button", { name: t.widen, exact: true }).first().click();
    await told();
    await closed();
    await page.goto(new URL("/slots", page.url()).href);
    await button(page, t.export).click();
    await told();
    await closed();
    await page.goto(new URL(`/slots/${MOCK_LEDGER_SLOT_ID}`, page.url()).href);
    await button(page, t.policyChange).click();
    await told();
    await closed();
    await page.goto(new URL("/connections", page.url()).href);
    await button(page, t.issue).click();
    await told();
    // It can be asked for all the same.
    await dialogOf(page).getByLabel(t.issueName).fill("Script");
    await dialogOf(page).getByLabel("saveslot.read").check();
    await dialogOf(page).getByLabel(t.issueAll).check();
    await send(page, t.submit).click();
    await asked(page).getByText(t.inTerminal).waitFor();
    expect(await asked(page).getByRole("link").count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "signing out tells what is voided from what goes on",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/slots");
    await statusIs(page, "waiting");
    await button(page, t.export).click();
    await send(page, t.submit).click();
    await asked(page).waitFor();
    await button(page, s.signOut).click();
    await dialogOf(page).getByText(t.leaveWaiting(1)).waitFor();
    await dialogOf(page).getByRole("button", { name: s.cancel }).click();
    await page.unroute("**/web/confirmations/*");
    await statusIs(page, "executing");
    await page.getByRole("link", { name: s.navConnections, exact: true }).click();
    await button(page, s.signOut).click();
    // Read again as the dialog opens, on a page that does not show it.
    await dialogOf(page).getByText(t.leaveExecuting(1)).waitFor();
    expect(await dialogOf(page).getByText(t.leaveWaiting(1)).count()).toBe(0);
    await send(page, s.signOut).click();
    await page.getByRole("heading", { name: s.signedOutTitle }).waitFor();
    await page.context().close();
  },
  T,
);
