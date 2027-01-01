// A deletion another one of the same row limits (04-contract-types §4.8 `CancelLimit`), on its page: when that
// one is due, and when cancelling is refused, the item is read again and says what the service says.

import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import { MOCK_PENDING_4_ID } from "./mock/browsing-fixtures.ts";
import { pendingItemPath } from "./routes.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const { open, skipped } = viewerOnMock();
const s = getStrings("en");
const OTHER = `pi_${"C".repeat(16)}`;
const DAY = 86_400_000;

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
  await page.reload();
  const cancel = page.getByRole("button", { name: s.pendingDecisionLabels.cancel, exact: true });
  await cancel.waitFor();
  return { page, cancel, reads: () => reads };
}

it(
  "when the other one is due the item is read once more, and the button stays while the service still offers it",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const due = new Date(Date.now() + 8_000).toISOString();
    const { page, cancel, reads } = await itemPage(() => ({
      cancellable_until: due,
      cancellable_until_by: OTHER,
    }));
    await page.getByRole("link", { name: OTHER }).waitFor();
    const before = reads();
    await expect.poll(reads, { timeout: 20_000 }).toBe(before + 1);
    await page.getByText(s.pendingDeletionGraceEndedNote).waitFor();
    // The time is still past: not read again and again.
    await page.waitForTimeout(4_000);
    expect(reads()).toBe(before + 1);
    expect(await cancel.count()).toBe(1);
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
