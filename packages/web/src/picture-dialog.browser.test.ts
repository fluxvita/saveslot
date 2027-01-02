// Saving an Artifact as a picture (docs/spec/13-web-viewer/05-browsing.md «Saving it as a picture»), in a real
// browser. How a picture is drawn is tested with the components (packages/ui/src/picture.browser.test.ts).

import { readFileSync } from "node:fs";
import type { Page } from "playwright";
import { expect, it } from "vitest";
import { formatInstantShort, getStrings } from "./i18n.ts";
import { ARTIFACTS } from "./mock/fixtures.ts";
import { pictureFile, placed } from "./picture-places.ts";
import { T, viewerOnMock } from "./viewer-on-mock.fixture.ts";

const { open, skipped, store } = viewerOnMock();
const s = getStrings("en");
const t = s.picture;
const [SPENDING] = ARTIFACTS.map((x) => x.summary) as [(typeof ARTIFACTS)[number]["summary"]];
const HOME = `/artifacts/${SPENDING.id}`;
const SCAN = "Scan for the";

const dialog = (page: Page) => page.getByRole("dialog", { name: t.heading, exact: true });
const button = (page: Page, name: string) =>
  dialog(page).getByRole("button", { name, exact: true });
/** What the picture says, in the order in which it is drawn. */
const said = (page: Page) => dialog(page).getByRole("img").getAttribute("aria-label");
const pixels = (page: Page) =>
  dialog(page)
    .locator("canvas")
    .evaluate((c) => (c as unknown as { toDataURL(): string }).toDataURL());

/** The bars of the page as months of this year and the one before, which can be compared. */
async function twoYears(page: Page) {
  const rows = [2025, 2026].flatMap((y) =>
    Array.from({ length: 11 }, (_, i) => [
      `${y}-${String(i + 1).padStart(2, "0")}-01`,
      300 + ((i * 7) % 5) * 90 + (y - 2025) * 40,
    ]),
  );
  // biome-ignore lint/suspicious/noExplicitAny: an answer of the mock
  const daily = (body: any) => {
    const q = (body.evaluation ?? body).queries?.daily;
    if (q === undefined) return;
    const at = (name: string) => q.columns.findIndex((c: { name: string }) => c.name === name);
    q.rows = rows.map(([day, total]) => {
      const row = q.columns.map(() => null);
      row[at("spent_on")] = day;
      row[at("total")] = total;
      return row;
    });
  };
  await page.route(`**/web${HOME}**`, async (r) => {
    const answer = await r.fetch();
    if (answer.status() !== 200) return r.fulfill({ response: answer });
    const body = await answer.json();
    daily(body);
    await r.fulfill({ response: answer, json: body });
  });
  await page.goto(new URL(HOME, page.url()).href);
}

/** From the sharing dialog, which the picture's is over. */
async function openPicture(page: Page) {
  await page.getByRole("button", { name: s.shared.share, exact: true }).click();
  await page
    .getByRole("dialog", { name: s.shared.shareWhat(SPENDING.title) })
    .getByRole("button", { name: t.heading, exact: true })
    .click();
  await dialog(page).getByRole("img").waitFor();
  await expect.poll(() => said(page)).toContain(SPENDING.title);
}

it("one that is on the picture already changes places, and what is not there changes nothing", () => {
  expect(placed(["a", "b", "c"], 0, "c")).toEqual(["c", "b", "a"]);
  expect(placed(["a", "b"], 1, "b")).toEqual(["a", "b"]);
  expect(placed(["a", "b"], 0, "x")).toEqual(["a", "b"]);
  expect(placed(["a", "b"], 5, "a")).toEqual(["a", "b"]);
});

it("the file's name has no character a file system refuses, and is never only a date", () => {
  const at = "2026-12-30T21:40:00Z";
  expect(pictureFile('Runs: 2026/12 "all"?', at, "UTC")).toBe("Runs 2026 12 all 2026-12-30.png");
  expect(pictureFile("..\\..\u202e\u0000", at, "UTC")).toBe("SaveSlot 2026-12-30.png");
  expect(pictureFile("跑".repeat(60), at, "UTC")).toBe(`${"跑".repeat(40)} 2026-12-30.png`);
});

it("the file's day is the one the picture says, in the time zone of the data", () => {
  const at = "2026-12-30T21:40:00Z";
  for (const [zone, day] of [
    ["Asia/Shanghai", 31],
    ["UTC", 30],
    ["America/New_York", 30],
    ["Nowhere/Known", 30],
  ] as const) {
    expect(pictureFile("Runs", at, zone)).toBe(`Runs 2026-12-${day}.png`);
    expect(formatInstantShort(at, "en", { includeYear: true, timeZone: zone })).toContain(
      `Dec ${day}, 2026`,
    );
  }
});

it(
  "another number in a place: the two change places, the choice stays in another shape, and the focus goes back",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME, "UTC");
    await openPicture(page);
    const first = button(page, t.change("number", "Entries"));
    await first.click();
    const list = dialog(page).getByRole("radiogroup");
    expect(await list.getByRole("radio", { name: /^Entries/ }).isChecked()).toBe(true);
    expect(await list.locator("label", { hasText: "Spent" }).textContent()).toContain(t.swaps);
    const before = (await said(page)) ?? "";
    expect(before.indexOf("Entries")).toBeLessThan(before.indexOf("Spent"));
    await list.getByRole("radio", { name: /^Spent/ }).check();
    await expect
      .poll(async () => {
        const now = (await said(page)) ?? "";
        return now.indexOf("Spent") < now.indexOf("Entries");
      })
      .toBe(true);
    // Escape leaves the list, and the dialog stays.
    await page.keyboard.press("Escape");
    await list.waitFor({ state: "detached" });
    const now = button(page, t.change("number", "Spent")).first();
    await expect.poll(() => now.and(page.locator(":focus")).count()).toBe(1);
    await dialog(page).getByRole("radio", { name: t.shapes.landscape, exact: true }).check();
    const wide = (await said(page)) ?? "";
    expect(wide.indexOf("Spent")).toBeLessThan(wide.indexOf("Entries"));
    await page.keyboard.press("Escape");
    await dialog(page).waitFor({ state: "detached" });
    // Back in the sharing dialog.
    await page.getByText(s.shared.people, { exact: true }).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "what is saved is what is previewed, in a file of the page's title",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME, "UTC");
    await openPicture(page);
    await dialog(page).getByRole("radio", { name: t.tones.dark, exact: true }).check();
    const shown = await pixels(page);
    const got = page.waitForEvent("download");
    await button(page, t.save).click();
    const file = await got;
    expect(file.suggestedFilename()).toMatch(/ \d{4}-\d{2}-\d{2}\.png$/);
    const bytes = readFileSync(await file.path());
    expect(`data:image/png;base64,${bytes.toString("base64")}`).toBe(shown);
    await dialog(page).getByText(t.saved).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "what is copied is what is previewed, and a failure is said",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/artifacts", "UTC");
    await page.addInitScript(() => {
      // biome-ignore lint/suspicious/noExplicitAny: the page's globals
      const g = globalThis as any;
      g.__copied = [];
      const write = async ([item]: { getType(t: string): Promise<unknown> }[]) => {
        if (g.__copied.length > 0) throw new Error("no");
        const reader = new g.FileReader();
        reader.readAsDataURL(await item?.getType("image/png"));
        await new Promise((done) => {
          reader.onload = done;
        });
        g.__copied.push(reader.result);
      };
      Object.defineProperty(g.navigator, "clipboard", { value: { write } });
    });
    await page.goto(new URL(HOME, page.url()).href);
    await openPicture(page);
    await dialog(page).getByRole("radio", { name: t.tones.dark, exact: true }).check();
    const shown = await pixels(page);
    await button(page, t.copy).click();
    await dialog(page).getByText(t.copied, { exact: true }).waitFor();
    expect(
      await page.evaluate(() => (globalThis as unknown as { __copied: string[] }).__copied),
    ).toEqual([shown]);
    await button(page, t.copy).click();
    await dialog(page).getByText(t.copyFailed).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "a code only while the page is public, and the dialog says which",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const sharing = store().sharing;
    const was = sharing.public;
    try {
      delete sharing.public;
      const page = await open(HOME, "UTC");
      await openPicture(page);
      await dialog(page).getByText(t.noCode).waitFor();
      expect(await said(page)).not.toContain(SCAN);
      for (const state of ["active", "paused"] as const) {
        sharing.public = {
          share: `sh_${"5".repeat(16)}`,
          state,
          published_at: SPENDING.updated_at,
        };
        await page.reload();
        await openPicture(page);
        await dialog(page)
          .getByText(state === "active" ? t.withCode : t.noCode)
          .waitFor();
        expect((await said(page))?.includes(SCAN)).toBe(state === "active");
      }
      await page.context().close();
    } finally {
      if (was === undefined) delete sharing.public;
      else sharing.public = was;
    }
  },
  T,
);

it(
  "a page without a number or a chart says so, and has nothing to save",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/artifacts", "UTC");
    await page.route(`**/web${HOME}**`, async (r) => {
      const answer = await r.fetch();
      const body = await answer.json();
      if (body.spec?.blocks !== undefined)
        body.spec.blocks = [{ id: "a", type: "text", body: "x" }];
      await r.fulfill({ response: answer, json: body });
    });
    await page.goto(new URL(HOME, page.url()).href);
    await page.getByRole("button", { name: s.shared.share, exact: true }).click();
    await page.getByRole("button", { name: t.heading, exact: true }).click();
    await dialog(page).getByText(t.nothing).waitFor();
    expect(await button(page, t.save).count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "on a touch screen it is sent by the system's sheet; closing that says nothing, a failure is said",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/artifacts", "UTC");
    await page.addInitScript(() => {
      // biome-ignore lint/suspicious/noExplicitAny: the page's globals
      const g = globalThis as any;
      const media = g.matchMedia.bind(g);
      g.matchMedia = (q: string) => (q === "(pointer: coarse)" ? { matches: true } : media(q));
      g.__sent = [];
      g.navigator.canShare = () => true;
      g.navigator.share = async ({
        files,
      }: {
        files: { name: string; type: string; size: number }[];
      }) => {
        g.__sent.push(...files.map((f) => [f.name, f.type, f.size > 1_000]));
        throw g.__sent.length === 1 ? new g.DOMException("", "AbortError") : new Error("no");
      };
    });
    await page.goto(new URL(HOME, page.url()).href);
    await openPicture(page);
    const status = dialog(page).getByRole("status");
    const sent = () => page.evaluate(() => (globalThis as unknown as { __sent: unknown[] }).__sent);
    await button(page, t.send).click();
    await expect.poll(async () => (await sent()).length).toBe(1);
    expect(await sent()).toEqual([[expect.stringMatching(/\.png$/), "image/png", true]]);
    expect(await status.textContent()).toBe("");
    await button(page, t.send).click();
    await dialog(page).getByText(t.sendFailed).waitFor();
    await page.context().close();
  },
  T,
);

it(
  "without sharing, in local mode, it is opened from the head of the page and has no code",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open("/artifacts", "UTC");
    await page.route("**/web/session", async (r) => {
      const answer = await r.fetch();
      await r.fulfill({ response: answer, json: { ...(await answer.json()), mode: "local" } });
    });
    await page.goto(new URL(HOME, page.url()).href);
    await page.getByRole("button", { name: t.heading, exact: true }).click();
    await dialog(page).getByText(t.noCode).waitFor();
    await expect.poll(() => said(page)).toContain(SPENDING.title);
    expect(await page.getByRole("button", { name: s.shared.share, exact: true }).count()).toBe(0);
    await page.context().close();
  },
  T,
);

it(
  "against last year is offered where the page has the year before, and is never what a picture begins with",
  async (ctx) => {
    if (skipped()) return ctx.skip();
    const page = await open(HOME, "UTC");
    const choice = (name: string) => dialog(page).getByRole("radio", { name, exact: true });
    await openPicture(page);
    expect(await choice(t.layouts.compare).count()).toBe(0);
    await twoYears(page);
    await openPicture(page);
    for (const name of Object.values(t.layouts)) expect(await choice(name).count()).toBe(1);
    expect(await choice(t.layouts.overview).isChecked()).toBe(true);
    await choice(t.layouts.compare).check();
    await expect.poll(() => said(page)).toContain("2025");
    // One chart can be compared: no other one to have there.
    expect(await dialog(page).locator(".wv-picture-slot").count()).toBe(0);
    await page.context().close();
  },
  T,
);
