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

it("a parameter not taken any more goes alone, and what is left is told", async () => {
  const told: unknown[] = [];
  const asked: unknown[] = [];
  const not = (param: string) =>
    new WebError(400, { error: { code: "invalid_argument", param } }, undefined);
  const refusals = [not("p.who"), not("params/when")];
  const chosen = new SharedRefresh({
    evaluate: async ({ params }) => {
      asked.push(params);
      const e = refusals.shift();
      if (e !== undefined) throw e;
      return made("a");
    },
    hidden: () => false,
    onUnauthorized: () => signedOut++,
    onDropped: (left) => told.push(left),
    params: { who: "b", when: "c", what: "d" },
  });
  await chosen.open();
  expect(asked).toEqual([
    { who: "b", when: "c", what: "d" },
    { when: "c", what: "d" },
    { what: "d" },
  ]);
  expect(told).toEqual(asked.slice(1));
  expect(chosen.state()).toMatchObject({ kind: "shown", params: { what: "d" } });
  chosen.dispose();
});

it("chosen while one is on its way: one at a time, then only the last", async () => {
  let answer: (r: SharedEvaluateResult) => void = () => {};
  const asked: unknown[] = [];
  const slow = new SharedRefresh({
    evaluate: ({ params }) => {
      asked.push(params);
      return new Promise((resolve) => {
        answer = resolve;
      });
    },
    hidden: () => false,
    onUnauthorized: () => signedOut++,
  });
  const [b, c] = [{ who: "b" }, { who: "c" }];
  const done = slow.open();
  slow.choose(b);
  slow.choose(c);
  expect(asked).toEqual([undefined]);
  expect(slow.state()).toMatchObject({ params: c, checking: true });
  answer(made("a"));
  await vi.advanceTimersByTimeAsync(0);
  expect(asked).toEqual([undefined, c]);
  answer(made("c"));
  await done;
  expect(slow.state()).toEqual({
    kind: "shown",
    evaluation: made("c"),
    params: c,
    checking: false,
  });
  // Left while one is on its way: its answer is not used, and it can be opened again.
  slow.choose(b);
  slow.dispose();
  answer(made("b"));
  await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
  expect(slow.state()).toEqual({ kind: "none", checking: false });
  void slow.open();
  expect(asked).toHaveLength(4);
  slow.dispose();
});

it("limited: what was chosen last is kept, and sent once the wait is over", async () => {
  const [b, c] = [{ who: "b" }, { who: "c" }];
  answers = [made("a"), made("b"), refused(429, "rate_limited", 1), made("c")];
  await page.check();
  await page.choose(b);
  await page.choose(c);
  // Still the evaluation of the one before, said not to be updated.
  expect(page.state()).toMatchObject({
    evaluation: { etag: "b" },
    params: c,
    failed: expect.any(WebError),
    earlierChoice: true,
  });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(sent.slice(1)).toEqual([{ params: b }, { params: c }, { params: c }]);
  expect(page.state()).toMatchObject({ evaluation: { etag: "c" }, params: c });
  expect(page.state()).not.toHaveProperty("failed");
  expect(page.state()).not.toHaveProperty("earlierChoice");
});

it("limited, then away and back within the wait: sent when the wait is over, not in five minutes", async () => {
  const c = { who: "c" };
  answers = [made("a"), refused(429, "rate_limited", 10), made("c")];
  await page.check();
  await page.choose(c);
  hidden = true;
  page.seen();
  await vi.advanceTimersByTimeAsync(4_000);
  hidden = false;
  page.seen();
  await vi.advanceTimersByTimeAsync(5_999);
  expect(sent).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(sent[2]).toEqual({ params: c });
  // Answered: from then on as after any other check.
  page.seen();
  await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS - 1);
  expect(sent).toHaveLength(3);
});

it("not updated: said to be for an earlier choice only when it is, by the values chosen", async () => {
  const failed = () => refused(503, "unavailable");
  answers = [made("a"), made("b"), failed(), failed(), failed()];
  await page.check();
  await page.choose({ who: "b" });
  await page.check();
  expect(page.state()).toMatchObject({ failed: expect.any(WebError) });
  expect(page.state()).not.toHaveProperty("earlierChoice");
  await page.choose({ who: "c" });
  expect(page.state()).toMatchObject({ evaluation: { etag: "b" }, earlierChoice: true });
  await page.choose({ who: "b" });
  expect(page.state()).toMatchObject({ failed: expect.any(WebError) });
  expect(page.state()).not.toHaveProperty("earlierChoice");
});

it("signed out: nothing of it is kept, and no more is asked", async () => {
  answers = [made("a"), refused(401, "unauthenticated")];
  await page.check();
  await page.check();
  expect([signedOut, page.state()]).toEqual([1, { kind: "none", checking: false }]);
  await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS);
  expect(sent).toHaveLength(2);
});
