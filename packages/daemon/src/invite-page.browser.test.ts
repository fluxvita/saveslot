// Accepting an invitation in a real browser (05-surfaces §15 "The page for accepting an
// invitation"): its script, its policy and a login on another origin, which a test that sends
// requests itself does not see. The service and the login are the server package's fixture's.
// Runs where the browser is installed, as packages/ui's (guarantees.browser.test.ts).

import { existsSync } from "node:fs";
import {
  type Browser,
  type BrowserContext,
  chromium,
  firefox,
  type Page,
  webkit,
} from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { inviteBed } from "../../server/src/testing/invite-page.fixture.ts";
import { testRoot } from "./test-root.fixture.ts";

const T = 120_000;
const ENGINE = { chromium, firefox, webkit }[process.env["SAVESLOT_TEST_BROWSER"] ?? "chromium"];
if (ENGINE === undefined) throw new Error("SAVESLOT_TEST_BROWSER: chromium, firefox or webkit");
const RUN =
  process.env["SAVESLOT_TEST_BROWSER_REQUIRED"] === "1" || existsSync(ENGINE.executablePath());

const tmp = testRoot("saveslot-invite-page-", T);

describe.skipIf(!RUN)("accepting an invitation, in a browser", () => {
  let browser: Browser;
  let context: BrowserContext;
  let page: Page;
  let b: Awaited<ReturnType<typeof inviteBed>>;
  /** Every address the browser asked for, and what each page wrote to its console as an error. */
  let asked: string[] = [];
  let errors: string[] = [];

  beforeAll(async () => {
    b = await inviteBed(tmp.root);
    browser = await ENGINE.launch();
  }, T);
  afterAll(async () => {
    await browser?.close();
    await b?.close();
  }, T);
  beforeEach(async () => {
    await b.reset();
    context = await browser.newContext({ locale: "en-US" });
    page = await context.newPage();
    asked = [];
    errors = [];
    page.on("request", (r) => asked.push(r.url(), r.headers()["referer"] ?? ""));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e)));
  }, T);
  afterEach(() => context.close(), T);

  const link = async () => {
    const { token } = await b.send();
    return { token, url: `${b.base}/invite#${token}` };
  };
  const kept = () => page.evaluate(() => sessionStorage.getItem("saveslot_invite"));
  const signIn = (who: string) => page.getByRole("link", { name: who }).click();

  it(
    "the link, a login on another origin, back to the same invitation, accepted; the token is in no address asked for",
    async () => {
      const { token, url } = await link();
      await page.goto(url);
      await signIn("ann");
      await page.getByRole("button", { name: "Accept" }).waitFor();
      expect(new URL(page.url()).hash).toBe("");
      expect(await kept()).toBe(token);
      await page.getByRole("button", { name: "Accept" }).click();
      await page.getByRole("heading", { name: "Accepted, waiting" }).waitFor();
      expect(await kept()).toBeNull();
      expect(asked.filter((u) => u.includes(token))).toEqual([]);
      expect(errors.filter((e) => /Content.Security.Policy|Error/i.test(e))).toEqual([]);
    },
    T,
  );

  it(
    "another account logs in from the page and comes back to the same invitation; declining drops the token",
    async () => {
      const { url } = await link();
      await page.goto(url);
      await signIn("ann");
      await page.getByRole("button", { name: "Ann <b>" }).click();
      await page.getByRole("button", { name: "Switch account" }).click();
      await signIn("ben");
      await page.getByRole("button", { name: "Decline" }).waitFor();
      expect(await page.getByRole("button", { name: "Ben" }).count()).toBe(1);
      await page.getByRole("button", { name: "Decline" }).click();
      await page.getByText("You declined").waitFor();
      expect(await kept()).toBeNull();
    },
    T,
  );

  it(
    "a second link opened in the same tab, on the page already, takes the first one's place",
    async () => {
      const [one, two] = [await link(), await link()];
      await page.goto(one.url);
      await signIn("ann");
      await page.getByRole("button", { name: "Accept" }).waitFor();
      await page.goto(two.url);
      await expect.poll(kept, { timeout: 10_000 }).toBe(two.token);
      await expect
        .poll(() => page.locator('input[name="token"]').inputValue(), { timeout: 10_000 })
        .toBe(two.token);
      expect(new URL(page.url()).hash).toBe("");
    },
    T,
  );

  it(
    "with no token kept, says to open the link again",
    async () => {
      await page.goto(`${b.base}/invite`);
      await page.getByText("Open the invitation link again").waitFor();
      expect(await page.getByText("Opening the invitation").isVisible()).toBe(false);
    },
    T,
  );
});
