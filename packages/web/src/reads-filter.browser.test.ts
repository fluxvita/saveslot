// The slot filter of the read audit (./components/ReadsPage.tsx), in a real browser: a read of
// several slots is in the list of each, and the page says which lists no slot's filter has.

import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const { open, skipped } = viewerOnMock();
const s = getStrings("en");

it(
  "a read of two slots is in the list of each, and the page says what the filter leaves out",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/reads");
    const across = page.locator(".wv-pending-row", { hasText: "health.sleep" });
    const ofNoSlot = page.locator(".wv-pending-row", { hasText: s.connectionStates.revoked });
    const filter = page
      .locator("label", { has: page.getByText(s.pendingSlotFilterLabel, { exact: true }) })
      .locator("select");
    const notice = page.getByText(s.readsSlotNotice);
    await across.waitFor();
    expect(await ofNoSlot.count()).toBe(1);
    expect(await notice.count()).toBe(0);
    for (const slot of ["ledger", "health"]) {
      await filter.selectOption(slot);
      await notice.waitFor();
      await ofNoSlot.waitFor({ state: "detached" });
      await across.waitFor();
    }
    await filter.selectOption("");
    await ofNoSlot.waitFor();
    expect(await notice.count()).toBe(0);
    await page.context().close();
  },
  T,
);
