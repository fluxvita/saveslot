// The title of the browser's tab, in a real browser: the page first, by the name its heading shows and
// never by an identifier of the address, and "Not found" where the page says so.

import type { Page } from "playwright";
import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import {
  MOCK_LEDGER_SLOT_ID,
  MOCK_PENDING_1_ID,
  MOCK_TABLE_EXPENSES_ID,
} from "./mock/browsing-fixtures.ts";
import { artifactPath, pendingItemPath, rowPath, slotPath, tablePath } from "./routes.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";
import { viewerTitle } from "./viewer-title-format.ts";

const { open, skipped } = viewerOnMock();
const s = getStrings("en");
const titled = async (page: Page, name: string) => {
  const want = viewerTitle("en", name);
  await expect.poll(() => page.title(), { timeout: 20_000 }).toBe(want);
};
const row = (n: string) => rowPath(MOCK_LEDGER_SLOT_ID, MOCK_TABLE_EXPENSES_ID, `r_${n}`);

it(
  "a detail page is titled by its name or its kind; one that is not found, as not found",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/slots");
    const go = (path: string) => page.goto(new URL(path, page.url()).href);
    await titled(page, s.slotsHeading);
    for (const [path, name] of [
      [slotPath(MOCK_LEDGER_SLOT_ID), "ledger"],
      [tablePath(MOCK_LEDGER_SLOT_ID, MOCK_TABLE_EXPENSES_ID), "Expenses"],
      [artifactPath(`ar_${"A".repeat(16)}`), "Spending this month"],
      [row(`${"0".repeat(15)}1`), s.rowDetailHeading],
      [pendingItemPath(MOCK_PENDING_1_ID), s.pendingHeading],
    ] as const) {
      await go(path);
      await titled(page, name);
    }
    for (const path of [
      slotPath(`sl_${"Z".repeat(16)}`),
      artifactPath(`ar_${"Z".repeat(16)}`),
      row("Z".repeat(16)),
      pendingItemPath(`pi_${"Z".repeat(16)}`),
      "/nowhere",
    ]) {
      await go(path);
      await page.getByRole("heading", { name: s.notFoundTitle }).waitFor();
      await titled(page, s.notFoundTitle);
    }
    // Back to a page that is there, without loading the viewer again.
    await page.getByRole("link", { name: new RegExp(`^${s.navPending}`) }).click();
    await titled(page, s.pendingHeading);
    await page.context().close();
  },
  T,
);
