// A value a deletion took is told from an empty one (docs/spec/13-web-viewer/05-browsing.md §3), in
// a real browser on the mock.

import type { Page } from "playwright";
import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import {
  MOCK_LEDGER_SLOT_ID,
  MOCK_TABLE_BUDGETS_ID,
  MOCK_TABLE_EXPENSES_ID,
} from "./mock/browsing-fixtures.ts";
import { rowPath, tablePath } from "./routes.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const { open, skipped } = viewerOnMock();
const s = getStrings("en");

const id = (kind: "r" | "e", n: number) => `${kind}_${String(n).padStart(16, "0")}`;
const deleted = (page: Page) => page.locator(".wv-deleted-value");

/** Opens a record as it was at operation 90, which the mock gives with a part deleted. */
async function asOf90(table: string, record: string): Promise<Page> {
  const page = await open(rowPath(MOCK_LEDGER_SLOT_ID, table, record));
  await page.getByRole("tab", { name: s.rowTabHistory }).click();
  await page.getByRole("tab", { name: s.rowHistoryAsOf }).click();
  await page.getByLabel(s.rowHistoryAsOfInputLabel).fill("90");
  await page.getByRole("button", { name: s.rowHistoryAsOfApply }).click();
  await deleted(page).first().waitFor();
  return page;
}

it(
  "a table: the field a deletion took says so, an empty one stays a dash",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(tablePath(MOCK_LEDGER_SLOT_ID, MOCK_TABLE_EXPENSES_ID));
    const row = page.getByRole("row").filter({ has: page.locator(`a[href$="${id("r", 3)}"]`) });
    await row.waitFor();
    expect(await deleted(page).count()).toBe(1);
    expect(await row.locator(".wv-deleted-value").innerText()).toBe("(deleted)");
    expect(await row.locator(".wv-deleted-value").getAttribute("title")).toBe(s.valueDeletedHint);
    await page.context().close();
  },
  T,
);

it(
  "a record as it was: the field a deletion took says so, the others keep their values",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await asOf90(MOCK_TABLE_EXPENSES_ID, id("r", 1));
    expect(await deleted(page).allInnerTexts()).toEqual(["(deleted)"]);
    expect(await page.locator(".wv-record-card").innerText()).toContain("19.00");
    await page.context().close();
  },
  T,
);

it(
  "a record as it was in an earlier schema version: a field it lacks may have been added since",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(rowPath(MOCK_LEDGER_SLOT_ID, MOCK_TABLE_EXPENSES_ID, id("r", 1)));
    await page.route("**/web/history", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), sv: 3 } });
    });
    await page.getByRole("tab", { name: s.rowTabHistory }).click();
    await page.getByRole("tab", { name: s.rowHistoryAsOf }).click();
    await page.getByLabel(s.rowHistoryAsOfInputLabel).fill("90");
    await page.getByRole("button", { name: s.rowHistoryAsOfApply }).click();
    await page.getByText(s.markPartiallyDeleted, { exact: true }).waitFor();
    expect(await page.locator(".wv-record-card").innerText()).toContain("19.00");
    expect(await deleted(page).count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "a state table as it was: an end a deletion took is not shown as ongoing",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await asOf90(MOCK_TABLE_BUDGETS_ID, id("e", 1));
    const title = await page.locator(".wv-record-card .wv-record-seg-title").innerText();
    expect(title).toBe(s.rowSegmentHeading("2026-01-01", "(deleted)"));
    expect(title).not.toContain(s.spansOngoing);
    await page.context().close();
  },
  T,
);
