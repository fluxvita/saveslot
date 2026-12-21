// Cancellations in a random order on the history of delete-cancel-successor.test.ts, a backup taken
// at a random point, and the backup restored with the live anchor (03-deletion «Cancelling a
// deletion and the grace period», «In the restore procedure the register is authoritative and
// fills in the log»). Each sample: one or two candidates; D1 deletes "five", as this version writes
// it or, with two candidates, as 0.5.x wrote it (one successor for the earliest write, the other
// awaiting in no item); one or two more deletions of the entity's other sources; then a random
// subset of the deletions cancelled in a random order, each going through or refused. The backup is
// taken after D1, before one of the later confirmations or cancellations, or after the last.
//
// - What live refused never reaches the registry; what it cancelled is cancelled there.
// - A restore that goes through gives the live tenant's state (each deletion's state, the items
//   and their impact, each write's status and item, the version table's open cells), and replays
//   from empty the same.
// - It goes through where it puts back what happened after the backup in the order it happened:
//   every confirmation before the backup, and the cancellations after it that went through, in
//   the order of confirmation.
// - It is never refused where a cancellation after the backup left a write awaiting in no item
//   (the allowance for the shape 0.5.x writes, 03-deletion): that verdict does not depend on the
//   order of cancellations, which the restore does not know.
//
// Other refusals of the restore (it puts withdrawals back in the order of confirmation, and live
// cancelled a later deletion of the row before an earlier one, whose cancellation is refused while
// the later one is pending) are counted by kind, and written to `PROP_OUTCOMES` when set.

import { appendFileSync } from "node:fs";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CancelSuccessor, type Said, TENANT } from "./testing/cancel-successor.fixture.ts";
import { openReusable } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 1_200_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 1_100_000, markInterruptAsFailure: true });

const RUNS = propRuns(60);
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261221
      : undefined;

let h: CancelSuccessor;
beforeAll(async () => {
  h = new CancelSuccessor(
    await openReusable("saveslot-cancel-successor-prop-"),
    await openReusable("saveslot-cancel-successor-prop-scratch-"),
    await openReusable("saveslot-cancel-successor-prop-put-"),
  );
}, 120_000);
afterAll(async () => {
  await h?.s.close();
  await h?.scratch.close();
  await h?.put?.close();
  h?.close();
}, 120_000);

const OTHERS: readonly Said[] = ["three", "nine early", "nine wide", "nine narrow"];

const sample = fc
  .record({
    // The shape 0.5.x writes, where a cancellation may leave a write in no item, in most
    // samples; three deletions and two or three cancellations in most.
    two: fc.constantFrom(true, true, true, false),
    old: fc.constantFrom(true, true, false),
    others: fc.oneof(
      { weight: 1, arbitrary: fc.shuffledSubarray([0, 1, 2, 3], { minLength: 1, maxLength: 1 }) },
      { weight: 3, arbitrary: fc.shuffledSubarray([0, 1, 2, 3], { minLength: 2, maxLength: 2 }) },
    ),
    cancel: fc.array(fc.nat(), { minLength: 2, maxLength: 3 }),
    backup: fc.nat(),
  })
  .map((x) => {
    const old = x.two && x.old;
    const others = x.others
      .map((i) => OTHERS[i] as Said)
      .filter((t) => x.two || t !== "nine narrow");
    return { ...x, two: x.two, old, others: others.length > 0 ? others : (["three"] as Said[]) };
  })
  .map(({ two, old, others, cancel, backup }) => {
    // The deletions, by index: D1, then the others in turn. The order of the cancellations tried:
    // distinct indexes, picked by `cancel`.
    const n = 1 + others.length;
    const pool = Array.from({ length: n }, (_, i) => i);
    const order: number[] = [];
    for (const c of cancel) {
      if (pool.length === 0) break;
      order.push(pool.splice(c % pool.length, 1)[0] as number);
    }
    // The actions after D1: the other confirmations, then the cancellations; the backup is taken
    // before action `backup` (after the last at the end).
    const actions = others.length + order.length;
    return { two, old, others, order, backup: backup % (actions + 1) };
  });

const counts: Record<string, number> = {};
const count = (k: string) => {
  counts[k] = (counts[k] ?? 0) + 1;
};

describe("cancellations in a random order and a restore from a random backup", () => {
  it("restores what live did, and its refusals never come from the allowance for a write awaiting in no item", async () => {
    await fc.assert(
      fc.asyncProperty(sample, async ({ two, old, others, order, backup }) => {
        await h.reset();
        await h.history(two);
        const names = ["D1", ...others.map((_, i) => `D${i + 2}`)];
        const ids: string[] = [];
        let taken: number | undefined;
        let step = 0;
        const maybeBackup = async () => {
          if (step++ === backup) taken = await h.backup();
        };
        ids.push(old ? (await h.oldDeleteFive()).id : (await h.deleteSaid("five", "D1")).id);
        for (const [i, t] of others.entries()) {
          await maybeBackup();
          ids.push((await h.deleteSaid(t, names[i + 1] as string)).id);
        }
        /** The cancellations after the backup that went through, and which left a write in no item. */
        const after: { k: number; inNoItem: boolean }[] = [];
        const live: string[] = [];
        for (const k of order) {
          await maybeBackup();
          const r = await h.refusal(ids[k] as string);
          live.push(`${names[k]}: ${r === undefined ? "cancelled" : String(r[2])}`);
          if (r !== undefined) {
            expect(r.slice(0, 2)).toEqual(["internal", "not_implemented"]);
            continue;
          }
          const inNoItem = (await h.awaitingInNoItem()).length > 0;
          if (taken !== undefined) after.push({ k, inNoItem });
        }
        await maybeBackup();
        if (taken === undefined) throw new Error("no backup taken");
        const registry = (await h.anchor.read(TENANT as never)).deletions;
        for (const [k, id] of ids.entries()) {
          const cancelled = live.includes(`${names[k]}: cancelled`);
          expect(registry.find((e) => e.deletion === id)?.state).toBe(
            cancelled ? "cancelled" : "pending",
          );
        }
        expect(await h.replaysTheSame()).toEqual([]);
        const now = await h.state(h.s.store);
        const e = (await h.restoreFrom(taken)) as { code?: string; kind?: string } | undefined;
        // In order: every confirmation in the backup, the cancellations after it in the order
        // of confirmation.
        const inOrder =
          backup >= others.length && after.every((x, i) => i === 0 || (after[i - 1]?.k ?? 0) < x.k);
        const where = { two, old, others, order: order.map((k) => names[k]), backup, live, after };
        // A deletion confirmed after the backup and cancelled: the restore leaves it out of the
        // log (03-deletion «Absent at restore»), and what its confirmation opened with it: not
        // compared.
        const absent = others.some(
          (_, i) => i >= backup && live.includes(`${names[i + 1]}: cancelled`),
        );
        if (e === undefined && absent) {
          count("restored, a deletion confirmed and cancelled after the backup (not compared)");
          return;
        }
        if (e === undefined) {
          count("restored");
          expect({ where, state: await h.state(h.put?.store as never) }).toEqual({
            where,
            state: now,
          });
          expect(await h.replaysTheSame(h.put?.store)).toEqual([]);
          return;
        }
        expect({ where, code: e.code }).toEqual({ where, code: "deletion_again_not_implemented" });
        expect({ where, inOrder }).toEqual({ where, inOrder: false });
        expect({ where, inNoItem: after.some((x) => x.inNoItem) }).toEqual({
          where,
          inNoItem: false,
        });
        count(
          `refused ${e.kind} (${backup >= others.length ? "" : "backup before a confirmation, "}withdrawals out of order)`,
        );
        if (process.env["PROP_OUTCOMES"] !== undefined)
          appendFileSync(
            process.env["PROP_OUTCOMES"],
            `${JSON.stringify({ seed: SEED, ...where, refused: e.kind })}\n`,
          );
      }),
      { numRuns: RUNS, ...(SEED !== undefined ? { seed: SEED } : {}) },
    );
    if (process.env["PROP_OUTCOMES"] !== undefined)
      appendFileSync(process.env["PROP_OUTCOMES"], `${JSON.stringify({ seed: SEED, counts })}\n`);
    // The restores carried through have a floor.
    expect(counts["restored"] ?? 0).toBeGreaterThanOrEqual(Math.floor(RUNS / 4));
  });
});
