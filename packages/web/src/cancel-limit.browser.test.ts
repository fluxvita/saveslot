// A deletion another one of the same row limits (04-contract-types §4.8 `CancelLimit`), on its page: when that
// one is due, and when cancelling is refused, the item is read again and says what the service says.

import type { Page } from "playwright";
import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import {
  MOCK_LEDGER_SLOT_ID,
  MOCK_PENDING_4_ID,
  MOCK_TABLE_EXPENSES_ID,
} from "./mock/browsing-fixtures.ts";
import { pendingItemPath } from "./routes.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const { open, skipped } = viewerOnMock();
const s = getStrings("en");
const OTHER = `pi_${"C".repeat(16)}`;
const DAY = 86_400_000;
const ROW_PAGE = `/slots/${MOCK_LEDGER_SLOT_ID}/tables/${MOCK_TABLE_EXPENSES_ID}/rows/r_${"0".repeat(15)}1`;

/** The item's page, with what the service adds to the item as `limit` has it now. */
async function itemPage(limit: () => object) {
  const page = await open(pendingItemPath(MOCK_PENDING_4_ID), "UTC");
  let reads = 0;
  await page.route(`**/web/pending/${MOCK_PENDING_4_ID}`, async (r) => {
    reads++;
    const answer = await r.fetch();
    const detail = await answer.json();
    const expires_at = new Date(Date.now() + DAY).toISOString();
    await r.fulfill({ response: answer, json: { ...detail, expires_at, ...limit() } });
  });
  await page.clock.install();
  await page.reload();
  const cancel = page.getByRole("button", { name: s.pendingDecisionLabels.cancel, exact: true });
  await cancel.waitFor();
  return { page, cancel, reads: () => reads };
}

it(
  "when the other one is due the item is read again until the service has carried it out: the button stays as long as it is offered, then goes",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const due = new Date(Date.now() + 60_000).toISOString();
    let carriedOut = false;
    const { page, cancel, reads } = await itemPage(() =>
      carriedOut
        ? { uncancellable: { reason: "row_erased", deletion: OTHER }, decisions: [] }
        : { cancellable_until: due, cancellable_until_by: OTHER },
    );
    await page.getByRole("link", { name: OTHER }).waitFor();
    const before = reads();
    await page.clock.runFor(65_000);
    await expect.poll(reads).toBe(before + 1);
    await page.getByText(s.pendingDeletionGraceEndedNote).waitFor();
    // No countdown nor time to cancel by any more: the other one is being carried out.
    await page.getByText(s.deletionLimitDue, { exact: true }).waitFor();
    expect(await page.locator(".wv-grace-countdown").count()).toBe(0);
    expect(await page.getByRole("link", { name: OTHER }).count()).toBe(1);
    expect(await cancel.count()).toBe(1);
    // The service carries out what is due a while later, not at that moment.
    await page.clock.runFor(31_000);
    await expect.poll(reads).toBe(before + 2);
    expect(await cancel.count()).toBe(1);
    // Then after twice as long; not while the page is hidden, and at once when it is shown again.
    await page.clock.runFor(31_000);
    expect(reads()).toBe(before + 2);
    const show = (state: string) =>
      page.evaluate(`Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "${state}" });
        document.dispatchEvent(new Event("visibilitychange"));`);
    await show("hidden");
    carriedOut = true;
    await page.clock.runFor(600_000);
    expect(reads()).toBe(before + 2);
    await show("visible");
    await page.getByText(s.deletionUncancellableErased).waitFor();
    expect(await cancel.count()).toBe(0);
    // Said once and for all: not read again.
    const last = reads();
    await page.clock.runFor(600_000);
    expect(reads()).toBe(last);
    await page.context().close();
  },
  T,
);

it(
  "refused, the item says that it can no longer be cancelled and why, without the button",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    let carriedOut = false;
    const { page, cancel } = await itemPage(() =>
      carriedOut
        ? { uncancellable: { reason: "row_erased", deletion: OTHER }, decisions: [] }
        : {
            cancellable_until: new Date(Date.now() + 3_600_000).toISOString(),
            cancellable_until_by: OTHER,
          },
    );
    await page.route(`**/web/pending/${MOCK_PENDING_4_ID}/resolution`, async (r) => {
      carriedOut = true;
      await r.fulfill({
        status: 500,
        json: {
          error: {
            code: "internal",
            message: "not implemented in this version",
            details: { reason: "not_implemented", kind: "executed_deletion_on_row" },
          },
        },
      });
    });
    await cancel.click();
    await page.getByText(s.deletionUncancellable, { exact: true }).waitFor();
    await page.getByText(s.deletionUncancellableErased).waitFor();
    expect(await page.getByRole("link", { name: OTHER }).count()).toBe(1);
    expect(await cancel.count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "after a cancellation, the rows another deletion had taken are listed with the fields that are back, and no others",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const { page, cancel } = await itemPage(() => ({}));
    await page.route(`**/web/pending/${MOCK_PENDING_4_ID}/resolution`, async (r) => {
      const target = { slot: "health", table: "runs", row: `r_${"D".repeat(16)}` };
      const cancelled = {
        rows: [
          { target: { ...target, row: `r_${"E".repeat(16)}` } },
          { target, came_back: { fields: ["note", "distance"] } },
        ],
        reverted: [],
        restored: [],
        kept_superseded: [],
        kept_effective: [],
        rejudged: [],
        derived: [],
      };
      const id = MOCK_PENDING_4_ID;
      await r.fulfill({
        json: {
          id,
          type: "deletion",
          decision: "cancel",
          item_ver: "2",
          status: "resolved",
          cancelled,
        },
      });
    });
    await cancel.click();
    const note = page.locator(".wv-banner", { hasText: s.deletionRowsCameBack });
    await note.waitFor();
    expect(await note.textContent()).toMatch(/D{16}: note, distance$/);
    expect(await note.textContent()).not.toContain("E".repeat(16));
    await page.context().close();
  },
  T,
);

it(
  "one that did not go through says first that the deletion is still carried out, then which to cancel first, in the dialog and on the item's page",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const expires_at = new Date(Date.now() + 6 * DAY).toISOString();
    const refusal = (more: object) => ({
      status: 500,
      json: { error: { code: "internal", message: "the change was not applied", ...more } },
    });
    const uncancelled = {
      deletion: MOCK_PENDING_4_ID,
      expires_at,
      cancellable_until: new Date(Date.now() + 2 * DAY).toISOString(),
      others: [OTHER],
    };
    // As the service gives it, alone, and from a service that does not say it.
    const cases = [{ uncancelled }, { uncancelled: { ...uncancelled, others: undefined } }, {}];
    const first = s.deletionNotCancelled("").slice(0, 14);
    const check = async (page: Page, press: () => Promise<void>) => {
      let n = 0;
      await page.route(/\/web\/pending\/[^/]+\/resolution$/, (r) =>
        r.fulfill(refusal(cases[n++] ?? {})),
      );
      const texts: string[] = [];
      for (const _ of cases) {
        const answered = page.waitForResponse((r) => r.url().endsWith("/resolution"));
        await press();
        await answered;
        const alert = page.getByRole("alert").filter({ hasText: "the change was not applied" });
        await alert.waitFor();
        texts.push((await alert.textContent()) ?? "");
      }
      expect(texts[0]?.startsWith(first)).toBe(true);
      expect(texts[0]).toContain(OTHER);
      expect(texts[0]?.indexOf(OTHER)).toBeLessThan(texts[0]?.indexOf("the change was") ?? 0);
      expect(texts[1]?.startsWith(first)).toBe(true);
      expect(texts[1]).not.toContain(OTHER);
      expect(texts[2]).toMatch(/^the change was not applied/);
    };
    const item = await itemPage(() => ({}));
    await check(item.page, () => item.cancel.click());
    await item.page.context().close();

    const page = await open(ROW_PAGE, "UTC");
    await page.getByRole("tab", { name: s.rowTabHistory }).click();
    await page.locator(".wv-tl-sources button, .wv-tl-sources a").first().click();
    await page.getByRole("button", { name: s.sourceDeleteAction }).click();
    const modal = page.locator(".wv-modal-wide");
    await modal.locator(".wv-grace-box").waitFor();
    await modal.locator(".wv-btn-danger").click();
    const cancel = modal.getByRole("button", { name: s.privacyDeleteCancelBtn, exact: true });
    await cancel.waitFor();
    await check(page, () => cancel.click());
    await page.context().close();
  },
  T,
);

it(
  "a source whose deletion is overdue says that the grace period ended, not until when it can be cancelled",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const ended = "2026-11-11T08:00:00.000Z";
    let overdue = true;
    const page = await open(ROW_PAGE, "UTC");
    await page.getByRole("tab", { name: s.rowTabHistory }).click();
    await page.route("**/web/sources/*", async (r) => {
      const answer = await r.fetch();
      const { text: _, file: __, produced: ___, ...source } = await answer.json();
      const deletion = { state: "pending", item: OTHER, expires_at: ended };
      await r.fulfill({
        response: answer,
        json: { ...source, deletion: overdue ? { ...deletion, overdue } : deletion },
      });
    });
    const said = async () => {
      await page.locator(".wv-tl-sources button, .wv-tl-sources a").first().click();
      const banner = page.locator(".wv-drawer .wv-banner");
      await banner.waitFor();
      const text = await banner.textContent();
      await page.locator(".wv-drawer").getByRole("button", { name: s.close, exact: true }).click();
      await page.locator(".wv-drawer").waitFor({ state: "detached" });
      return text;
    };
    const text = await said();
    expect(text).toMatch(/Its grace period ended at .*2026.* and it can no longer be cancelled/);
    expect(text).not.toContain("can be cancelled until");
    overdue = false;
    expect(await said()).toContain("It can be cancelled until");
    await page.context().close();
  },
  T,
);

/** What is thrown outside every test while `run` is under way, which Vitest would fail the run for. */
async function thrownOutside(run: (thrown: readonly unknown[]) => Promise<void>) {
  const thrown: unknown[] = [];
  const others = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", (e) => thrown.push(e));
  try {
    await run(thrown);
  } finally {
    process.removeAllListeners("unhandledRejection");
    for (const l of others) process.on("unhandledRejection", l);
  }
  return thrown.map(String);
}

it(
  "a reading still being answered when its page is closed does not fail the run",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(pendingItemPath(MOCK_PENDING_4_ID), "UTC");
    const held = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    const ended = Promise.withResolvers<unknown>();
    await page.route(`**/web/pending/${MOCK_PENDING_4_ID}`, async (r) => {
      const answer = await r.fetch();
      held.resolve();
      await closed.promise;
      const read = answer.json();
      read.then(ended.resolve, ended.resolve);
      await r.fulfill({ response: answer, json: await read });
    });
    await page.reload();
    await held.promise;
    const thrown = await thrownOutside(async () => {
      await page.context().close();
      closed.resolve();
      expect(String(await ended.promise)).toContain("disposed");
      await new Promise((r) => setTimeout(r, 200));
    });
    expect(thrown).toEqual([]);
  },
  T,
);

it(
  "what a handler throws while its page is open still fails the run",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(pendingItemPath(MOCK_PENDING_4_ID), "UTC");
    await page.route(`**/web/pending/${MOCK_PENDING_4_ID}`, async (r) => {
      await r.abort();
      throw new Error("a mistake in the handler");
    });
    const thrown = await thrownOutside(async (soFar) => {
      await page.reload();
      await expect.poll(() => soFar.length).toBeGreaterThan(0);
      await page.context().close();
    });
    expect(thrown[0]).toContain("a mistake in the handler");
  },
  T,
);
