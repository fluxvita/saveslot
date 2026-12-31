// A page that is open when its session ends (docs/spec/13-web-viewer/02-sessions.md §2.3), in a real
// browser: when it signs in by itself and comes back, and when it leaves that to the person.

import type { Page } from "playwright";
import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import { againStrings } from "./i18n-again.ts";
import { MOCK_LEDGER_SLOT_ID, MOCK_TABLE_EXPENSES_ID } from "./mock/browsing-fixtures.ts";
import { ARTIFACTS } from "./mock/fixtures.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: the page's own; no DOM types here.
declare const document: any;
// biome-ignore lint/suspicious/noExplicitAny: the same.
declare const window: any;

const { open, skipped, store } = viewerOnMock();
const s = getStrings("en");
const a = againStrings("en");
const t = s.shared;
const { title, id } = (ARTIFACTS[0] as (typeof ARTIFACTS)[number]).summary;
const HOME = `/artifacts/${id}`;

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const heading = (page: Page) => page.getByRole("heading", { name: title, exact: true }).first();
const signedOut = (page: Page) => page.getByRole("heading", { name: s.signedOutTitle });
const leftByPerson = (page: Page) => page.getByRole("heading", { name: s.youSignedOut });
const expired = (page: Page) => page.getByRole("dialog", { name: a.title });

/** Ends the session as the service would, for every page. */
const end = (why?: "expired" | "invalid") => {
  store().signedOut = true;
  if (why === undefined) delete store().ended;
  else store().ended = why;
};
/** How often the page went to the login entry. */
function wentToSignIn(page: Page) {
  const went: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/oauth/web") went.push(r.url());
  });
  return went;
}
const show = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((x) => {
    Object.defineProperty(document, "visibilityState", { value: x, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
/** As the browser gives a page back that it had kept: it reads its session again. */
const restored = (page: Page) =>
  page.evaluate('dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))');

const ownSession = (page: Page) =>
  page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/web/session" && r.request().method() === "GET",
  );
/**
 * The session expires while the page is in the background, and the page has dealt with it: nothing
 * shows that, so another round trip of the page's is waited for, which ends after it.
 */
async function expiresHidden(page: Page) {
  await show(page, "hidden");
  end("expired");
  const answer = ownSession(page);
  await restored(page);
  expect((await answer).status()).toBe(401);
  await (await answer).finished();
  await page.evaluate("fetch('/index.html', { cache: 'no-store' }).then((r) => r.text())");
}

it(
  "an expired session: signs in by itself, back at the same address with its fragment, once",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(`${HOME}#kept=1`);
    await heading(page).waitFor();
    const went = wentToSignIn(page);
    end("expired");
    await button(page, s.refreshNow).click();
    await expect.poll(() => went.length, { timeout: 20_000 }).toBe(1);
    await heading(page).waitFor();
    expect(new URL(page.url()).pathname + new URL(page.url()).hash).toBe(`${HOME}#kept=1`);
    // Refused again right after: the button, and no going round.
    end("expired");
    await button(page, s.refreshNow).click();
    await signedOut(page).waitFor();
    expect(went).toHaveLength(1);
    await button(page, s.signInBtn).click();
    await heading(page).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "an Artifact comes back scrolled to the same place, with the blocks opened that were",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    // biome-ignore lint/suspicious/noExplicitAny: the mock's own answer, made longer for this case.
    const recent = (store().artifacts[0] as any).evaluation.queries.recent;
    const few = recent.rows;
    recent.rows = Array.from({ length: 40 }, (_, i) => [
      "2026-12-13",
      `Merchant ${i + 1}`,
      "10.00",
      "Confirmed",
      "good",
    ]);
    const page = await open(HOME);
    const went = wentToSignIn(page);
    const all = page.getByRole("button", { name: "Show 30 more" });
    const last = page.getByText("Merchant 40", { exact: true });
    const y = () => page.evaluate(() => Math.round(window.scrollY));
    await all.click();
    await last.scrollIntoViewIfNeeded();
    const place = await y();
    expect(place).toBeGreaterThan(400);
    end("expired");
    await restored(page);
    await expect.poll(() => went.length, { timeout: 20_000 }).toBe(1);
    await last.waitFor();
    await expect.poll(y, { timeout: 20_000 }).toBe(place);
    expect(await page.evaluate(() => sessionStorage.getItem("saveslot.left_as"))).toBeNull();
    // Another Artifact, then this one again: as any page opened.
    await page.evaluate(
      "history.pushState(null, '', '/artifacts'); dispatchEvent(new PopStateEvent('popstate'))",
    );
    await page.getByRole("link", { name: title }).first().click();
    await all.waitFor();
    expect(await last.count()).toBe(0);
    recent.rows = few;
    await page.context().close();
  },
  T,
);

it(
  "a table comes back with its filters",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(`/slots/${MOCK_LEDGER_SLOT_ID}/tables/${MOCK_TABLE_EXPENSES_ID}`);
    const went = wentToSignIn(page);
    await button(page, s.recordsAddFilter).click();
    await page.getByLabel(s.recordsFilterField, { exact: true }).selectOption("category");
    await page.getByLabel(s.recordsFilterValue, { exact: true }).selectOption("Dining");
    await button(page, s.browse.filterAdd).click();
    const chips = page.locator(".wv-filter-chip-text");
    await chips.waitFor();
    const before = await chips.innerText();
    end("expired");
    await restored(page);
    await expect.poll(() => went.length, { timeout: 20_000 }).toBe(1);
    await chips.waitFor();
    expect(await chips.innerText()).toBe(before);
    // Its value is nowhere in the address.
    expect(page.url()).not.toContain("Dining");
    await page.context().close();
  },
  T,
);

it(
  "a session that did not expire, or it is not known that it did: signed out, with the button",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    const went = wentToSignIn(page);
    for (const why of [undefined, "invalid"] as const) {
      await heading(page).waitFor();
      end(why);
      const before = went.length;
      await button(page, s.refreshNow).click();
      await signedOut(page).waitFor();
      expect(went).toHaveLength(before);
      await button(page, s.signInBtn).click();
    }
    await heading(page).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "in the background it waits, and asks again when it is seen: signed in elsewhere, it goes on",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    await heading(page).waitFor();
    const went = wentToSignIn(page);
    // Signed in in another tab meanwhile: it reads its session, then the Artifact anew.
    await expiresHidden(page);
    store().signedOut = false;
    let session = ownSession(page);
    const read = page.waitForResponse((r) => new URL(r.url()).pathname === `/web${HOME}` && r.ok());
    await show(page, "visible");
    expect((await session).status()).toBe(200);
    await read;
    await heading(page).waitFor();
    expect(went).toEqual([]);
    // Nobody did, this time.
    await expiresHidden(page);
    expect(went).toEqual([]);
    await show(page, "visible");
    await expect.poll(() => went.length, { timeout: 20_000 }).toBe(1);
    await heading(page).waitFor();
    // Voided while it was in the background: it stays signed out.
    await page.evaluate(() => sessionStorage.clear());
    await expiresHidden(page);
    end("invalid");
    session = ownSession(page);
    await show(page, "visible");
    expect((await session).status()).toBe(401);
    await signedOut(page).waitFor();
    expect(went).toHaveLength(1);
    store().signedOut = false;
    await page.context().close();
  },
  T,
);

it(
  "with something typed it stays, says so, and goes on once a new tab signed in",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/connections");
    await button(page, s.asked.issue).click();
    const name = page.getByRole("dialog", { name: s.asked.issue }).getByLabel(s.asked.issueName);
    await name.fill("Script");
    const went = wentToSignIn(page);
    end("expired");
    // The page's own long poll, or whatever asks next: here, coming back to it.
    await restored(page);
    await expired(page).waitFor();
    expect(went).toEqual([]);
    // Put away, what was typed is there to be read or copied.
    await button(page, a.later).click();
    expect(await name.inputValue()).toBe("Script");
    await restored(page);
    const tab = page.context().waitForEvent("page");
    await expired(page).getByRole("link", { name: a.elsewhere }).click();
    await (await tab).getByRole("heading", { name: s.connectionsHeading }).waitFor();
    await expired(page).waitFor({ state: "detached" });
    expect(await name.inputValue()).toBe("Script");
    expect(went).toEqual([]);
    await page.context().close();
  },
  T,
);

it(
  "the layout editor holds something unsaved; a search does not",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    const went = wentToSignIn(page);
    await button(page, s.editLayout).click();
    await page.getByRole("dialog", { name: s.layoutTitle }).waitFor();
    end("expired");
    await restored(page);
    await expired(page).waitFor();
    expect(went).toEqual([]);
    // Signed in on this page all the same: what was not saved is lost, as it says.
    await button(page, a.here).click();
    await expect.poll(() => went.length, { timeout: 20_000 }).toBe(1);
    await expired(page).waitFor({ state: "detached" });
    await heading(page).waitFor();
    // The search is shown where there are more than a few.
    const list = store().artifacts;
    const [one] = list;
    if (one === undefined) throw new Error("no Artifact in the mock");
    const more = Array.from({ length: 8 }, (_, i) => ({
      ...one,
      summary: { ...one.summary, id: `ar_${"B".repeat(15)}${i}` as typeof one.summary.id },
    }));
    list.push(...more);
    await page.goto(new URL("/artifacts", page.url()).href);
    await page.getByRole("searchbox").fill("spend");
    end("expired");
    await restored(page);
    await expect.poll(() => went.length, { timeout: 20_000 }).toBe(2);
    await page.getByRole("searchbox").waitFor();
    list.splice(-more.length);
    await page.context().close();
  },
  T,
);

it(
  "signing out, and a session that ends in the same moment: it does not sign in again",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/slots");
    await page.getByRole("heading", { name: s.slotsHeading }).waitFor();
    const went = wentToSignIn(page);
    end("expired");
    await button(page, s.signOut).click();
    await leftByPerson(page).waitFor();
    expect(went).toEqual([]);
    store().signedOut = false;
    await page.context().close();
  },
  T,
);

it(
  "signing out failed and the page is used on: what is typed when the session expires stays",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/connections");
    const went = wentToSignIn(page);
    await page.route("**/web/logout", (r) => r.fulfill({ status: 503, body: "" }));
    await button(page, s.signOut).click();
    await page.getByRole("alert").waitFor();
    await button(page, s.asked.issue).click();
    const name = page.getByRole("dialog", { name: s.asked.issue }).getByLabel(s.asked.issueName);
    await name.fill("Script");
    end("expired");
    await restored(page);
    await expired(page).waitFor();
    await button(page, a.later).click();
    expect(await name.inputValue()).toBe("Script");
    // With nothing to lose it is signed out, as the person wanted, and does not sign in by itself.
    await name.fill("");
    await page.keyboard.press("Escape");
    await restored(page);
    await leftByPerson(page).waitFor();
    expect(went).toEqual([]);
    end();
    store().signedOut = false;
    await page.context().close();
  },
  T,
);

it(
  "after signing out, a reload and a new tab stay signed out, until the person signs in",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/slots");
    await page.getByRole("heading", { name: s.slotsHeading }).waitFor();
    const went = wentToSignIn(page);
    // Kept before the service is told, whatever it answers.
    await page.route("**/web/logout", async (r) => {
      expect(await page.evaluate("localStorage.getItem('saveslot.signed_out')")).toBe("1");
      await r.continue();
    });
    await button(page, s.signOut).click();
    await leftByPerson(page).waitFor();
    await page.getByText(s.youSignedOutNote).waitFor();
    await page.reload();
    await leftByPerson(page).waitFor();
    const other = await page.context().newPage();
    const otherWent = wentToSignIn(other);
    await other.goto(new URL(HOME, page.url()).href);
    await leftByPerson(other).waitFor();
    expect([...went, ...otherWent]).toEqual([]);
    await button(other, s.signInBtn).click();
    await heading(other).waitFor();
    // From then on as before: one that expires signs in by itself, and so does a new page.
    await other.evaluate(() => sessionStorage.clear());
    end("expired");
    await button(other, s.refreshNow).click();
    await expect.poll(() => otherWent.length, { timeout: 20_000 }).toBe(2);
    await heading(other).waitFor();
    end();
    await page.goto(new URL(HOME, page.url()).href);
    await heading(page).waitFor();
    expect(went).toHaveLength(1);
    await page.context().close();
  },
  T,
);

it(
  "sharing with an address of too long ago: signs in before anything is typed, back in the dialog",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME);
    await heading(page).waitFor();
    const went = wentToSignIn(page);
    store().addressExpired = true;
    await page.reload();
    await button(page, t.share).click();
    await expect.poll(() => went.length, { timeout: 20_000 }).toBe(1);
    const dialog = page.getByRole("dialog", { name: t.shareWhat(title), exact: true });
    await dialog.getByLabel(t.email).fill("sam@example.com");
    // Typed and not added: it stays when the session expires, also were it the first time.
    await page.evaluate(() => sessionStorage.clear());
    end("expired");
    await restored(page);
    await expired(page).waitFor();
    expect(went).toHaveLength(1);
    await button(page, a.later).click();
    expect(await dialog.getByLabel(t.email).inputValue()).toBe("sam@example.com");
    store().signedOut = false;
    // Told so only when adding: the address stays, and the button is the person's.
    await page.route("**/shares", (r) =>
      r.request().method() === "POST"
        ? r.fulfill({
            status: 400,
            json: { error: { code: "invalid_argument", reason: "verified_email_expired" } },
          })
        : r.continue(),
    );
    await dialog.getByRole("button", { name: t.add, exact: true }).click();
    await dialog.getByText(a.address).waitFor();
    expect(await dialog.getByText(a.typeAgain).count()).toBe(1);
    expect(await dialog.getByLabel(t.email).inputValue()).toBe("sam@example.com");
    expect(went).toHaveLength(1);
    await page.context().close();
  },
  T,
);

it(
  "opening a link with an address of too long ago: signs in, and asks for it again",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    store().addressExpired = true;
    const page = await open("/slots");
    await page.getByRole("heading", { name: s.slotsHeading }).waitFor();
    const went = wentToSignIn(page);
    const asked: number[] = [];
    page.on("response", (r) => {
      if (r.url().endsWith("/web/shared/open")) asked.push(r.status());
    });
    await page.goto(new URL("/shared/sh_AAAAAAAAAAAAAAAA", page.url()).href);
    await expect.poll(() => [went.length, asked.length], { timeout: 20_000 }).toEqual([1, 2]);
    expect(new URL(page.url()).pathname).toBe("/shared/sh_AAAAAAAAAAAAAAAA");
    // Opened in the background: it says so there, and goes once it is seen.
    store().addressExpired = true;
    await page.evaluate(() => sessionStorage.clear());
    await page.addInitScript(
      'Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true })',
    );
    await page.reload();
    await page.getByText(a.address).waitFor();
    expect(went).toHaveLength(1);
    await show(page, "visible");
    await expect.poll(() => [went.length, asked.length], { timeout: 20_000 }).toEqual([2, 4]);
    await page.getByText(a.address).waitFor({ state: "detached" });
    // The same, and the person signs out in another tab meanwhile: it stays signed out.
    store().addressExpired = true;
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await page.getByText(a.address).waitFor();
    const other = await page.context().newPage();
    await other.goto(new URL("/slots", page.url()).href);
    await button(other, s.signOut).click();
    await leftByPerson(other).waitFor();
    await show(page, "visible");
    // What a link shows to somebody who is not signed in.
    await page.getByRole("heading", { name: "Sign in to view" }).waitFor();
    expect(went).toHaveLength(2);
    store().addressExpired = false;
    store().signedOut = false;
    await page.context().close();
  },
  T,
);
