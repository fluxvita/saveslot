// The keyboard in the viewer's drawers and dialogs (./components/Overlay.tsx), in a real browser: the
// viewer as it is built, on the mock of /web/…. Opening one moves the focus into it; Tab and Shift+Tab reach nothing
// of the page behind; closing it, with Escape or its button, gives the focus back to what opened it.
// One over another works the same way, and closes alone. Escape does not close the layout editor,
// which holds an edit.
// Runs where Chromium is installed (`pnpm --filter @fluxvita/saveslot-ui exec playwright install
// chromium`); skipped elsewhere unless SAVESLOT_TEST_BROWSER_REQUIRED=1, as in CI, which fails.

import { type Locator, type Page, webkit } from "playwright";
import { expect, it } from "vitest";
import { ENGINE, T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

// The functions below run in the page; the tests' type check has no DOM library.
// biome-ignore lint/suspicious/noExplicitAny: the page's globals
declare const document: any;

const ARTIFACT = `/artifacts/ar_${"A".repeat(16)}`;
const ROW = `/slots/sl_${"4".repeat(16)}/tables/t104/rows/r_0000000000000201`;

const { open, skipped } = viewerOnMock();

/** The label of the dialog the focus is in, "page" when it is behind them all, "" when on nothing. */
const focusIn = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const e = document.activeElement;
    if (e === null || e === document.body || e === document.documentElement) return "";
    return e.closest("dialog")?.getAttribute("aria-label") ?? "page";
  });

/** Tab and Shift+Tab, more often than there are stops in it: on none of them in another place. */
async function staysIn(page: Page, label: string): Promise<void> {
  expect(await focusIn(page)).toBe(label);
  const stops = await page
    .getByRole("dialog", { name: label })
    .locator("button:enabled, a[href], input:enabled, select:enabled, textarea:enabled")
    .count();
  // In WebKit on a Mac, Tab passes over buttons and links unless Option is held.
  const keys = ["Tab", "Shift+Tab", ...(ENGINE === webkit ? ["Alt+Tab", "Alt+Shift+Tab"] : [])];
  for (const key of keys) {
    const met = new Set<string>();
    for (let i = 0; i < Math.min(stops, 40) + 3; i++) {
      await page.keyboard.press(key);
      met.add(await focusIn(page));
    }
    // Past its last stop the focus may be the browser's own, on nothing of the page.
    met.delete("");
    expect([...met], key).toEqual([label]);
  }
}

const focused = (l: Locator) => l.evaluate((e) => e === document.activeElement);

/** Opens it with the keyboard, tabs around, and closes it both ways. */
async function holds(
  page: Page,
  label: string,
  opener: Locator,
  openIt: () => Promise<void>,
  closesOnEscape = true,
): Promise<void> {
  const dialog = page.getByRole("dialog", { name: label });
  await openIt();
  await dialog.waitFor();
  await staysIn(page, label);
  await page.keyboard.press("Escape");
  if (closesOnEscape) {
    await dialog.waitFor({ state: "detached" });
    expect(await focused(opener), "after Escape").toBe(true);
    await openIt();
    await dialog.waitFor();
  } else {
    // Twice: a browser lets a page stop only the first.
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    expect(await dialog.isVisible()).toBe(true);
  }
  await dialog.getByRole("button", { name: "Close", exact: true }).first().press("Enter");
  await dialog.waitFor({ state: "detached" });
  expect(await focused(opener), "after its button").toBe(true);
}

it(
  "the Artifact page's drawers and its deletion dialog",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(ARTIFACT);
    const edit = page.getByRole("button", { name: "Edit layout" }).first();
    await edit.waitFor();
    await holds(page, "Adjust layout", edit, () => edit.press("Enter"), false);
    // From an item of the menu, which closes: the focus goes back to the menu's button.
    const more = page.getByRole("button", { name: "More actions" });
    for (const [item, label] of [
      ["Revisions", "Revisions"],
      ["Health", "Artifact health"],
      ["Delete", "Delete Artifact"],
    ] as const)
      await holds(page, label, more, async () => {
        await more.press("Enter");
        await page.locator(".wv-menu-item").filter({ hasText: item }).press("Enter");
      });
    await page.context().close();
  },
  T,
);

it(
  "Escape with the focus on nothing leaves the layout editor open, with its edit",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(ARTIFACT);
    await page.getByRole("button", { name: "Edit layout" }).first().press("Enter");
    const dialog = page.getByRole("dialog", { name: "Adjust layout" });
    const cards = dialog.locator(".wv-layout-block-id");
    const before = await cards.allTextContents();
    await dialog.getByRole("button", { name: "Up", exact: true }).nth(1).press("Enter");
    await page.evaluate(() => document.activeElement.blur());
    await expect.poll(() => focusIn(page)).toBe("");
    const moved = await cards.allTextContents();
    expect(moved).not.toEqual(before);
    // The key does not go through the dialog, and a browser lets a page stop its closing only once.
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(100);
    }
    expect(await dialog.isVisible()).toBe(true);
    expect(await focusIn(page)).toBe("Adjust layout");
    expect(await cards.allTextContents()).toEqual(moved);
    await page.context().close();
  },
  T,
);

it(
  "a card moved to an end in the layout editor: the focus goes to its other button, else stays",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(ARTIFACT);
    await page.getByRole("button", { name: "Edit layout" }).first().press("Enter");
    const dialog = page.getByRole("dialog", { name: "Adjust layout" });
    const cards = dialog.locator(".wv-layout-block-item");
    await cards.first().waitFor();
    const last = (await cards.count()) - 1;
    expect(last).toBeGreaterThan(1);
    const name = (i: number) => cards.nth(i).locator(".wv-layout-block-id").textContent();
    const button = (i: number, n: "Up" | "Down") =>
      cards.nth(i).getByRole("button", { name: n, exact: true });
    // To the top, one press at a time from the third place: on "Up" until it is disabled.
    const third = await name(2);
    await button(2, "Up").press("Enter");
    expect(await name(1)).toBe(third);
    expect(await focused(button(1, "Up"))).toBe(true);
    await page.keyboard.press("Enter");
    expect(await name(0)).toBe(third);
    expect(await focused(button(0, "Down"))).toBe(true);
    // To the bottom, from the last place but two.
    const low = await name(last - 2);
    await button(last - 2, "Down").press("Enter");
    expect(await name(last - 1)).toBe(low);
    expect(await focused(button(last - 1, "Down"))).toBe(true);
    await page.keyboard.press("Enter");
    expect(await name(last)).toBe(low);
    expect(await focused(button(last, "Up"))).toBe(true);
    await page.context().close();
  },
  T,
);

it(
  "a source's drawer, and the deletion dialog over it, which closes alone",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(ROW);
    await page.getByRole("tab", { name: "History" }).click();
    const chip = page.locator(".wv-source-chip").first();
    await chip.waitFor();
    const drawer = page.getByRole("dialog").first();
    await chip.press("Enter");
    await drawer.waitFor();
    const label = (await drawer.getAttribute("aria-label")) ?? "";
    const remove = drawer.locator(".wv-btn-danger");
    await remove.waitFor();
    await holds(page, "Privacy deletion by source", remove, () => remove.press("Enter"));
    expect(await focusIn(page)).toBe(label);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    expect(await focused(chip)).toBe(true);
    await holds(page, label, chip, () => chip.press("Enter"));
    await page.context().close();
  },
  T,
);
