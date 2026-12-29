// Sharing an Artifact (docs/spec/13-web-viewer/05-browsing.md «Sharing»), in a real browser: what the
// owner is told and sends, and what the person it is shared with sees, and no longer sees.

import type { Page } from "playwright";
import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import { ARTIFACTS } from "./mock/fixtures.ts";
import { MOCK_INVITATION, MOCK_PAUSED, MOCK_RESTORED, MOCK_SHARED } from "./mock/sharing.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const { open, skipped } = viewerOnMock();
const s = getStrings("en");
const t = s.shared;
const [SPENDING, BROKEN] = ARTIFACTS.map((x) => x.summary) as [
  (typeof ARTIFACTS)[number]["summary"],
  (typeof ARTIFACTS)[number]["summary"],
];
const HOME = `/artifacts/${SPENDING.id}`;
const SHARES = `/web/artifacts/${SPENDING.id}/shares`;

const button = (page: Page, words: string) =>
  page.getByRole("button", { name: words, exact: true });
const drawer = (page: Page) => page.getByRole("dialog", { name: t.sharing });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const entry = (page: Page, name: string) => page.locator(".wv-share-entry", { hasText: name });

function sentBy(page: Page) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  page.on("request", (r) => {
    const { pathname: path } = new URL(r.url());
    if (r.method() !== "GET" && path.includes("/share"))
      sent.push({ method: r.method(), path, body: r.postDataJSON() });
  });
  return sent;
}
async function openDrawer(page: Page) {
  await button(page, s.moreActions).click();
  // The drawer reads again: until it has, it shows what the page read.
  const read = page.waitForResponse((r) => r.url().endsWith("/shares"));
  await page.locator(".wv-menu-item", { hasText: t.sharing }).click();
  await read;
  await drawer(page).getByText(t.invitations, { exact: true }).waitFor();
}

it(
  "the list: from the Artifacts, whose name it is, and what cannot be seen without why",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/artifacts");
    await button(page, t.heading).click();
    await page.getByRole("heading", { name: t.heading }).waitFor();
    const cards = page.locator(".wv-artifact-card");
    await cards.nth(2).waitFor();
    expect(await cards.nth(0).textContent()).toContain(SPENDING.title);
    expect(await cards.nth(0).textContent()).toContain(t.from("Jordan"));
    expect(await cards.nth(1).textContent()).toContain(t.notAvailable);
    expect(await cards.nth(1).textContent()).toContain(t.from("Jordan"));
    expect(await cards.nth(2).textContent()).toContain(t.unread);
    expect(await cards.nth(2).textContent()).toContain(t.fromNone);
    await page.route("**/web/shared", (r) => r.fulfill({ json: { shared: [] } }));
    await button(page, s.refreshNow).click();
    await page.getByRole("heading", { name: t.emptyTitle }).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "a share: shown with nothing that leads to the owner's data, kept when not updated, taken away when not available or withdrawn",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(`/shared/${MOCK_SHARED.shown}`);
    await page.getByRole("heading", { level: 1, name: SPENDING.title }).waitFor();
    await page.getByText(t.unverified).waitFor();
    // When the note was written, and not that data changed since: that is the owner's to know.
    await page.locator(".ss-insight-meta", { hasText: /^Written / }).waitFor();
    expect(await page.locator(".ss-insight-stale").count()).toBe(0);
    // Not a menu, a layout, a pending item, a record.
    expect(await button(page, s.moreActions).count()).toBe(0);
    expect(await button(page, s.editLayout).count()).toBe(0);
    expect(await page.locator(".wv-detail-page a").count()).toBe(0);
    const stored = await page.evaluate(() =>
      JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
    );
    expect(stored).not.toContain(SPENDING.title);

    let answer: Record<string, unknown> = {};
    let status = 200;
    await page.route("**/web/shared/*/evaluate", (r) => r.fulfill({ status, json: answer }));
    const refresh = page.locator(".wv-detail-page").getByRole("button", { name: /refresh/i });
    [status, answer] = [503, { error: { code: "unavailable", message: "x", retry_after: 1 } }];
    await refresh.first().click();
    await page.getByRole("alert").getByText("Could not be updated").waitFor();
    expect(await page.getByRole("heading", { level: 1, name: SPENDING.title }).count()).toBe(1);

    [status, answer] = [200, { share: MOCK_SHARED.shown, available: false }];
    await page.getByRole("alert").getByRole("button", { name: s.retry }).click();
    await page.getByRole("heading", { name: t.notAvailable }).waitFor();
    expect(await page.getByText(SPENDING.title).count()).toBe(0);

    [status, answer] = [404, { error: { code: "not_found", message: "x", reason: "share" } }];
    await button(page, s.retry).click();
    await page.getByTestId("unified-not-found").waitFor();
    await page.context().close();
  },
  T,
);

it(
  "the owner is told what to see to, and confirms who accepted with the code",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    const sent = sentBy(page);
    const notice = page.locator(".wv-banner", { hasText: t.pausedCount(1) });
    await notice.waitFor();
    expect(await notice.textContent()).toContain(t.acceptedCount(1));
    expect(await notice.textContent()).toContain(t.restoredCount(1));
    await notice.getByRole("button", { name: t.view }).click();
    await entry(page, "Robin").getByText(t.codeIs("K7M2QX")).waitFor();
    await entry(page, "Robin").getByRole("button", { name: t.confirm }).click();
    const d = dialog(page, t.confirm);
    await d.getByText("K7M2QX").waitFor();
    for (const words of [t.codeHint, t.live, t.agentWords, t.notTakenBack])
      await d.getByText(words).waitFor();
    await d.getByRole("button", { name: s.asked.submit }).click();
    await page.locator(".wv-asked h3:focus", { hasText: s.asked.titleShare("Robin") }).waitFor();
    expect(sent).toEqual([
      {
        method: "POST",
        path: `${SHARES}/confirm`,
        body: { invitation: MOCK_INVITATION, acceptance: "accept-1" },
      },
    ]);
    await page.getByText(s.asked.doneShare("Robin")).waitFor({ timeout: 30_000 });
    // Read again once it is done: it is no longer among what waits.
    await expect.poll(() => page.getByText(t.acceptedCount(1)).count()).toBe(0);
    await openDrawer(page);
    await entry(page, "Robin").getByText(t.shareStates.active).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "resuming shows all that changed; one that ended is taken off the list, not withdrawn",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    const sent = sentBy(page);
    await openDrawer(page);
    await entry(page, "Sam").getByRole("button", { name: t.resume }).click();
    const d = dialog(page, t.resume);
    await d.getByText(t.moreRows).waitFor();
    const words = (await d.textContent()) ?? "";
    for (const x of [
      "WHERE amount < 100",
      t.param("period"),
      t.columnsAdded("by_category.total"),
      t.tableChanged("ledger.expense", ["fields"]),
      t.timezone,
    ])
      expect(words).toContain(x);
    await d.getByRole("button", { name: s.cancel }).click();

    const kim = entry(page, "Kim");
    expect(await kim.getByRole("button", { name: t.withdraw, exact: true }).count()).toBe(0);
    await kim.getByRole("button", { name: t.takeOff }).click();
    await dialog(page, t.takeOff).getByText(t.takeOffWhat).waitFor();
    await dialog(page, t.takeOff).getByRole("button", { name: t.takeOff }).click();
    await page.locator(".wv-told:focus", { hasText: t.takenOff }).waitFor();
    await expect.poll(() => kim.count()).toBe(0);
    await entry(page, "Sam").getByRole("button", { name: t.withdraw, exact: true }).click();
    const w = dialog(page, t.withdraw);
    await w.getByText(t.withdrawShare("Sam")).waitFor();
    await w.getByRole("button", { name: t.withdraw }).click();
    await expect.poll(() => entry(page, "Sam").count()).toBe(0);
    expect(sent).toEqual([
      { method: "DELETE", path: `${SHARES}/${MOCK_RESTORED}`, body: null },
      { method: "DELETE", path: `${SHARES}/${MOCK_PAUSED}`, body: null },
    ]);
    await page.context().close();
  },
  T,
);

it(
  "one's own name: filled in from the invitation, changed and cleared from the header, and never needed to invite",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    const saved: unknown[] = [];
    page.on("request", (r) => {
      if (r.method() === "PATCH" && r.url().endsWith("/web/tenant")) saved.push(r.postDataJSON());
    });
    await openDrawer(page);
    await button(page, t.invite).click();
    const invite = dialog(page, t.invite);
    const mine = dialog(page, t.own.title);
    await invite.getByText(t.own.none).waitFor();
    await invite.getByRole("button", { name: t.own.fill }).click();
    const save = mine.getByRole("button", { name: t.own.save });
    await mine.getByLabel(t.own.label).fill("x".repeat(65));
    await mine.getByText(t.own.tooLong(64)).waitFor();
    expect(await save.isDisabled()).toBe(true);
    // By the keyboard too: this saves the name, and does not send the invitation below.
    await mine.getByLabel(t.own.label).fill(" Robin ");
    await mine.getByLabel(t.own.label).press("Enter");
    await invite.getByText("Robin", { exact: true }).waitFor();
    expect(await mine.count()).toBe(0);
    expect(await invite.getByRole("button", { name: s.asked.submit }).isEnabled()).toBe(true);
    await invite.getByRole("button", { name: s.cancel }).click();
    await drawer(page).getByRole("button", { name: s.close }).click();

    const account = page.locator(".wv-user-pill");
    await account.click();
    await mine.getByLabel(t.own.label).waitFor();
    expect(await mine.getByLabel(t.own.label).inputValue()).toBe("Robin");
    expect(await save.isDisabled()).toBe(true);
    await mine.getByLabel(t.own.label).fill("");
    await mine.getByRole("button", { name: t.own.clear }).click();
    await mine.waitFor({ state: "detached" });
    expect(saved).toEqual([{ user_name: "Robin" }, { user_name: null }]);

    // Not read: the invitation can be sent all the same, and the name cannot be changed.
    await page.route("**/web/tenants", (r) => r.abort());
    await account.click();
    await mine.getByRole("alert").waitFor();
    expect(await save.isDisabled()).toBe(true);
    await mine.getByRole("button", { name: s.cancel }).click();
    await openDrawer(page);
    await button(page, t.invite).click();
    await invite.getByText(t.own.unread).waitFor();
    expect(await invite.getByRole("button", { name: s.asked.submit }).isEnabled()).toBe(true);
    await page.context().close();
  },
  T,
);

it(
  "an invitation: nothing is sent when it cannot be read, open ones are named as limited, and the link is said to be elsewhere",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    const sent = sentBy(page);
    await openDrawer(page);
    await page.route(`**${SHARES}`, (r) =>
      r.request().method() === "GET" ? r.abort() : r.fallback(),
    );
    await button(page, t.invite).click();
    const d = dialog(page, t.invite);
    await d.getByRole("alert").waitFor();
    expect(await d.getByRole("button", { name: s.asked.submit }).isDisabled()).toBe(true);
    await d.getByRole("button", { name: s.cancel }).click();
    await page.unroute(`**${SHARES}`);

    let refused = false;
    await page.route(`**${SHARES}`, (r) => {
      if (r.request().method() !== "POST" || refused) return r.fallback();
      refused = true;
      return r.fulfill({
        status: 429,
        json: { error: { code: "rate_limited", message: "x", reason: "quota", retry_after: 7 } },
      });
    });
    await button(page, t.invite).click();
    // By the title of the block that shows it, and its query beside it.
    await d.getByText("By category: category, total").waitFor();
    await d.getByText(t.confirmLater).waitFor();
    await d.getByRole("button", { name: s.asked.submit }).click();
    await d.getByText(t.inviteQuota).waitFor();
    await d.getByRole("button", { name: s.asked.submit }).click();
    await page
      .locator(".wv-asked h3:focus", { hasText: s.asked.titleInvite(SPENDING.title) })
      .waitFor();
    // The service takes no body here: an empty object is one too.
    expect(sent.map((x) => x.body)).toEqual([null, null]);
    await page.getByText(s.asked.doneInvite).waitFor({ timeout: 30_000 });
    await openDrawer(page);
    await entry(page, t.nobodyYet).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "one that cannot be shared says why and offers nothing; deleting one says who no longer sees it, or that it is not known",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(`/artifacts/${BROKEN.id}`);
    await openDrawer(page);
    await drawer(page).getByText(t.whyNot("share_unavailable")).waitFor();
    expect(await button(page, t.invite).count()).toBe(0);
    await page.context().close();

    const other = await open(HOME);
    await button(other, s.moreActions).click();
    await button(other, s.deleteArtifact).click();
    await other.getByText(/^It is shared with \d+ account/).waitFor();
    await dialog(other, s.deleteTitle).getByRole("button", { name: s.cancel }).click();
    await other.route(`**${SHARES}`, (r) => r.abort());
    await button(other, s.moreActions).click();
    await button(other, s.deleteArtifact).click();
    await other.getByText(t.deleteUnread).waitFor();
    await other.context().close();
  },
  T,
);
