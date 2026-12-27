// `takingTurns` on a clock of its own: when others have their turn and when not, and that an
// error comes through.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { countOthersAtWork, TURN_MS, takingTurns } from "./turns.ts";

let clock = 0;
beforeEach(() => {
  clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
});
afterEach(() => vi.restoreAllMocks());

/** `n` steps of `ms` each, the clock moved on by them. */
function* steps(
  n: number,
  ms: number,
  end: () => string = () => "done",
): Generator<undefined, string, undefined> {
  for (let i = 0; i < n; i++) {
    clock += ms;
    yield;
  }
  return end();
}

/** Runs it with somebody else waiting for each turn: what came, and the clock at each turn. */
async function run(
  s: Iterator<undefined, string, undefined>,
): Promise<{ out: string; turns: number[] }> {
  const turns: number[] = [];
  let over = false;
  const wait = () =>
    setImmediate(() => {
      if (over) return;
      turns.push(clock);
      wait();
    });
  wait();
  const out = await takingTurns(s).finally(() => {
    over = true;
  });
  return { out, turns };
}

it("gives others a turn each time it has gone on for the limit", async () => {
  const { out, turns } = await run(steps(10, TURN_MS / 2));
  expect(out).toBe("done");
  expect(turns).toEqual([1, 2, 3, 4, 5].map((i) => i * TURN_MS));
});

it("gives none where it ends sooner", async () => {
  expect(await run(steps(10, TURN_MS / 11))).toEqual({ out: "done", turns: [] });
});

it("tells the computation nothing of the time or the turns", async () => {
  const told: unknown[][] = [];
  const watched = (ms: number): Iterator<undefined, string, undefined> => {
    const s = steps(4, ms);
    return {
      next: (...args: unknown[]) => {
        told.push(args);
        return s.next();
      },
    };
  };
  const quick = await run(watched(0));
  const slow = await run(watched(TURN_MS));
  expect([quick.turns.length, slow.turns.length]).toEqual([0, 4]);
  expect(slow.out).toBe(quick.out);
  expect(told).toEqual(Array.from({ length: 10 }, () => []));
});

it("lets an error through", async () => {
  const broken = steps(3, TURN_MS, () => {
    throw new Error("refused");
  });
  await expect(run(broken)).rejects.toThrow("refused");
});

it("goes on giving a turn while the host says others are at work, as long as was computed", async () => {
  // Each look at the count takes others 5 ms of work.
  let left = 2;
  const forget = countOthersAtWork(() => {
    clock += 5;
    return left-- > 0 ? 1 : 0;
  });
  const { turns } = await run(steps(2, TURN_MS));
  // The first turn ends when they are done, the second at once.
  expect(clock).toBe(2 * TURN_MS + 3 * 5 + 5);
  expect(turns.length).toBeGreaterThan(0);
  // Always at work: as long as was computed, and no longer.
  clock = 0;
  left = Number.POSITIVE_INFINITY;
  await run(steps(3, TURN_MS));
  expect(clock).toBe(3 * 2 * TURN_MS);
  // The host's word taken back: one round, whoever is at work.
  forget();
  clock = 0;
  await run(steps(3, TURN_MS));
  expect(clock).toBe(3 * TURN_MS);
});
