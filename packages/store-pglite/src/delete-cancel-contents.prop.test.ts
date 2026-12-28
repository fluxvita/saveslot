// A cancellation leaves the row's pending items with the contents they would have had if the deletion
// had never been confirmed, whatever other deletions of the row are still pending (03-deletion
// «Cancelling a deletion and the grace period»; 09-event-format «item.refreshed»
// `entries_restored`). The history is that of delete-cancel-successor.test.ts, with one or two
// candidates; two or three deletions of the entity's sources are confirmed in a random order, then
// some are cancelled in a random order. After it:
//
// - the open items, their candidates by index and every other entry are those of the same history
//   where only the deletions left were confirmed, in the same order;
// - no deletion still pending lists an entry an open item uses, so that carrying it out takes none
//   away: those left are then carried out, and every entry is still there;
// - the log replays the same from empty, before and after they are carried out.
//
// A cancellation that would open an item is still refused (07-scope-v1 «Cancellations in this
// version», `cancellation_opens_item`); the order then stops there.

import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CancelSuccessor, type Said } from "./testing/cancel-successor.fixture.ts";
import { openReusable } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 1_200_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 1_100_000, markInterruptAsFailure: true });

const RUNS = propRuns(40);
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261229
      : undefined;

let h: CancelSuccessor;
beforeAll(async () => {
  h = new CancelSuccessor(
    await openReusable("saveslot-cancel-contents-"),
    await openReusable("saveslot-cancel-contents-scratch-"),
  );
}, 120_000);
afterAll(async () => {
  await h?.s.close();
  await h?.scratch.close();
  h?.close();
}, 120_000);

type Contents = Awaited<ReturnType<CancelSuccessor["contents"]>>;
const plain = (c: Contents) =>
  Object.fromEntries(
    [...c].map(([item, entries]) => [
      item,
      Object.fromEntries([...entries].map(([path, x]) => [path, x.body])),
    ]),
  );
const listed = (c: Contents) =>
  [...c].flatMap(([item, entries]) =>
    [...entries].filter(([, x]) => x.listed).map(([path]) => `${item}: ${path}`),
  );

interface Sample {
  readonly two: boolean;
  /** What each deletion deletes, in the order of confirmation. */
  readonly texts: readonly Said[];
  /** The deletions cancelled, by index, in the order of cancelling. */
  readonly order: readonly number[];
}

/** Runs a sample: which kind the last cancellation was refused with, and how many items came back. */
async function check({ two, texts, order }: Sample): Promise<{ refused?: string; back: number }> {
  const start = async (deleted: readonly Said[]) => {
    await h.reset();
    await h.history(two);
    const ids: string[] = [];
    for (const [i, t] of deleted.entries()) ids.push((await h.deleteSaid(t, `D${i + 1}`)).id);
    return ids;
  };
  await start(texts.filter((_, i) => !order.includes(i)));
  const want = plain(await h.contents());

  const where = { two, texts, order };
  const ids = await start(texts);
  let back = 0;
  for (const k of order) {
    let cancelled: { restored: readonly string[] } | undefined;
    try {
      cancelled = await h.cancel(ids[k] as string);
    } catch (e) {
      const kind = (e as { detail?: { kind?: string } }).detail?.kind;
      expect({ where, kind }).toEqual({ where, kind: "cancellation_opens_item" });
      expect(await h.replaysTheSame()).toEqual([]);
      return { refused: kind as string, back };
    }
    // Put back with a deletion confirmed after this one still pending.
    if (ids.some((_, i) => i > k && !order.slice(0, order.indexOf(k)).includes(i)))
      back += cancelled?.restored.length ?? 0;
  }
  const now = await h.contents();
  expect({ where, contents: plain(now) }).toEqual({ where, contents: want });
  expect({ where, listed: listed(now) }).toEqual({ where, listed: [] });
  expect({ where, replay: await h.replaysTheSame() }).toEqual({ where, replay: [] });
  for (const [i, id] of ids.entries()) if (!order.includes(i)) await h.carryOut(id);
  expect({ where, contents: plain(await h.contents()) }).toEqual({ where, contents: want });
  expect({ where, replay: await h.replaysTheSame() }).toEqual({ where, replay: [] });
  return { back };
}

describe("an item a cancellation puts back while a later deletion is pending", () => {
  it.each<Sample>([
    { two: true, texts: ["five", "three"], order: [0] },
    { two: true, texts: ["five", "nine early"], order: [0] },
    { two: true, texts: ["five", "nine wide"], order: [0] },
    { two: true, texts: ["five", "nine narrow"], order: [0] },
    { two: true, texts: ["five", "nine early", "nine wide"], order: [0] },
    { two: true, texts: ["five", "nine early", "nine wide"], order: [1, 0] },
    { two: false, texts: ["five", "three"], order: [0] },
    { two: false, texts: ["five", "nine early"], order: [0] },
  ])("$texts, two candidates: $two, cancelled: $order", async (x) => {
    expect((await check(x)).back).toBeGreaterThan(0);
  });
});

// The refresh of a deletion that takes a candidate away works the contents out without it: what
// returning to the previous value would withdraw (`reverted_write`) is said of those left.
it("a candidate's words deleted: the item shows what it showed before that candidate joined it", async () => {
  await h.reset();
  await h.history(false);
  const before = plain(await h.contents());
  expect(JSON.stringify(before)).toContain("reverted_write");
  await h.reset();
  await h.history(true);
  await h.deleteSaid("nine narrow", "D1");
  expect(plain(await h.contents())).toEqual(before);
  expect(await h.replaysTheSame()).toEqual([]);
});

const sample = fc
  .record({
    two: fc.constantFrom(true, true, false),
    // "five", what the candidates compete with, always among them: without it no item closes.
    others: fc.shuffledSubarray<Said>(["three", "nine early", "nine wide", "nine narrow"], {
      minLength: 1,
      maxLength: 2,
    }),
    place: fc.nat(),
    cancel: fc.array(fc.nat(), { minLength: 1, maxLength: 2 }),
  })
  .map(({ two, others, place, cancel }): Sample => {
    const texts = others.filter((t) => two || t !== "nine narrow");
    if (texts.length === 0) texts.push("three");
    texts.splice(place % (texts.length + 1), 0, "five");
    const pool = texts.map((_, i) => i);
    const order = cancel.map((c) => pool.splice(c % pool.length, 1)[0] as number);
    return { two, texts, order };
  });

it("the items have the contents they would have had without the deletions cancelled", async () => {
  const seen = { samples: 0, refused: 0, back: 0 };
  await fc.assert(
    fc.asyncProperty(sample, async (x) => {
      const r = await check(x);
      seen.samples++;
      if (r.refused !== undefined) seen.refused++;
      if (r.back > 0) seen.back++;
    }),
    { numRuns: RUNS, ...(SEED !== undefined ? { seed: SEED } : {}) },
  );
  expect(seen.back).toBeGreaterThan(seen.samples / 20);
  expect(seen.refused).toBeLessThan(seen.samples / 2);
});
