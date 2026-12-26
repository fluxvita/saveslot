// The time zones of what is shown (docs/spec/13-web-viewer/05-browsing.md §12), in a real browser on
// devices in several zones: a slot's content is the same on each, and the page says whose zone it is.

import type { Page } from "playwright";
import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import {
  MOCK_HEALTH_SLOT_ID,
  MOCK_LEDGER_SLOT_ID,
  MOCK_PENDING_4_ID,
  MOCK_PENDING_9_ID,
  MOCK_TABLE_EXPENSES_ID,
  MOCK_TABLE_WORKOUTS_ID,
} from "./mock/browsing-fixtures.ts";
import { artifactPath, pendingItemPath, rowPath, slotPath, tablePath } from "./routes.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const { open, skipped } = viewerOnMock();
const s = getStrings("en");

/** The slots' zone, and devices west of it, on another day, and in it. */
const SLOT = "Asia/Shanghai";
const AWAY = ["America/New_York", "Pacific/Kiritimati"];
const EXPENSE = `r_${"0".repeat(15)}1`;
const WORKOUT = `r_${"0".repeat(13)}201`;

/** A text with a day and a time: WebKit writes "at" between them, the others a comma. */
const at = (text: string) =>
  new RegExp(
    `^${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/, (?=\d\d:)/, "(?:,| at) ")}$`,
  );
const note = (page: Page) => page.locator(".wv-zone-note, .ss-zone-note");
const main = (page: Page) => page.locator("main").innerText();

it(
  "a table's instants and dates are the same on every device; one away names the slot's zone",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const seen: string[] = [];
    for (const zone of [SLOT, ...AWAY]) {
      const page = await open(tablePath(MOCK_HEALTH_SLOT_ID, MOCK_TABLE_WORKOUTS_ID), zone);
      // Written at 11:10 in Paris.
      const cell = page.getByRole("cell", { name: at("Dec 12, 2026, 18:10") });
      await cell.waitFor();
      expect(await cell.getAttribute("title")).toMatch(at("Dec 12, 2026, 18:10:00 GMT+8"));
      seen.push(await page.locator("table").first().innerText());
      if (zone === SLOT) expect(await note(page).count()).toBe(0);
      else expect(await note(page).innerText()).toBe(s.timesInZone(SLOT));
      await page.context().close();
    }
    expect(new Set(seen).size).toBe(1);
  },
  T,
);

it(
  "a record's values and history are in the slot's zone, and a moment of it typed again is the same",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    for (const zone of [SLOT, ...AWAY]) {
      const page = await open(rowPath(MOCK_HEALTH_SLOT_ID, MOCK_TABLE_WORKOUTS_ID, WORKOUT), zone);
      await page.getByText(at("Dec 14, 2026, 07:30")).first().waitFor();
      if (zone === SLOT) expect(await note(page).count()).toBe(0);
      else expect(await note(page).innerText()).toBe(s.timesInZones(SLOT, zone));

      await page.goto(
        new URL(rowPath(MOCK_LEDGER_SLOT_ID, MOCK_TABLE_EXPENSES_ID, EXPENSE), page.url()).href,
      );
      await page.getByRole("tab", { name: s.rowTabHistory }).click();
      // Recorded at 09:15 UTC.
      const recorded = page.locator("time", { hasText: at("Dec 14, 2026, 17:15") }).first();
      await recorded.waitFor();
      expect(await recorded.getAttribute("title")).toMatch(at("Dec 14, 2026, 17:15:00 GMT+8"));
      // As it is read on the page, without an offset.
      await page.getByRole("tab", { name: s.rowHistoryAsOf }).click();
      const asked = page.waitForRequest(
        (r) => r.url().endsWith("/web/history") && (r.postData() ?? "").includes("as_of"),
      );
      await page.getByLabel(s.rowHistoryAsOfInputLabel).fill("2026-12-14T17:15:00");
      await page.getByRole("button", { name: s.rowHistoryAsOfApply }).click();
      // The service reads it in the slot's zone: it is sent as typed.
      expect((await asked).postDataJSON()).toMatchObject({ as_of: "2026-12-14T17:15:00" });
      await page.context().close();
    }
  },
  T,
);

it(
  "an Artifact's blocks are the same on every device, and say whose zone they are in",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const seen: string[] = [];
    for (const zone of [SLOT, ...AWAY]) {
      const page = await open(artifactPath(`ar_${"A".repeat(16)}`), zone);
      await page.locator(".ss-bento table").first().waitFor();
      seen.push((await page.locator(".ss-bento table").allInnerTexts()).join("\n"));
      if (zone === SLOT) expect(await note(page).count()).toBe(0);
      else expect(await note(page).innerText()).toBe(s.timesInZones(SLOT, zone));
      await page.context().close();
    }
    expect(new Set(seen).size).toBe(1);
  },
  T,
);

it(
  "a pending item: its values in the slot's zone, when it was opened in the device's, a deadline with its zone",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    for (const [zone, opened, deadline] of [
      [SLOT, "Dec 21, 2026, 16:00", "Dec 28, 2026, 16:00"],
      ["America/New_York", "Dec 21, 2026, 03:00", "Dec 28, 2026, 03:00 (America/New_York)"],
    ] as const) {
      const page = await open(pendingItemPath(MOCK_PENDING_4_ID), zone);
      await page.getByText(at(opened)).first().waitFor();
      // Until the table is read the zone is named, whichever it is.
      const line = page.getByText(at(s.pendingDeletionAbsoluteDeadline(deadline)));
      await line.first().waitFor();
      if (zone === SLOT) expect(await note(page).count()).toBe(0);
      else expect(await note(page).innerText()).toBe(s.timesInZones(SLOT, zone));

      // What it proposes.
      await page.route(`**/web/pending/${MOCK_PENDING_9_ID}`, async (r) => {
        const answer = await r.fetch();
        const detail = await answer.json();
        detail.effective.values = { performed_at: "2026-12-12T11:10:00+01:00[Europe/Paris]" };
        await r.fulfill({ response: answer, json: detail });
      });
      await page.goto(new URL(pendingItemPath(MOCK_PENDING_9_ID), page.url()).href);
      await page.getByText(at("Dec 12, 2026, 18:10")).waitFor();

      // Its table cannot be read: the value as the service gives it.
      await page.route("**/web/slots/*/tables/*", (r) => r.fulfill({ status: 500, json: {} }));
      await page.reload();
      await page.getByText("2026-12-12T11:10:00+01:00[Europe/Paris]").waitFor();
      expect(await note(page).count()).toBe(0);
      await page.context().close();
    }
  },
  T,
);

it(
  "a slot's page names both zones; pages that are not about one slot name none",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const [zone] = AWAY as [string];
    const page = await open(slotPath(MOCK_LEDGER_SLOT_ID), zone);
    await note(page).waitFor();
    expect(await note(page).innerText()).toBe(s.timesInZones(SLOT, zone));
    for (const [path, heading] of [
      ["/pending", s.navPending],
      ["/connections", s.navConnections],
    ] as const) {
      await page.goto(new URL(path, page.url()).href);
      await page.getByRole("heading", { name: heading }).first().waitFor();
      await page.locator("time").first().waitFor();
      expect(await note(page).count()).toBe(0);
      expect(await main(page)).not.toContain(SLOT);
    }
    await page.context().close();
  },
  T,
);
