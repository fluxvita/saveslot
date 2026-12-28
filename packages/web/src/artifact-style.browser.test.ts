// End-to-end browser verification of the top-right Artifact visual style dropdown:
// - defaults to `default` (no `data-artifact-style` attribute)
// - switches cleanly between `default`, `montra`, and `brutalist` with zero 390px overflow
// - persists independently per artifact across reloads
// - clears `data-artifact-style` when navigating away from the Artifact detail page

import { expect, it } from "vitest";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const viewer = viewerOnMock();

const SPENDING_ID = `ar_${"A".repeat(16)}`;
const RUNS_ID = `ar_${"B".repeat(16)}`;

it("switches styles from the top-right dropdown, persists per artifact, stays overflow-free at 390px, and clears on leave", {
  timeout: T,
}, async (ctx) => {
  if (viewer.skipped()) return ctx.skip();
  const page = await viewer.open("/");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => localStorage.setItem("saveslot.web.locale.v1", "en"));

  await page.goto(new URL(`/artifacts/${SPENDING_ID}`, page.url()).href);
  const trigger = page.locator(".wv-style-btn");
  await trigger.waitFor({ timeout: 20_000 });

  // Default style leaves data-artifact-style unset.
  expect(await trigger.textContent()).toContain("Default");
  expect(await page.locator("html").getAttribute("data-artifact-style")).toBeNull();
  expect(await page.locator(".ss-bento").getAttribute("data-artifact-style")).toBeNull();

  // Switch to Montra and verify DOM + localStorage.
  await trigger.click();
  await page.locator('.wv-style-popover [role="menuitemradio"]', { hasText: "Montra" }).click();
  expect(await trigger.textContent()).toContain("Montra");
  expect(await page.locator("html").getAttribute("data-artifact-style")).toBe("montra");
  expect(await page.locator(".ss-bento").getAttribute("data-artifact-style")).toBe("montra");

  // Switch to Keepsake Stub and verify DOM + 390px zero overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await trigger.click();
  await page
    .locator('.wv-style-popover [role="menuitemradio"]', { hasText: "Keepsake Stub" })
    .click();
  expect(await trigger.textContent()).toContain("Keepsake Stub");
  expect(await page.locator("html").getAttribute("data-artifact-style")).toBe("stub");
  expect(await page.locator(".ss-bento").getAttribute("data-artifact-style")).toBe("stub");
  expect(
    await page.locator("html").evaluate((e) => {
      const d = e as unknown as { scrollWidth: number; clientWidth: number };
      return d.scrollWidth - d.clientWidth;
    }),
  ).toBeLessThanOrEqual(0);

  // Switch to Neo-Brutalist and check 390px viewport has zero horizontal overflow (closed & open menu).
  await trigger.click();
  await page
    .locator('.wv-style-popover [role="menuitemradio"]', { hasText: "Neo-Brutalist" })
    .click();
  expect(await trigger.textContent()).toContain("Neo-Brutalist");
  expect(await page.locator("html").getAttribute("data-artifact-style")).toBe("brutalist");
  expect(
    await page.locator("html").evaluate((e) => {
      const d = e as unknown as { scrollWidth: number; clientWidth: number };
      return d.scrollWidth - d.clientWidth;
    }),
  ).toBeLessThanOrEqual(0);

  await trigger.click();
  await page.locator(".wv-style-popover").waitFor();
  expect(
    await page.locator("html").evaluate((e) => {
      const d = e as unknown as { scrollWidth: number; clientWidth: number };
      return d.scrollWidth - d.clientWidth;
    }),
  ).toBeLessThanOrEqual(0);
  await page.keyboard.press("Escape");
  expect(await page.locator(".wv-style-popover").count()).toBe(0);

  // Reloading the same artifact preserves Neo-Brutalist.
  await page.reload();
  await trigger.waitFor({ timeout: 20_000 });
  expect(await trigger.textContent()).toContain("Neo-Brutalist");
  expect(await page.locator("html").getAttribute("data-artifact-style")).toBe("brutalist");

  // Another artifact remains on Default independently.
  await page.goto(new URL(`/artifacts/${RUNS_ID}`, page.url()).href);
  await trigger.waitFor({ timeout: 20_000 });
  expect(await trigger.textContent()).toContain("Default");
  expect(await page.locator("html").getAttribute("data-artifact-style")).toBeNull();

  // Returning to the first artifact restores Neo-Brutalist, and leaving to /artifacts clears it.
  await page.goto(new URL(`/artifacts/${SPENDING_ID}`, page.url()).href);
  await trigger.waitFor({ timeout: 20_000 });
  expect(await page.locator("html").getAttribute("data-artifact-style")).toBe("brutalist");

  await page.locator(".wv-crumb-link").click();
  await expect.poll(() => page.locator("html").getAttribute("data-artifact-style")).toBeNull();
  await page.close();
});
