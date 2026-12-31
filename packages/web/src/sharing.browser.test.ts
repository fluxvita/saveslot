// Sharing an Artifact (docs/spec/13-web-viewer/05-browsing.md «Sharing»), in a real browser: what the
// owner is told and sends, and what the person it is shared with sees, and no longer sees.

import type { Page } from "playwright";
import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import { ARTIFACTS } from "./mock/fixtures.ts";
import { MOCK_ACCEPTANCE, MOCK_NOT_OPENED, MOCK_PAUSED, MOCK_RESTORED } from "./mock/sharing.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const { open, skipped, store } = viewerOnMock();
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
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });
const sharing = (page: Page) => dialog(page, t.shareWhat(SPENDING.title));
const person = (page: Page, name: string) => page.locator(".wv-share-person", { hasText: name });
const told = (page: Page, text: string) =>
  page.locator(".wv-share-told:focus", { hasText: text }).waitFor();

/** What changes something, or makes a link: every call of sharing but the reads. */
function sentBy(page: Page) {
  const sent: string[] = [];
  page.on("request", (r) => {
    const { pathname: path } = new URL(r.url());
    if (r.method() !== "GET" && path.startsWith(`/web${HOME}/`) && !path.endsWith("/evaluate"))
      sent.push(
        [r.method(), path.slice(`/web${HOME}`.length), r.postData()].filter(Boolean).join(" "),
      );
  });
  return sent;
}
/** Until it has been read, it shows what the page read. */
async function openSharing(page: Page) {
  const read = page.waitForResponse((r) => r.url().endsWith("/shares"));
  await button(page, t.share).click();
  await read;
  await sharing(page).getByText(t.access, { exact: true }).waitFor();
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
    expect(await cards.nth(0).textContent()).toContain(t.from("jo***@example.com"));
    expect(await cards.nth(1).textContent()).toContain(t.notAvailable);
    expect(await cards.nth(1).textContent()).toContain(t.from("jo***@example.com"));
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
  "adding a person: one press, at once, with the link to send; a refusal keeps the address",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    const sent = sentBy(page);
    await openSharing(page);
    const d = sharing(page);
    await d.getByText(t.shownAs("al***@example.com")).waitFor();
    const add = d.getByRole("button", { name: t.add, exact: true });
    expect(await add.isDisabled()).toBe(true);

    let refusal: Record<string, unknown> | undefined = {
      code: "confirmation_mismatch",
      reason: "changed",
    };
    await page.route(`**${SHARES}`, (r) =>
      r.request().method() === "POST" && refusal !== undefined
        ? r.fulfill({ status: 409, json: { error: { message: "x", ...refusal } } })
        : r.fallback(),
    );
    const email = d.getByLabel(t.email);
    await email.fill(" lin@example.com ");
    await email.press("Enter");
    await d.getByText(t.changedNow).waitFor();
    expect(await email.inputValue()).toBe("lin@example.com");
    refusal = { code: "invalid_argument", reason: "own_email" };
    await add.click();
    await d.getByText(t.refused["own_email"] as string).waitFor();
    refusal = undefined;
    await add.click();
    await told(page, t.added("lin@example.com"));
    await d.locator(".wv-share-told").getByRole("button", { name: t.copyLink }).waitFor();
    await person(page, "lin@example.com").getByText(t.shareStates.not_opened).waitFor();
    expect(await email.inputValue()).toBe("");
    const asked = `POST /shares {"email":"lin@example.com","acceptance":"${MOCK_ACCEPTANCE}"}`;
    // The link is made on opening, there being none, and once only.
    expect(sent).toEqual(["POST /link", asked, asked, asked]);
    // Nothing waits to be confirmed, and no other page is gone to.
    expect(await page.locator(".wv-asked").count()).toBe(0);
    expect(new URL(page.url()).pathname).toBe(HOME);
    await page.context().close();
  },
  T,
);

it(
  "anyone with the link: asked about once with what it shows, said at the head of the page, and stopped without asking",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    await openSharing(page);
    const sent = sentBy(page);
    const d = sharing(page);
    const anyone = d.getByRole("radio", { name: t.accessAnyone });
    const only = d.getByRole("radio", { name: t.accessAdded });
    await anyone.click();
    const ask = dialog(page, t.publishTitle);
    for (const words of [...t.publishKey, t.publishSameLink, t.publishSummary])
      await ask.getByText(words).waitFor();
    await ask.getByText(t.publishCacheTitle, { exact: true }).click();
    await ask.getByText(t.publishCacheNote).waitFor();
    await ask.locator(".wv-share-gives > summary").click();
    // Block-first view shows visible blocks and page display labels.
    await ask.locator(".wv-share-block-title", { hasText: "Recent entries" }).waitFor();
    await ask.locator(".wv-share-col", { hasText: /^Merchant$/ }).waitFor();
    await ask
      .locator(".wv-share-block-title", { hasText: t.blockTypes["stats"] as string })
      .waitFor();
    // Real underlying field names stay one step further in, under the explicit toggle.
    expect(await ask.locator(".wv-share-raw-col", { hasText: "limit_amount" }).isVisible()).toBe(
      false,
    );
    await ask.getByText(t.givesRawToggle, { exact: true }).click();
    await ask.locator(".wv-share-raw-col", { hasText: "limit_amount" }).waitFor();
    // Whoever has the link switches no parameter.
    expect(await ask.getByText(t.params).count()).toBe(0);
    await ask.getByRole("button", { name: s.cancel }).click();
    // Chosen in the dialog only once it is done.
    expect(await only.isChecked()).toBe(true);
    expect(sent).toEqual([]);

    await anyone.click();
    await ask.getByRole("button", { name: t.publish }).click();
    await told(page, t.published);
    await expect.poll(() => anyone.isChecked()).toBe(true);
    // No redundant third "anyone with the link" paragraph below the radio when active.
    expect(await d.locator(".wv-share-public-note").count()).toBe(0);
    // When public, specific people stay folded until expanded; expanding shows sharer identity for adding.
    const peopleFold = d.locator(".wv-share-people-fold");
    expect(await peopleFold.getAttribute("open")).toBeNull();
    await peopleFold.locator("> summary").click();
    await peopleFold.getByText(t.shownAs("al***@example.com")).waitFor();
    // One removed can see it all the same, and that is said.
    await person(page, "robin@")
      .getByRole("button", { name: t.removeWho("robin@example.com") })
      .click();
    const remove = dialog(page, t.removeWho("robin@example.com"));
    await remove.getByText(t.removeStillPublic).waitFor();
    await remove.getByRole("button", { name: t.remove, exact: true }).click();
    await told(page, t.removeStillPublic);
    await d.getByRole("button", { name: s.close }).click();
    await page.locator(".wv-share-line", { hasText: t.seenByAnyone }).waitFor();

    await openSharing(page);
    await only.click();
    await told(page, t.unpublished);
    await expect.poll(() => only.isChecked()).toBe(true);
    expect(sent).toEqual([
      `POST /public {"acceptance":"${MOCK_ACCEPTANCE}"}`,
      `DELETE /shares/${MOCK_NOT_OPENED}`,
      "DELETE /public",
    ]);
    await d.getByRole("button", { name: s.close }).click();
    await expect.poll(() => page.getByText(t.seenByAnyone).count()).toBe(0);

    // When no link or prior share existed, publishing does not warn about reusing an old link.
    await page.route(`**${SHARES}`, async (r) => {
      if (r.request().method() !== "GET") return r.fallback();
      const body = await (await r.fetch()).json();
      const { link: _l, public: _p, ...rest } = body;
      await r.fulfill({ json: { ...rest, shares: [] } });
    });
    await openSharing(page);
    await d.getByRole("radio", { name: t.accessAnyone }).click();
    const freshAsk = dialog(page, t.publishTitle);
    await freshAsk.getByText(t.publishSummary).waitFor();
    expect(await freshAsk.getByText(t.publishSameLink).count()).toBe(0);
    await freshAsk.getByRole("button", { name: s.cancel }).click();
    await page.context().close();
  },
  T,
);

it(
  "the head of the page merges sharing status cleanly; resuming is inline on the paused share, and one that ended is only taken off the list",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    const line = page.locator(".wv-share-line");
    await line.getByText(t.seenByPeople(1)).waitFor();
    await line.getByText(t.seenAttention(2)).waitFor();
    expect(await line.locator("button").count()).toBe(1);
    await line.locator("button").click();
    await person(page, "kim@example.com").getByText(t.shareStates.restored).waitFor();
    const sam = person(page, "sam@example.com");
    await sam.getByText(t.shareStates.paused).waitFor();
    const sent = sentBy(page);
    await sam.getByRole("button", { name: t.resumeWhoAction("sam@example.com") }).click();
    const ask = dialog(page, t.resumeTitle);
    await ask.getByText(t.queryChanged("By category")).waitFor();
    await ask.getByText(t.resumeWho("sam@example.com")).waitFor();
    // Folded until it is asked for.
    expect(await ask.getByText("WHERE amount < 100").isVisible()).toBe(false);
    await ask.getByText(t.changes, { exact: true }).click();
    const words = (await ask.textContent()) ?? "";
    for (const x of [
      "WHERE amount < 100",
      t.param("period"),
      t.columnsAdded("by_category.total"),
      t.tableChanged("ledger.expense", ["fields"]),
      t.timezone,
    ])
      expect(words).toContain(x);
    await ask.getByRole("button", { name: t.resume }).click();
    await told(page, t.resumed);
    await sam.getByText(t.shareStates.active).waitFor();

    const kim = person(page, "kim@example.com");
    expect(await kim.getByRole("button", { name: t.removeWho("kim@example.com") }).count()).toBe(0);
    await kim.getByRole("button", { name: t.takeOff }).click();
    await dialog(page, t.takeOff).getByText(t.takeOffWhat).waitFor();
    await dialog(page, t.takeOff).getByRole("button", { name: t.takeOff }).click();
    await told(page, t.takenOff);
    await expect.poll(() => kim.count()).toBe(0);
    expect(sent.filter((x) => x !== "POST /link")).toEqual([
      `POST /shares {"share":"${MOCK_PAUSED}","acceptance":"resume-1"}`,
      `DELETE /shares/${MOCK_RESTORED}`,
    ]);
    await page.context().close();
  },
  T,
);

it(
  "changed after it was looked at: said with what it gives before anything is sent, and after a refusal; then what was shown is sent",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const mock = store().sharing;
    const page = await open(HOME);
    const sent = sentBy(page);
    const posts = () => sent.filter((x) => x.startsWith("POST /shares "));
    await openSharing(page);
    const d = sharing(page);
    const notice = d.getByRole("alert").getByText(t.changedSince(t.preview));
    const add = d.getByRole("button", { name: t.add, exact: true });
    // Notes about adding a person stay hidden until someone starts adding.
    expect(await d.locator(".wv-share-add-note").count()).toBe(0);
    await d.getByLabel(t.email).fill("ivy@example.com");
    await d.getByText(t.sharedNote).waitFor();
    expect(await notice.count()).toBe(0);
    await d.getByRole("button", { name: s.close }).click();

    // By somebody else, while the page is open: seen on opening the dialog again.
    mock.content = 2;
    await openSharing(page);
    await notice.waitFor();
    await d.locator(".wv-share-block-title", { hasText: "By category" }).waitFor();
    // And once more, after that was read: refused, and what there is now is shown.
    mock.content = 3;
    await d.getByLabel(t.email).fill("ivy@example.com");
    const reread = page.waitForResponse(
      (r) => r.url().endsWith("/shares") && r.request().method() === "GET",
    );
    await add.click();
    await d.getByText(t.changedNow).waitFor();
    await reread;
    await notice.waitFor();
    await d.getByRole("button", { name: t.add, exact: true, disabled: false }).click();
    await told(page, t.added("ivy@example.com"));
    // Shown, and agreed to: not said again.
    await expect.poll(() => notice.count()).toBe(0);
    expect(posts()).toEqual(
      [2, 3].map((n) => `POST /shares {"email":"ivy@example.com","acceptance":"accept-${n}"}`),
    );
    mock.content = 1;
    await page.context().close();
  },
  T,
);

it(
  "nothing is sent while it is being read again, and the page is read with it",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    await openSharing(page);
    const d = sharing(page);
    await d.getByRole("button", { name: s.close }).click();
    let go = () => {};
    const held = new Promise<void>((r) => {
      go = r;
    });
    await page.route(`**${SHARES}`, async (r) => {
      await held;
      await r.fallback();
    });
    await button(page, t.share).click();
    await d.getByLabel(t.email).fill("ivy@example.com");
    const add = d.getByRole("button", { name: t.add, exact: true });
    expect(await add.isDisabled()).toBe(true);
    const artifact = page.waitForRequest((r) => new URL(r.url()).pathname === `/web${HOME}`);
    go();
    await artifact;
    await expect.poll(() => add.isDisabled()).toBe(false);
    await page.context().close();
  },
  T,
);

it(
  "added again: who is paused is said not to see it, who can see it is; no answer is not said to be a failure",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const mock = store().sharing;
    const were = mock.shares;
    const share = { added_at: "2026-12-10T10:00:00.000Z" };
    mock.shares = [
      { ...share, share: "sh_1", state: "paused", email: "ada@example.com", acceptance: "a1" },
      { ...share, share: "sh_2", state: "active", email: "max@example.com", account: "Max" },
    ];
    const page = await open(HOME);
    await openSharing(page);
    const d = sharing(page);
    const add = async (email: string) => {
      await d.getByLabel(t.email).fill(email);
      await d.getByRole("button", { name: t.add, exact: true }).click();
    };
    await add("ada@example.com");
    await told(page, t.addedNotSeen("ada@example.com", t.shareStates.paused, true));
    await add("max@example.com");
    await told(page, t.addedBefore("max@example.com"));

    await page.route(`**${SHARES}`, (r) =>
      r.request().method() === "POST" ? r.abort() : r.fallback(),
    );
    await add("ivy@example.com");
    await d.getByText(t.addNoAnswer).waitFor();
    mock.shares = were;
    await page.context().close();
  },
  T,
);

it(
  "removed, and the list not read again: that is said, and not that they see nothing",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const mock = store().sharing;
    const were = mock.shares;
    mock.shares = [{ share: "sh_1", state: "active", email: "max@example.com", account: "Max" }];
    const page = await open(HOME);
    await openSharing(page);
    await person(page, "max@")
      .getByRole("button", { name: t.removeWho("max@example.com") })
      .click();
    let reads = 0;
    await page.route(`**${SHARES}`, (r) => (reads++ === 0 ? r.abort() : r.fallback()));
    await dialog(page, t.removeWho("max@example.com"))
      .getByRole("button", { name: t.remove, exact: true })
      .click();
    await told(page, t.removedUnread("max@example.com"));
    mock.shares = were;
    await page.context().close();
  },
  T,
);

it(
  "resuming two, the second refused: who was resumed is said, and not that nothing was done",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    const share = { state: "paused", added_at: "2026-12-10T10:00:00.000Z" };
    const two = [
      { ...share, share: "sh_1", email: "ada@example.com", acceptance: "a1" },
      { ...share, share: "sh_2", email: "max@example.com", acceptance: "a2" },
    ];
    let posts = 0;
    await page.route(`**${SHARES}`, async (r) => {
      if (r.request().method() === "POST") {
        posts++;
        if (posts > 1)
          return r.fulfill({
            status: 409,
            json: { error: { code: "confirmation_mismatch", message: "x" } },
          });
        two[0] = {
          ...share,
          state: "active",
          share: "sh_1",
          email: "ada@example.com",
          acceptance: "",
        };
        return r.fulfill({ json: { share: two[0] } });
      }
      const now = await (await r.fetch()).json();
      return r.fulfill({ json: { ...now, shares: two } });
    });
    await openSharing(page);
    await sharing(page)
      .getByRole("button", { name: t.resumeAll(2) })
      .click();
    const ask = dialog(page, t.resumeTitle);
    await ask.getByText(t.resumeWho("ada@example.com, max@example.com")).waitFor();
    await ask.getByRole("button", { name: t.resume }).click();
    await ask.getByText(t.resumedSome("ada@example.com")).waitFor();
    expect(await ask.getByText(t.changedNow).count()).toBe(0);
    // What is asked now is the one that is left.
    await ask.getByText(t.resumeWho("max@example.com"), { exact: true }).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "the link: copied, given to copy by hand when that is refused, reset after asking, and reset first when it is lost",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    await page.evaluate(`{
      globalThis.kept = [];
      globalThis.refuse = false;
      const writeText = async (x) => {
        if (globalThis.refuse) throw new Error("no");
        kept.push(x);
      };
      Object.defineProperty(navigator, "clipboard", { value: { writeText } });
    }`);
    const kept = () => page.evaluate<string[]>("kept");
    await openSharing(page);
    const d = sharing(page);
    await d.getByRole("button", { name: t.copyLink }).click();
    await d.getByRole("button", { name: t.copied }).waitFor();
    const [first] = await kept();
    expect(first).toMatch(/\/s\/#t=/);
    await d.getByText(t.more, { exact: true }).click();
    await d.getByRole("button", { name: t.reset }).click();
    const ask = dialog(page, t.resetTitle);
    for (const words of t.resetWhat) await ask.getByText(words).waitFor();
    await ask.getByRole("button", { name: t.reset }).click();
    await told(page, t.resetDone);
    // Another link: it is not said to be copied.
    await d.getByRole("button", { name: t.copyLink }).click();
    await expect.poll(async () => (await kept()).length).toBe(2);
    expect((await kept())[1]).not.toBe(first);
    await d.getByRole("button", { name: s.close }).click();

    await page.evaluate("globalThis.refuse = true");
    await openSharing(page);
    await d.getByRole("button", { name: t.copyLink }).click();
    expect(await d.getByLabel(t.copyByHand).inputValue()).toBe((await kept())[1]);
    await d.getByRole("button", { name: s.close }).click();

    await page.route(`**${SHARES}`, async (r) => {
      const { link: _, ...rest } = await (await r.fetch()).json();
      await r.fulfill({ json: { ...rest, link_lost: true } });
    });
    await openSharing(page);
    await d.getByText(t.linkLost).waitFor();
    expect(await d.getByRole("button", { name: t.copyLink }).count()).toBe(0);
    await d.getByRole("button", { name: t.reset }).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "its address opens the dialog and does nothing else; closed, it does not open again",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(`${HOME}#share&email=eve@example.com&access=anyone`);
    const sent = sentBy(page);
    const d = sharing(page);
    await d.getByText(t.access, { exact: true }).waitFor();
    expect(await d.getByLabel(t.email).inputValue()).toBe("");
    expect(await d.getByRole("radio", { name: t.accessAdded }).isChecked()).toBe(true);
    expect(await page.getByRole("dialog").count()).toBe(1);
    await page.keyboard.press("Escape");
    await d.waitFor({ state: "detached" });
    expect(new URL(page.url()).hash).not.toContain("share");
    await page.reload();
    await button(page, t.share).waitFor();
    expect(await page.getByRole("dialog").count()).toBe(0);
    // Gone to while the page is there.
    await page.evaluate("location.hash = 'share'");
    await d.waitFor();
    expect(sent.filter((x) => x !== "POST /link")).toEqual([]);
    await page.context().close();
  },
  T,
);

it(
  "what they will see is shown; not read, nothing can be sent; and where nobody can be added it is said before anything is typed",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    await openSharing(page);
    const d = sharing(page);
    await d.getByRole("button", { name: t.preview }).click();
    const seen = dialog(page, t.preview);
    await seen.getByRole("heading", { name: SPENDING.title }).waitFor();
    await seen.getByText(t.from("al***@example.com")).waitFor();
    await seen.getByRole("button", { name: s.close }).click();
    await d.getByRole("button", { name: s.close }).click();

    await page.route(`**${SHARES}`, async (r) => {
      const { shown_as: _, ...rest } = await (await r.fetch()).json();
      await r.fulfill({ json: { ...rest, can_add: false } });
    });
    await openSharing(page);
    await d.getByText(t.cannotAdd).waitFor();
    expect(await d.getByLabel(t.email).count()).toBe(0);
    await d.getByRole("button", { name: s.close }).click();

    await page.route(`**${SHARES}`, (r) => r.abort());
    await button(page, t.share).click();
    await d.getByRole("alert").getByText(t.sharesUnread).waitFor();
    expect(await d.getByRole("radio").count()).toBe(0);
    expect(await d.getByRole("button", { name: t.copyLink }).count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "one's own name: changed and cleared from the header",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    const saved: unknown[] = [];
    page.on("request", (r) => {
      if (r.method() === "PATCH" && r.url().endsWith("/web/tenant")) saved.push(r.postDataJSON());
    });
    const mine = dialog(page, t.own.title);
    const save = mine.getByRole("button", { name: t.own.save });
    const account = page.locator(".wv-user-pill");
    await account.click();
    await mine.getByText(t.own.without).waitFor();
    await mine.getByLabel(t.own.label).fill("x".repeat(65));
    await mine.getByText(t.own.tooLong(64)).waitFor();
    expect(await save.isDisabled()).toBe(true);
    await mine.getByLabel(t.own.label).fill(" Robin ");
    await mine.getByLabel(t.own.label).press("Enter");
    await mine.waitFor({ state: "detached" });
    await account.click();
    await mine.getByLabel(t.own.label).waitFor();
    expect(await mine.getByLabel(t.own.label).inputValue()).toBe("Robin");
    await mine.getByLabel(t.own.label).fill("");
    await mine.getByRole("button", { name: t.own.clear }).click();
    await mine.waitFor({ state: "detached" });
    expect(saved).toEqual([{ user_name: "Robin" }, { user_name: null }]);
    await page.route("**/web/tenants", (r) => r.abort());
    await account.click();
    await mine.getByRole("alert").waitFor();
    expect(await save.isDisabled()).toBe(true);
    await page.context().close();
  },
  T,
);

it(
  "one that cannot be shared says why and offers nothing; deleting one says who no longer sees it, or that it is not known",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(`/artifacts/${BROKEN.id}`);
    await button(page, t.share).click();
    const d = dialog(page, t.shareWhat(BROKEN.title));
    await d.getByText(t.whyNot("share_unavailable")).waitFor();
    expect(await d.getByLabel(t.email).count()).toBe(0);
    expect(await d.getByRole("radio", { name: t.accessAnyone }).isDisabled()).toBe(true);
    await page.context().close();

    const other = await open(HOME);
    await button(other, s.moreActions).click();
    await button(other, s.deleteArtifact).click();
    await other.getByText(/^It is shared with \d+ (person|people)/).waitFor();
    await dialog(other, s.deleteTitle).getByRole("button", { name: s.cancel }).click();
    await other.route(`**${SHARES}`, (r) => r.abort());
    await button(other, s.moreActions).click();
    await button(other, s.deleteArtifact).click();
    await other.getByText(t.deleteUnread).waitFor();
    await other.context().close();
  },
  T,
);

it(
  "someone removed from an old list, and added again meanwhile, is not said to be gone",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    await openSharing(page);
    // One of its own: the tests share the mock's list.
    await sharing(page).getByLabel(t.email).fill("noa@example.com");
    await sharing(page).getByRole("button", { name: t.add, exact: true }).click();
    await told(page, t.added("noa@example.com"));
    await page.route(`**${SHARES}/*`, (r) => r.fulfill({ json: { withdrawn: true, share: "x" } }));
    await person(page, "noa@")
      .getByRole("button", { name: t.removeWho("noa@example.com") })
      .click();
    const remove = dialog(page, t.removeWho("noa@example.com"));
    await remove.getByRole("button", { name: t.remove, exact: true }).click();
    await told(page, t.addedAgain("noa@example.com"));
    await person(page, "noa@").waitFor();
    await page.context().close();
  },
  T,
);
