// When the page of a shared Artifact checks, and what it shows after each answer (13-web-viewer/
// 05-browsing «Shared with me»), by a clock of the test's own. Fictional data.

import type { SharedEvaluateResult, SharedEvaluation } from "@fluxvita/saveslot-contract";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WebError } from "./client.ts";
import { CHECK_AGAIN_MS, CHECK_EVERY_MS, SharedRefresh } from "./shared-refresh.ts";

const SHARE = "sh_1111111111111111";
const made = (etag: string): SharedEvaluation => ({
  share: SHARE,
  at: "2026-12-18T10:00:00.000Z",
  view: { spec_version: 1, title: "Spending", blocks: [] },
  params: {},
  timezone: "UTC",
  etag,
  queries: {},
});
const refused = (status: number, code: string, retryAfter?: number) =>
  new WebError(status, { error: { code } }, retryAfter);

let answers: (SharedEvaluateResult | Error)[];
let sent: { params?: unknown; etag?: string }[];
let hidden: boolean;
let signedOut: number;
let page: SharedRefresh;

beforeEach(() => {
  vi.useFakeTimers();
  answers = [];
  sent = [];
  hidden = false;
  signedOut = 0;
  page = new SharedRefresh({
    evaluate: async ({ signal: _, ...o }) => {
      sent.push(o);
      const a = answers.shift() ?? { not_modified: true as const, etag: o.etag ?? "" };
      if (a instanceof Error) throw a;
      return a;
    },
    hidden: () => hidden,
    onUnauthorized: () => signedOut++,
  });
});
afterEach(() => {
  page.dispose();
  vi.useRealTimers();
});

it("checks every five minutes with its etag; unchanged, what is shown stays", async () => {
  answers = [made("a")];
  await page.check();
  expect(page.state()).toMatchObject({ kind: "shown", evaluation: { etag: "a" } });
  await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS - 1);
  expect(sent).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(sent).toEqual([{}, { etag: "a" }]);
  expect(page.state()).toMatchObject({ evaluation: { etag: "a" }, unchangedAt: expect.any(Date) });
  answers = [made("b")];
  await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
  expect(page.state()).toMatchObject({ evaluation: { etag: "b" } });
  expect(page.state()).not.toHaveProperty("unchangedAt");
});

it("not in the background; back, at once when the last check is 30 seconds old, and not before", async () => {
  answers = [made("a")];
  await page.check();
  hidden = true;
  page.seen();
  await vi.advanceTimersByTimeAsync(CHECK_AGAIN_MS - 1);
  hidden = false;
  page.seen();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toHaveLength(1);
  hidden = true;
  page.seen();
  await vi.advanceTimersByTimeAsync(3 * CHECK_EVERY_MS);
  expect(sent).toHaveLength(1);
  hidden = false;
  page.seen();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toHaveLength(2);
});

it("not available: taken away at once, still checked, and back by itself", async () => {
  answers = [made("a"), { share: SHARE, available: false }, made("c")];
  await page.check();
  await page.check();
  expect(page.state()).toEqual({ kind: "unavailable", checking: false });
  await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
  // Nothing is shown, so there is no `etag` to compare with.
  expect(sent[2]).toEqual({});
  expect(page.state()).toMatchObject({ kind: "shown", evaluation: { etag: "c" } });
});

it("withdrawn: taken away at once, and never checked again", async () => {
  answers = [made("a"), refused(404, "not_found")];
  await page.check();
  await page.check();
  expect(page.state()).toEqual({ kind: "gone", checking: false });
  await vi.advanceTimersByTimeAsync(3 * CHECK_EVERY_MS);
  page.seen();
  await page.check();
  await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
  expect(sent).toHaveLength(2);
});

it.each([
  ["the tenant cannot be read", refused(503, "unavailable", 1)],
  ["no answer", new TypeError("fetch failed")],
])(
  "%s: what is shown stays and is said not to be updated, until a check succeeds",
  async (_, e) => {
    answers = [made("a"), e];
    await page.check();
    await page.check();
    expect(page.state()).toMatchObject({ kind: "shown", evaluation: { etag: "a" }, failed: e });
    await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
    expect(sent).toHaveLength(3);
    expect(page.state()).not.toHaveProperty("failed");
  },
);

it("limited: again after retry_after, and coming back to the page does not go before it", async () => {
  answers = [made("a"), refused(429, "rate_limited", 40)];
  await page.check();
  await page.check();
  await vi.advanceTimersByTimeAsync(CHECK_AGAIN_MS);
  page.seen();
  await vi.advanceTimersByTimeAsync(9_999);
  expect(sent).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(sent).toHaveLength(3);
});

it("other parameters: no etag of the ones before; no longer taken, the defaults, once", async () => {
  const params = { who: "b" };
  answers = [made("a"), made("b")];
  await page.check();
  await page.choose(params);
  expect(sent[1]).toEqual({ params });
  answers = [refused(400, "invalid_argument"), refused(400, "invalid_argument")];
  await page.check();
  expect(sent.slice(2)).toEqual([{ params, etag: "b" }, {}]);
  expect(page.state()).toMatchObject({ kind: "shown", failed: expect.any(WebError) });
});

it("signed out: nothing of it is kept, and no more is asked", async () => {
  answers = [made("a"), refused(401, "unauthenticated")];
  await page.check();
  await page.check();
  expect([signedOut, page.state()]).toEqual([1, { kind: "none", checking: false }]);
  await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
  expect(sent).toHaveLength(2);
});
