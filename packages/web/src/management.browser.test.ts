// Managing connections and slots (docs/spec/13-web-viewer/05-browsing.md §11), in a real browser: each
// step is asked about once, does what it says, and leaves the focus on what the page says was done.

import type { Page } from "playwright";
import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import { MOCK_LEDGER_SLOT_ID, MOCK_SCRATCH_SLOT_ID } from "./mock/browsing-fixtures.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const { open, skipped } = viewerOnMock();
const s = getStrings("en");

const row = (page: Page, name: string) => page.locator(".wv-pending-row", { hasText: name });
const button = (page: Page, name: string, words: string) =>
  row(page, name).getByRole("button", { name: words, exact: true });
/** What the page says was done, once the focus is on it. */
const told = async (page: Page) => {
  const p = page.locator(".wv-told:focus");
  await p.waitFor();
  return (await p.innerText()).trim();
};

it(
  "a range changed meanwhile: the refusal says so, and the dialog stays",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/connections");
    await page.route("**/web/connections/*", (r) =>
      r.fulfill({
        status: 403,
        json: {
          error: { code: "insufficient_scope", message: "x", required_scope: "user_session" },
        },
      }),
    );
    // Before the test below, which narrows it: it has every slot, so those offered are read first.
    await button(page, "Desktop assistant", s.connectionNarrow).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("checkbox").first().uncheck();
    await dialog.getByRole("button", { name: s.connectionNarrow, exact: true }).click();
    await dialog.getByText(s.connectionNarrowRefused).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "a connection is narrowed, renamed and revoked, each asked about first",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/connections");
    const sent: string[] = [];
    page.on("request", (r) => {
      if (r.method() !== "GET") sent.push(`${r.method()} ${r.postData() ?? ""}`);
    });
    const name = "Desktop assistant";
    const dialog = page.getByRole("dialog");
    const send = (words: string) => dialog.getByRole("button", { name: words, exact: true });

    // Cancelled: nothing is sent.
    await button(page, name, s.connectionRevoke).click();
    expect(await dialog.innerText()).toContain("cannot be undone");
    await dialog.getByRole("button", { name: s.cancel }).click();
    await dialog.waitFor({ state: "detached" });
    expect(sent).toEqual([]);

    // Every slot is offered, all kept; none kept is not sent.
    await button(page, name, s.connectionNarrow).click();
    const boxes = dialog.getByRole("checkbox");
    await boxes.first().waitFor();
    expect(await boxes.count()).toBe(4);
    expect(await dialog.innerText()).toContain("--add");
    for (const b of await boxes.all()) await b.uncheck();
    expect(await send(s.connectionNarrow).isDisabled()).toBe(true);
    await dialog.getByLabel("ledger").check();
    await dialog.getByLabel("health").check();
    await send(s.connectionNarrow).click();
    expect(await told(page)).toBe(s.connectionNarrowed(name));
    await page.locator("dd", { hasText: /^ledger, health$/ }).waitFor();

    // A list as it is has nothing to send.
    await button(page, name, s.connectionNarrow).click();
    expect(await send(s.connectionNarrow).isDisabled()).toBe(true);
    await dialog.getByLabel("health").uncheck();
    await send(s.connectionNarrow).click();
    expect(await told(page)).toBe(s.connectionNarrowed(name));
    // One slot left: there is nothing narrower.
    await button(page, name, s.connectionNarrow).waitFor({ state: "detached" });

    await button(page, name, s.connectionRename).click();
    expect(await send(s.connectionRename).isDisabled()).toBe(true);
    await dialog.getByLabel(s.connectionNewName).fill("  Desk ");
    await page.keyboard.press("Enter");
    expect(await told(page)).toBe(s.connectionRenamed(name, "Desk"));

    await button(page, "Desk", s.connectionRevoke).click();
    await send(s.connectionRevoke).click();
    expect(await told(page)).toBe(s.connectionRevoked("Desk"));
    await page.locator(".wv-pending-summary", { hasText: "Desk" }).waitFor({ state: "detached" });
    await page.getByLabel(s.connectionsShowInactive).check();
    await row(page, "Desk").waitFor();
    expect(await row(page, "Desk").getByRole("button").count()).toBe(0);

    expect(sent.map((x) => x.split(" ")[0])).toEqual(["PATCH", "PATCH", "PATCH", "DELETE"]);
    expect(sent[1]).toBe(`PATCH ${JSON.stringify({ slots: [MOCK_LEDGER_SLOT_ID] })}`);
    await page.context().close();
  },
  T,
);

it(
  "an empty slot is removed from its page; one with rows has no button, one that had records is refused",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(`/slots/${MOCK_LEDGER_SLOT_ID}`);
    const remove = page.getByRole("button", { name: s.slotRemove, exact: true });
    await page.getByRole("heading", { name: "ledger" }).waitFor();
    expect(await remove.count()).toBe(0);

    await page.goto(`${new URL(page.url()).origin}/slots/${MOCK_SCRATCH_SLOT_ID}`);
    const dialog = page.getByRole("dialog");
    const send = dialog.getByRole("button", { name: s.slotRemove, exact: true });
    await page.route(`**/web/slots/${MOCK_SCRATCH_SLOT_ID}`, (r) =>
      r.request().method() === "DELETE"
        ? r.fulfill({
            status: 400,
            json: { error: { code: "invalid_argument", message: "x", reason: "slot_not_empty" } },
          })
        : r.fallback(),
    );
    await remove.click();
    await send.click();
    await dialog.getByText(s.slotRemoveNotEmpty).waitFor();
    await page.unroute(`**/web/slots/${MOCK_SCRATCH_SLOT_ID}`);
    await send.click();
    await page.waitForURL((u) => u.pathname === "/slots");
    expect(await told(page)).toBe(s.slotRemoved("scratch"));
    await page.getByRole("heading", { name: "reading" }).waitFor();
    expect(await page.getByText("scratch", { exact: true }).count()).toBe(0);
    // Gone once the person goes on, also by the browser's own buttons.
    await page.goBack();
    await page.goForward();
    await page.getByRole("heading", { name: "reading" }).waitFor();
    expect(await page.locator(".wv-told").count()).toBe(0);
    await page.getByRole("link", { name: s.navConnections }).click();
    await page.getByRole("link", { name: s.navSlots }).first().click();
    await page.getByRole("heading", { name: "reading" }).waitFor();
    expect(await page.locator(".wv-told").count()).toBe(0);
    await page.context().close();
  },
  T,
);
