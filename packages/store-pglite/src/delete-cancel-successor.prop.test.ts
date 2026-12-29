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
//   from empty the same. Where the backup lacks a later confirmation and a deletion confirmed
//   before it was cancelled after it, only the deletions' states, the version table's open cells
//   and the items open are compared (see `withdrawnFirst` below).
// - Where the registry's order is accepted, the restore appends the same events, one by one, as
//   with that order alone (before the restore searched for an order).
// - The registry's order is accepted where it puts back what happened after the backup in the
//   order it happened: every confirmation before the backup, and the cancellations after it that
//   went through, in the order of confirmation; and it is never refused where a cancellation after
//   the backup left a write awaiting in no item (the allowance for the shape 0.5.x writes,
//   03-deletion): that verdict does not depend on the order of cancellations.
// - The restore is never refused: live accepted every step it makes again, in an order it finds
//   (07-scope-v1 «Execution and restore in this version»). These histories carry out no deletion;
//   the one refusal allowed is the search stopping at its bound, counted by the registry's order's
//   refusal.
//
// The outcomes are counted by kind, and written to `PROP_OUTCOMES` when set.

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

describe("a refused cancellation naming the row's later pending deletions (07-scope-v1 «Cancellations in this version»)", () => {
  it("cancelling these first, in the order given, the refused one goes through; none named once an earlier one was cancelled before a later one, or where a deletion of an earlier version left a write in no item", async () => {
    const seen: Record<string, number> = {};
    await fc.assert(
      // "five" at any place among the deletions: a deletion before it is the one refused.
      fc.asyncProperty(sample, fc.nat(), async ({ two, old, others, order }, place) => {
        await h.reset();
        await h.history(two);
        const texts = [...others];
        texts.splice(old ? 0 : place % (others.length + 1), 0, "five");
        const ids: string[] = [];
        for (const [i, t] of texts.entries())
          ids.push(
            (old && i === 0 ? await h.oldDeleteFive() : await h.deleteSaid(t, `D${i + 1}`)).id,
          );
        const pendingNow = new Set(ids);
        let outOfOrder = false;
        const cancelled = (x: string) => {
          pendingNow.delete(x);
          outOfOrder ||= [...pendingNow].some((y) => ids.indexOf(y) > ids.indexOf(x));
        };
        const where = { two, old, texts, order };
        for (const k of order) {
          const id = ids[k] as string;
          if (!pendingNow.has(id)) continue;
          const e = await h.refused(id);
          if (e === undefined) {
            cancelled(id);
            continue;
          }
          const later = ids.filter((x, i) => i > k && pendingNow.has(x)).reverse();
          const rest = outOfOrder ? [] : later;
          const named = e.detail?.deletions;
          const key = `${old ? "an earlier version's, " : ""}${e.detail?.kind}: ${named === undefined ? "none named" : "named"}`;
          seen[key] = (seen[key] ?? 0) + 1;
          expect({ where, k, named }).toEqual({
            where,
            k,
            named: old || rest.length === 0 ? undefined : rest,
          });
          if (named === undefined) continue;
          for (const x of [...rest, id]) {
            const r = await h.refused(x);
            expect({ where, k, x, refused: r?.detail?.kind }).toEqual({
              where,
              k,
              x,
              refused: undefined,
            });
            cancelled(x);
          }
        }
        expect(await h.replaysTheSame()).toEqual([]);
      }),
      { numRuns: RUNS, ...(SEED !== undefined ? { seed: SEED } : {}) },
    );
    if (process.env["PROP_OUTCOMES"] !== undefined)
      appendFileSync(process.env["PROP_OUTCOMES"], `${JSON.stringify({ seed: SEED, seen })}\n`);
    expect(seen["cancellation_opens_item: named"] ?? 0).toBeGreaterThan(0);
  });
});

describe("deletions over two rows, a refused cancellation naming those to cancel first (07-scope-v1 «Cancellations in this version»)", () => {
  const TEXTS = ["three", "five", "nine early", "nine wide"].flatMap((t) => [t, `${t} #2`]);
  const over = fc.record({
    // Three or four deletions, each of one source of each row or of one of the two.
    texts: fc.shuffledSubarray(TEXTS, { minLength: 6, maxLength: 8 }),
    sizes: fc.array(fc.constantFrom(1, 2, 2), { minLength: 3, maxLength: 4 }),
    order: fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
  });
  it("cancelling these in the order given, the last confirmed first, each goes through and then the refused one", async () => {
    let named = 0;
    let past = 0;
    await fc.assert(
      fc.asyncProperty(over, async ({ texts, sizes, order }) => {
        await h.reset();
        await h.history(false);
        await h.history(false, false, " #2");
        const pool = [...texts];
        const ds: { id: string; rows: Set<boolean> }[] = [];
        for (const n of sizes) {
          const of = pool.splice(0, n);
          if (of.length === 0) break;
          const { id } = await h.deleteAll(of, `D${ds.length + 1}`);
          ds.push({ id, rows: new Set(of.map((t) => t.endsWith("#2"))) });
        }
        const at = (id: string) => ds.findIndex((d) => d.id === id);
        const pending = new Set(ds.map((d) => d.id));
        for (const k of order) {
          const d = ds[k % ds.length] as (typeof ds)[number];
          if (!pending.has(d.id)) continue;
          const e = await h.refused(d.id);
          if (e === undefined) {
            pending.delete(d.id);
            continue;
          }
          const first = e.detail?.deletions as string[] | undefined;
          if (first === undefined) continue;
          named++;
          if (first.some((x) => [...(ds[at(x)]?.rows ?? [])].every((r) => !d.rows.has(r)))) past++;
          const where = { texts, sizes, order, k };
          expect({ where, first: first.map(at) }).toEqual({
            where,
            first: [...new Set(first.map(at))].sort((a, b) => b - a),
          });
          for (const x of [...first, d.id]) {
            const r = await h.refused(x);
            expect({ where, x: at(x), refused: r?.detail?.kind ?? r?.message }).toEqual({
              where,
              x: at(x),
              refused: undefined,
            });
            pending.delete(x);
          }
        }
        expect(await h.replaysTheSame()).toEqual([]);
      }),
      { numRuns: RUNS, ...(SEED !== undefined ? { seed: SEED } : {}) },
    );
    if (process.env["PROP_OUTCOMES"] !== undefined)
      appendFileSync(
        process.env["PROP_OUTCOMES"],
        `${JSON.stringify({ seed: SEED, named, past })}\n`,
      );
    expect(named).toBeGreaterThan(0);
  });
});

describe("cancellations in a random order and a restore from a random backup", () => {
  it("restores what live did, in the registry's order where that is accepted, with the same events, and is never refused", async () => {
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
        const both = await h.restoreBoth(taken);
        const before = both.registry.error as { code?: string; kind?: string } | undefined;
        const e = both.now.error as
          | { code?: string; kind?: string; search?: { tried: number; bound: boolean } }
          | undefined;
        // In order: every confirmation in the backup, the cancellations after it in the order
        // of confirmation.
        const inOrder =
          backup >= others.length && after.every((x, i) => i === 0 || (after[i - 1]?.k ?? 0) < x.k);
        const where = { two, old, others, order: order.map((k) => names[k]), backup, live, after };
        if (before === undefined) {
          expect({ where, error: e }).toEqual({ where, error: undefined });
          expect({ where, appended: both.now.appended }).toEqual({
            where,
            appended: both.registry.appended,
          });
        } else {
          expect({ where, code: before.code }).toEqual({
            where,
            code: "deletion_again_not_implemented",
          });
          expect({ where, inOrder }).toEqual({ where, inOrder: false });
          expect({ where, inNoItem: after.some((x) => x.inNoItem) }).toEqual({
            where,
            inNoItem: false,
          });
        }
        if (e !== undefined) {
          count(`refused, the search at its bound (the registry's order: ${before?.kind})`);
          expect({ where, code: e.code, bound: e.search?.bound }).toEqual({
            where,
            code: "deletion_again_not_implemented",
            bound: true,
          });
          return;
        }
        const how =
          before === undefined
            ? "restored in the registry's order"
            : `restored in another order (the registry's: ${before.kind})`;
        if (process.env["PROP_OUTCOMES"] !== undefined && before !== undefined)
          appendFileSync(
            process.env["PROP_OUTCOMES"],
            `${JSON.stringify({ seed: SEED, ...where, registry: before.kind })}\n`,
          );
        // A deletion confirmed after the backup and cancelled: the restore leaves it out of the
        // log (03-deletion «Absent at restore»), and what its confirmation opened with it: not
        // compared.
        const absent = others.some(
          (_, i) => i >= backup && live.includes(`${names[i + 1]}: cancelled`),
        );
        if (absent) {
          count(`${how}, a deletion confirmed and cancelled after the backup (not compared)`);
          return;
        }
        // The backup lacks a later confirmation, and a deletion confirmed before the backup was
        // cancelled after it: the registry's order puts that withdrawal back before the later
        // confirmations, where live made them first, and is accepted (the search is not reached).
        // The rows read the same, and the same items are open; the items closed may differ (the
        // superseded successor a later confirmation opened is not there) and so may a write's status
        // ("candidate" where live has it "applied"), and with it what a later cancellation is
        // allowed. That predates this change and is tracked apart (#1365).
        const withdrawnFirst = backup < others.length && after.some((x) => x.k <= backup);
        if (withdrawnFirst) {
          count(`${how}, a withdrawal put back before a later confirmation (rows and open items)`);
          const narrow = (x: unknown) => {
            const y = x as { deletions: unknown; cells: unknown; items: string[] };
            return {
              deletions: y.deletions,
              cells: y.cells,
              open: y.items.filter((i) => i.endsWith(": open")),
            };
          };
          expect({ where, state: narrow(await h.state(h.put?.store as never)) }).toEqual({
            where,
            state: narrow(now),
          });
          expect(await h.replaysTheSame(h.put?.store)).toEqual([]);
          // One operation after: a deletion still pending cancelled on each. Whether it is allowed
          // may differ (#1365), so it is counted, not compared.
          const pendingNow = ids.filter((_, k) => !live.includes(`${names[k]}: cancelled`));
          const later = pendingNow.at(-1);
          if (later !== undefined) {
            const a = await h.refusal(later);
            const b = await h.refusal(later, h.put?.store as never);
            count(
              `  then a later cancellation: ${JSON.stringify(a) === JSON.stringify(b) ? "the same" : "allowed differently (#1365)"}`,
            );
          }
          return;
        }
        count(how);
        expect({ where, state: await h.state(h.put?.store as never) }).toEqual({
          where,
          state: now,
        });
        expect(await h.replaysTheSame(h.put?.store)).toEqual([]);
      }),
      { numRuns: RUNS, ...(SEED !== undefined ? { seed: SEED } : {}) },
    );
    if (process.env["PROP_OUTCOMES"] !== undefined)
      appendFileSync(process.env["PROP_OUTCOMES"], `${JSON.stringify({ seed: SEED, counts })}\n`);
    // The restores compared have a floor.
    const compared = Object.entries(counts)
      .filter(([k]) => k.startsWith("restored") && !k.endsWith("(not compared)"))
      .reduce((n, [, v]) => n + v, 0);
    expect(compared).toBeGreaterThanOrEqual(Math.floor(RUNS / 4));
  });
});
