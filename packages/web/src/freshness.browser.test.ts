// The row with the time of the query, when the tables used last changed, and the refresh button, on
// a phone: the words go on as many lines as they need, and the button keeps its size.

import { expect, it } from "vitest";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const viewer = viewerOnMock();

it.for([390, 320])(
  "at %s pixels the longest words leave the refresh button its size, and the page does not scroll sideways",
  { timeout: T },
  async (width, ctx) => {
    if (viewer.skipped()) return ctx.skip();
    const page = await viewer.open("/");
    await page.setViewportSize({ width, height: 900 });
    // With the year, and the words on linked tables.
    await page.route(/\/web\/artifacts/, async (route) => {
      const answer = await route.fetch();
      const body = await answer.json();
      const e = body.evaluation ?? body;
      if (e.queries !== undefined) {
        e.tables_changed_at = "2025-12-13T18:00:00.000Z";
        for (const q of Object.values(e.queries) as { linked?: unknown[] }[]) q.linked = [];
      }
      await route.fulfill({ response: answer, json: body });
    });
    await page.evaluate(() => localStorage.setItem("saveslot.web.locale.v1", "en"));
    await page.goto(new URL(`/artifacts/ar_${"A".repeat(16)}`, page.url()).href);
    const row = page.locator(".wv-freshness-row");
    await expect
      .poll(() => row.textContent(), { timeout: 20_000 })
      .toMatch(/2025.*\(linked tables not included\)/);
    const box = await row.locator("button").boundingBox();
    expect([box?.width, box?.height]).toEqual([32, 32]);
    expect(
      await page.locator("html").evaluate((e) => {
        const d = e as unknown as { scrollWidth: number; clientWidth: number };
        return d.scrollWidth - d.clientWidth;
      }),
    ).toBeLessThanOrEqual(0);
    await page.context().close();
  },
);
