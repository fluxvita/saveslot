// The pages of a table's records and of one record (docs/spec/13-web-viewer/05-browsing.md §1, §8,
// 01-origins.md §4), in a real browser on the mock: what is on the screen is what was read, and
// coming back finds the list as it was.

import type { Page } from "playwright";
import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import {
  MOCK_LEDGER_SLOT_ID,
  MOCK_TABLE_EXPENSES_ID,
  MOCK_TABLE_MONTHLY_SUMMARY_ID,
} from "./mock/browsing-fixtures.ts";
import { rowPath, tablePath } from "./routes.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const { open, skipped } = viewerOnMock();
const s = getStrings("en");
const t = s.browse;
const TABLE = tablePath(MOCK_LEDGER_SLOT_ID, MOCK_TABLE_EXPENSES_ID);
const QUERY = "**/web/query";

/** The box the records scroll in; the tests are compiled without the types of the DOM. */
interface Box {
  scrollTop: number;
  readonly scrollHeight: number;
  scrollTo(to: { top?: number; left?: number }): void;
  getBoundingClientRect(): { top: number; left: number; bottom: number; height: number };
}
const boxOf = (page: Page) => page.locator(".wv-records-scroll");
const scrollBox = (page: Page, top: number, left = 0) =>
  boxOf(page).evaluate((e, to) => (e as unknown as Box).scrollTo(to), { top, left });
const scrolled = (page: Page) => boxOf(page).evaluate((e) => (e as unknown as Box).scrollTop);
const rectOf = (page: Page, q: string) =>
  page
    .locator(q)
    .first()
    .evaluate((e) => {
      const { top, left } = (e as unknown as Box).getBoundingClientRect();
      return { top, left };
    });
const rowRects = (page: Page) =>
  rows(page).evaluateAll((all) =>
    (all as unknown as Box[]).map((r) => {
      const { bottom, height } = r.getBoundingClientRect();
      return { bottom, height };
    }),
  );

const rows = (page: Page) => page.locator(".wv-records-table tbody tr");
const chips = (page: Page) => page.locator(".wv-filter-chip-text");
const total = (page: Page, n: number) => page.getByText(t.totalRecords(n), { exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** What each read of the records asked for, in order. */
function reads(page: Page): { where?: unknown[]; order?: unknown[]; cursor?: string }[] {
  const asked: { where?: unknown[] }[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/web/query")) asked.push(r.postDataJSON());
  });
  return asked;
}

async function filterCategory(page: Page, value: string): Promise<void> {
  await button(page, s.recordsAddFilter).click();
  await page.getByLabel(s.recordsFilterField, { exact: true }).selectOption("category");
  await page.getByLabel(s.recordsFilterValue, { exact: true }).selectOption(value);
  await button(page, t.filterAdd).click();
}

/** Answers the reads of the records with `rows` changed. */
async function withRows(page: Page, change: (rows: { values: object }[]) => object[]) {
  await page.route(QUERY, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    const next = change(json.rows);
    await route.fulfill({ response, json: { ...json, rows: next, total: next.length } });
  });
  await page.reload();
}

it(
  "a filter is in effect from when it is added to when it is removed",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await total(page, 25).waitFor();
    const asked = reads(page);
    await filterCategory(page, "Dining");
    await total(page, 4).waitFor();
    expect(asked.at(-1)?.where).toEqual([{ field: "category", op: "=", value: "Dining" }]);
    expect(await chips(page).count()).toBe(1);

    // A click on it changes it.
    await chips(page).click();
    await page.getByLabel(s.recordsFilterValue, { exact: true }).selectOption("Groceries");
    await button(page, t.filterSave).click();
    await expect
      .poll(() => asked.at(-1)?.where)
      .toEqual([{ field: "category", op: "=", value: "Groceries" }]);

    await page.locator(".wv-filter-chip-drop").click();
    await total(page, 25).waitFor();
    expect(asked.at(-1)?.where).toBeUndefined();
    expect(await chips(page).count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "a filter without a value is not added, and says so",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await total(page, 25).waitFor();
    const asked = reads(page);
    await button(page, s.recordsAddFilter).click();
    await button(page, t.filterAdd).click();
    await page.getByText(s.recordsFilterInvalid).waitFor();
    expect(asked).toEqual([]);
    await page.keyboard.press("Escape");
    expect(await page.getByLabel(s.recordsFilterValue, { exact: true }).count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "back from a record: the filters, the order, the page and the place are as they were",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await total(page, 25).waitFor();

    // On page 2, sorted.
    await button(page, "Merchant").click();
    await page.locator('th[aria-sort="ascending"]').waitFor();
    await button(page, s.recordsNextPage).click();
    await page.getByText(t.pageOf(2, 2), { exact: true }).waitFor();
    const second = await rows(page).allInnerTexts();
    await rows(page).nth(2).getByRole("link").first().click();
    await button(page, t.openPage).click();
    await page.locator(".wv-reading").waitFor();
    await page.goBack();
    await page.getByText(t.pageOf(2, 2), { exact: true }).waitFor();
    expect(await rows(page).allInnerTexts()).toEqual(second);
    expect(await page.locator('th[aria-sort="ascending"]').innerText()).toContain("Merchant");
    await page.locator(".wv-pager").getByRole("button", { name: s.recordsPrevPage }).click();
    await page.getByText(t.pageOf(1, 2), { exact: true }).waitFor();

    // Scrolled down the first page, and back by the breadcrumb.
    await scrollBox(page, 200);
    await rows(page).nth(9).getByRole("link").first().click();
    await button(page, t.openPage).click();
    await page.locator(".wv-reading").waitFor();
    const crumbs = page.getByRole("navigation", { name: t.breadcrumb });
    await crumbs.getByRole("link").last().click();
    await rows(page).first().waitFor();
    await expect.poll(() => scrolled(page)).toBe(200);
    expect(await page.locator('th[aria-sort="ascending"]').count()).toBe(1);

    // None of it is in the address.
    expect(new URL(page.url()).search).toBe("");
    await page.context().close();
  },
  T,
);

it(
  "a new page of records starts at its first row",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await total(page, 25).waitFor();
    await scrollBox(page, 10_000);
    expect(await scrolled(page)).toBeGreaterThan(0);
    await button(page, s.recordsNextPage).click();
    await page.getByText(t.pageOf(2, 2), { exact: true }).waitFor();
    expect(await scrolled(page)).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "reading, no records, none that match, and a failed read are told apart",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await total(page, 25).waitFor();

    let answer = () => {};
    const held = new Promise<void>((r) => {
      answer = r;
    });
    await page.route(QUERY, async (route) => {
      await held;
      await route.continue();
    });
    await button(page, "Merchant").click();
    await page.getByText(t.loadingRecords, { exact: true }).waitFor();
    expect(await page.locator('.wv-records-scroll[aria-busy="true"]').count()).toBe(1);
    answer();
    await total(page, 25).waitFor();
    await page.unroute(QUERY);

    await page.route(QUERY, async (route) => {
      const response = await route.fetch();
      const json = { ...(await response.json()), rows: [], total: 0 };
      await route.fulfill({ response, json });
    });
    await page.reload();
    await page.getByRole("heading", { name: t.noRecordsTitle }).waitFor();
    await filterCategory(page, "Dining");
    await page.getByRole("heading", { name: s.recordsEmptyTitle }).waitFor();
    expect(await page.getByRole("heading", { name: t.noRecordsTitle }).count()).toBe(0);
    await page.unroute(QUERY);

    await page.route(QUERY, (route) =>
      route.fulfill({
        status: 503,
        json: { error: { code: "unavailable", message: "raw words", retryable: true } },
      }),
    );
    await page.getByRole("button", { name: s.refreshNow }).click();
    const alert = page.getByRole("alert");
    await alert.waitFor();
    expect(await alert.innerText()).toContain(t.errorWithCode(t.errorUnavailable, "unavailable"));
    expect(await page.getByRole("heading", { name: s.recordsEmptyTitle }).count()).toBe(0);
    await page.unroute(QUERY);
    await alert.getByRole("button", { name: s.retry }).click();
    await total(page, 4).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "long texts and many columns: rows stay low, the heading and the titles stay in place",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await page.setViewportSize({ width: 1440, height: 900 });
    await withRows(page, (all) =>
      all.map((r) => ({
        ...r,
        marks: undefined,
        values: {
          ...r.values,
          note: "A long note about it. ".repeat(40),
          receipt_no: "x".repeat(90),
        },
      })),
    );
    await rows(page).first().waitFor();
    // Without marks there is no column of them.
    expect(await page.getByRole("columnheader", { name: s.recordsColMarks }).count()).toBe(0);
    const rects = await rowRects(page);
    expect(Math.max(...rects.map((r) => r.height))).toBeLessThanOrEqual(36);
    expect(rects.filter((r) => r.bottom <= 900).length).toBeGreaterThanOrEqual(18);

    await page.setViewportSize({ width: 1440, height: 520 });
    const heading = await rectOf(page, "thead th");
    const title = await rectOf(page, "tbody th");
    await scrollBox(page, 300, 300);
    expect(await rectOf(page, "thead th")).toEqual(heading);
    expect((await rectOf(page, "tbody th")).left).toBe(title.left);
    expect((await rectOf(page, "tbody th")).top).toBeLessThan(title.top);
    await page.context().close();
  },
  T,
);

it(
  "a record is opened by a click on its row, and left for the next one and back to the list",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await total(page, 25).waitFor();
    const names = await page.locator("tbody .wv-record-title").allInnerTexts();
    // Beside the list where there is room for both.
    await page.setViewportSize({ width: 1440, height: 900 });
    const peek = page.locator(".wv-peek");
    const opened = (at: number) =>
      peek.getByRole("heading", { level: 2, name: names[at] ?? "", exact: true }).waitFor();
    await rows(page).nth(4).locator("td").last().click();
    await opened(4);
    expect(new URL(page.url()).pathname).toBe(TABLE);
    expect(await rows(page).nth(4).getAttribute("aria-current")).toBe("true");
    await page.keyboard.press("ArrowDown");
    await opened(5);
    await page.keyboard.press("ArrowUp");
    await opened(4);
    // In a field the keys are the field's.
    await button(page, s.recordsAddFilter).click();
    await page.keyboard.press("ArrowDown");
    await opened(4);
    await page.keyboard.press("Escape");
    expect(await peek.count()).toBe(1);
    await peek.focus();
    await page.keyboard.press("Escape");
    expect(await peek.count()).toBe(0);
    expect(await page.locator(":focus").innerText()).toBe(names[4]);

    await rows(page).nth(4).locator("td").last().click();
    await button(page, t.openPage).click();
    await page.getByRole("heading", { level: 1, name: names[4] ?? "", exact: true }).waitFor();
    await page.getByText(t.recordPosition(5, 20), { exact: true }).waitFor();
    await button(page, t.nextRecord).click();
    await page.getByRole("heading", { level: 1, name: names[5] ?? "", exact: true }).waitFor();
    await page.goBack();
    await opened(4);
    expect(new URL(page.url()).pathname).toBe(TABLE);

    // Else on its own page.
    await button(page, t.closeRecord).click();
    await page.setViewportSize({ width: 900, height: 800 });
    await rows(page).nth(1).locator("td").last().click();
    await page.getByRole("heading", { level: 1, name: names[1] ?? "", exact: true }).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "the empty fields and the evidence of a record are shown when asked for",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(
      rowPath(MOCK_LEDGER_SLOT_ID, MOCK_TABLE_EXPENSES_ID, `r_${"8".padStart(16, "0")}`),
    );
    const field = (name: string) => page.getByRole("rowheader", { name, exact: true });
    await page.getByText(t.emptyFields(["Note"]), { exact: true }).waitFor();
    const stated = page.getByText(t.level("user_stated"), { exact: true });
    expect(await stated.count()).toBe(0);
    await button(page, t.showEvidence).click();
    await field("Merchant").waitFor();
    expect(await stated.count()).toBeGreaterThan(0);
    expect(await field("Note").count()).toBe(0);
    await button(page, t.showEmpty(1)).click();
    expect(await field("Note").count()).toBe(1);
    await page.context().close();
  },
  T,
);

it(
  "a value that is a web address as a whole is a link to it in a new tab; others are text",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    const values = [
      "https://example.com/a",
      "see https://example.com/a",
      "javascript:alert(1)",
      '<a href="https://example.com">x</a>',
    ];
    await withRows(page, (all) =>
      all.slice(0, 4).map((r, i) => ({ ...r, values: { ...r.values, note: values[i] } })),
    );
    await rows(page).first().waitFor();
    const link = page.locator("tbody td a.wv-value-link");
    expect(await link.count()).toBe(1);
    // The list has the site's name, read out of the address; the address is one move away.
    expect(await link.innerText()).toBe("example.com");
    expect(await link.getAttribute("href")).toBe(values[0]);
    expect(await link.getAttribute("target")).toBe("_blank");
    expect(await link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(await link.getAttribute("title")).toContain(values[0]);
    for (const [i, value] of values.entries()) {
      if (i === 0) continue;
      expect(await rows(page).nth(i).innerText()).toContain(value);
    }
    await rows(page).first().locator("th").click();
    expect(await page.locator(".wv-peek a.wv-value-link").innerText()).toBe(values[0]);
    await page.context().close();
  },
  T,
);

it(
  "a hidden column stays hidden, on this device",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await total(page, 25).waitFor();
    const column = page.getByRole("columnheader", { name: "Currency" });
    expect(await column.count()).toBe(1);
    await button(page, t.columns).click();
    await page.getByRole("checkbox", { name: "Currency" }).uncheck();
    expect(await column.count()).toBe(0);
    await page.reload();
    await total(page, 25).waitFor();
    expect(await column.count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "a column is made wider by its edge and moved by its heading, and stays so on this device",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await total(page, 25).waitFor();
    const heads = async () =>
      (await page.locator("thead th[data-column]").allInnerTexts()).map((x) => x.trim());
    const head = (name: string) => page.getByRole("columnheader", { name, exact: true });
    const box = async (name: string) => {
      const b = await head(name).boundingBox();
      if (b === null) throw new Error(`no box: ${name}`);
      return b;
    };
    const first = await rows(page).first().innerText();

    // The edge: this column alone changes, and the records are not sorted by it.
    const [before, other] = [await box("Category"), await box("Amount")];
    await page.mouse.move(before.x + before.width, before.y + 10);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width + 30, before.y + 10, { steps: 3 });
    await page.mouse.move(before.x + before.width + 60, before.y + 10, { steps: 3 });
    await page.mouse.up();
    expect((await box("Category")).width).toBeCloseTo(before.width + 60, -0.5);
    expect((await box("Amount")).width).toBeCloseTo(other.width, -0.5);

    // The heading: before the category, and still not sorted.
    const names = await heads();
    const [from, to] = [await box("Amount"), await box("Category")];
    await page.mouse.move(from.x + 40, from.y + 12);
    await page.mouse.down();
    await page.mouse.move(to.x + 20, to.y + 14, { steps: 6 });
    await page.locator(".wv-col-line").waitFor();
    // Given up with Escape, nothing moves.
    await page.keyboard.press("Escape");
    await page.mouse.up();
    expect(await heads()).toEqual(names);
    await page.mouse.move(from.x + 40, from.y + 12);
    await page.mouse.down();
    await page.mouse.move(to.x + 20, to.y + 14, { steps: 6 });
    await page.mouse.up();
    const after = await heads();
    expect(after.indexOf("Amount")).toBe(after.indexOf("Category") - 1);
    expect([...after].sort()).toEqual([...names].sort());
    expect(await page.locator('th[aria-sort="ascending"]').count()).toBe(0);

    await page.reload();
    await total(page, 25).waitFor();
    expect(await heads()).toEqual(after);
    expect((await box("Category")).width).toBeCloseTo(before.width + 60, -0.5);

    // By keyboard: one place to the right.
    await head("Amount").getByRole("button").focus();
    await page.keyboard.press("Shift+ArrowRight");
    expect(await heads()).toEqual(names);
    // A click still sorts, and the menu puts everything back.
    await head("Amount").getByRole("button").click();
    await page.locator('th[aria-sort="ascending"]').waitFor();
    await head("Amount").getByRole("button").click();
    await head("Amount").getByRole("button").click();
    await button(page, t.columns).click();
    await button(page, t.columnsAll).click();
    expect(await page.locator(".wv-records-table.is-sized").count()).toBe(0);
    expect(await rows(page).first().innerText()).toBe(first);
    await page.context().close();
  },
  T,
);

it(
  "on a phone the records are cards, and nothing is wider than the page",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await page.setViewportSize({ width: 390, height: 844 });
    const cards = page.locator(".wv-record-item");
    await cards.first().waitFor();
    expect(await cards.count()).toBe(20);
    expect(await page.locator(".wv-records-table").count()).toBe(0);
    const wide = () => page.evaluate("document.documentElement.scrollWidth");
    expect(await wide()).toBe(390);
    await cards.nth(4).getByRole("link").first().click();
    await page.locator(".wv-reading").waitFor();
    expect(await wide()).toBe(390);
    await page.context().close();
  },
  T,
);

it(
  "tabs answer to the arrow keys and name their panel; a page is a link to it",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    const tab = (name: string) => page.getByRole("tab", { name });
    await tab(s.tableTabRecords).focus();
    await page.keyboard.press("ArrowRight");
    await page.getByRole("tabpanel", { name: s.tableTabFields }).waitFor();
    expect(await page.locator(":focus").innerText()).toContain(s.tableTabFields);
    expect(await tab(s.tableTabRecords).getAttribute("tabindex")).toBe("-1");
    // What identifies the table is with its structure.
    await page.getByText(MOCK_TABLE_EXPENSES_ID, { exact: true }).waitFor();
    await page.keyboard.press("Home");
    await page.getByRole("tabpanel", { name: s.tableTabRecords }).waitFor();

    const nav = page.getByRole("navigation", { name: s.navAria });
    const opened = page.context().waitForEvent("page");
    await nav.getByRole("link", { name: s.navReads }).click({ modifiers: ["ControlOrMeta"] });
    expect(new URL((await opened).url()).pathname).toBe("/reads");
    expect(new URL(page.url()).pathname).toBe(TABLE);
    await page.context().close();
  },
  T,
);

it(
  "a record as it was says the title of that time, where it is not the present one",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(
      rowPath(MOCK_LEDGER_SLOT_ID, MOCK_TABLE_EXPENSES_ID, `r_${"8".padStart(16, "0")}`),
    );
    const heading = await page.getByRole("heading", { level: 1 }).innerText();
    const past = page.locator(".wv-record-card");
    const term = past.locator("dt", { hasText: "Merchant" });
    await past.waitFor();
    // The heading says it already.
    expect(await term.count()).toBe(0);

    let merchant = "The old shop";
    await page.route("**/web/history", async (route) => {
      if (route.request().postDataJSON().mode !== "as_of") return route.continue();
      const response = await route.fetch();
      const json = await response.json();
      const rows = json.rows.map((r: { values: object }) => ({
        ...r,
        values: { ...r.values, merchant },
      }));
      return route.fulfill({ response, json: { ...json, rows } });
    });
    await page.getByRole("tab", { name: s.rowTabHistory }).click();
    await page.getByRole("tab", { name: s.rowHistoryAsOf }).click();
    const point = page.getByPlaceholder(s.rowHistoryAsOfInputPlaceholder);
    await point.fill("99");
    await button(page, s.rowHistoryAsOfApply).click();
    await past.getByText("The old shop", { exact: true }).waitFor();
    expect(await term.count()).toBe(1);
    expect(await page.getByRole("heading", { level: 1 }).innerText()).toBe(heading);

    merchant = heading;
    await point.fill("100");
    await button(page, s.rowHistoryAsOfApply).click();
    await expect.poll(() => term.count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "beside the list, a title that was deleted and one that is empty are told apart",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await page.setViewportSize({ width: 1440, height: 900 });
    await withRows(page, (all) =>
      all.slice(0, 2).map((r, i) => {
        const { merchant, ...rest } = r.values as Record<string, unknown>;
        return i === 0
          ? { ...r, values: rest, marks: { partially_deleted: true } }
          : { ...r, values: { ...rest, merchant: null }, marks: undefined };
      }),
    );
    const peek = page.locator(".wv-peek");
    await rows(page).first().locator("td").last().click();
    const deleted = peek.locator("dl > div", { hasText: "Merchant" });
    await deleted.waitFor();
    expect(await deleted.innerText()).toContain(s.valueDeleted);
    await button(page, t.nextRecord).click();
    await peek.getByText(/^Not filled in: .*Merchant/).waitFor();
    expect(await deleted.count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "on a phone a record without a page of its own shows every field on its card",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(tablePath(MOCK_LEDGER_SLOT_ID, MOCK_TABLE_MONTHLY_SUMMARY_ID));
    await page.setViewportSize({ width: 390, height: 844 });
    // More fields than a card of a record with a page shows.
    const names = ["month", "category", "total_amount", "entry_count", "average", "largest"];
    await page.route("**/web/slots/**", async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      const more = ["average", "largest"].map((name) => ({ name, type: "text" }));
      const grown = JSON.parse(JSON.stringify(json), (_, v) =>
        v?.table_id === MOCK_TABLE_MONTHLY_SUMMARY_ID && Array.isArray(v.fields)
          ? { ...v, fields: [...v.fields, ...more] }
          : v,
      );
      await route.fulfill({ response, json: grown });
    });
    await withRows(page, (all) =>
      all.slice(0, 1).map((r) => ({
        ...r,
        values: Object.fromEntries(names.map((n) => [n, `the ${n}`])),
      })),
    );
    const card = page.locator(".wv-record-item");
    await card.waitFor();
    for (const n of names) expect(await card.innerText()).toContain(`the ${n}`);
    await page.context().close();
  },
  T,
);

it(
  "a refresh that fails leaves what was read on the page, under the failure",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await total(page, 25).waitFor();
    const fail = () =>
      page.route(QUERY, (route) =>
        route.fulfill({
          status: 503,
          json: { error: { code: "unavailable", message: "raw words", retryable: true } },
        }),
      );
    await fail();
    await button(page, s.refreshNow).click();
    await page.getByRole("alert").waitFor();
    expect(await rows(page).count()).toBe(20);
    // The records of another order are not those that were asked for.
    await button(page, "Merchant").click();
    await expect.poll(() => rows(page).count()).toBe(0);
    await page.unroute(QUERY);
    await button(page, s.retry).click();
    await total(page, 25).waitFor();

    await page.setViewportSize({ width: 900, height: 800 });
    await rows(page).first().locator("td").last().click();
    await page.locator(".wv-reading").waitFor();
    await fail();
    await button(page, s.refreshNow).click();
    await page.getByRole("alert").waitFor();
    expect(await page.locator(".wv-reading").count()).toBe(1);
    await page.context().close();
  },
  T,
);

it(
  "what was typed into the filters is not found by another person who signs in in the same tab",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await total(page, 25).waitFor();
    await filterCategory(page, "Dining");
    await total(page, 4).waitFor();
    await page.reload();
    await total(page, 4).waitFor();
    await page.route("**/web/session", async (route) => {
      const response = await route.fetch();
      const json = JSON.parse(JSON.stringify(await response.json()), (k, v) =>
        k === "id" && typeof v === "string" && v.startsWith("u_") ? "u_another" : v,
      );
      await route.fulfill({ response, json });
    });
    await page.reload();
    await total(page, 25).waitFor();
    expect(await chips(page).count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "in the panel the arrow keys move the text once it has the focus, and clearing filters keeps the focus",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(TABLE);
    await page.setViewportSize({ width: 1440, height: 500 });
    await total(page, 25).waitFor();
    await rows(page).nth(2).locator("td").last().click();
    const title = page.locator(".wv-peek-title");
    const name = await title.innerText();
    await page.locator(".wv-peek-body").focus();
    await page.keyboard.press("ArrowDown");
    expect(await title.innerText()).toBe(name);
    await page.keyboard.press("Escape");
    await filterCategory(page, "Dining");
    await button(page, s.recordsClearFilters).click();
    await total(page, 25).waitFor();
    expect(await page.locator(":focus").innerText()).toBe(s.recordsAddFilter);
    await page.context().close();
  },
  T,
);
