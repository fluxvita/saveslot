// Whatever is done to a store only this version writes, `log.verify` finds no hash of a cancelled
// deletion in it, neither to clear nor as one that could not be checked (03-deletion «Clearing what
// earlier versions left»). Recorded before the newer way came to be, where a wrong one is cleared.

import { WriteError } from "@fluxvita/saveslot-kernel";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { expect, it, vi } from "vitest";
import {
  BUDGET,
  cancel,
  correct,
  current,
  draft,
  execute,
  found,
  insert,
  PLANS,
  putOther,
  RowGone,
  remove,
  reset,
  rows,
  send,
  slotDeletedAndBack,
  TALLY,
  useStore,
  type Written,
} from "./testing/left-summaries.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 550_000, markInterruptAsFailure: true });

const RUNS = propRuns(12);
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);
useStore("2026-12-01T08:00:00.000Z");

const STEPS = [
  "insert",
  "correct",
  "correct",
  "stale",
  "plan",
  "plan",
  "replan",
  "stale plan",
  "revoke",
  "delete",
  "delete",
  "delete",
  "cancel",
  "cancel",
  "execute",
  "slot",
] as const;
const step = fc.record({
  do: fc.constantFrom(...STEPS),
  pick: fc.nat(1000),
  word: fc.constantFrom("clove", "plum", "fig", "nutmeg"),
});

/** What a step may be refused for, which is not what is looked at. */
const refused = (e: unknown): boolean =>
  (e instanceof WriteError && (e.code !== "internal" || e.detail.reason === "not_implemented")) ||
  e instanceof RowGone ||
  ["invalid_argument", "not_found", "conflict", "validation_failed", "version_mismatch"].includes(
    (e as { code?: string }).code ?? "",
  );

it("a store only this version wrote has none", async () => {
  const count = { histories: 0, cancelled: 0, premise: 0, executed: 0, slot: 0, looked: 0 };
  const refusals: Record<string, number> = {};
  await fc.assert(
    fc
      .asyncProperty(fc.array(step, { minLength: 10, maxLength: 24 }), async (steps) => {
        const unrelated = await insert("budget", { amount: "1", note: "nutmeg" });
        const first = await insert("budget", { amount: "2", note: "clove" });
        const budget: Written[] = [first];
        const said: Written[] = [first];
        const plans: Written[] = [];
        let pending: string[] = [];
        const at = <X>(xs: readonly X[], k: number): X | undefined =>
          xs[k % Math.max(1, xs.length)];
        const end = async (id: string, how: "cancel" | "execute"): Promise<void> => {
          await (how === "cancel" ? cancel(id) : execute(id));
          pending = pending.filter((x) => x !== id);
          count[how === "cancel" ? "cancelled" : "executed"]++;
        };
        const plan = async (on: Written, word: string): Promise<void> => {
          const ver = await current("budget", on.row);
          const premises = [{ table: "budget", row: on.row, ver, fields: ["note"] }];
          const w = await insert("plans", { title: "q", word }, { premises });
          plans.push(w);
          said.push(w);
        };
        const run = async (x: (typeof steps)[number]): Promise<void> => {
          const b = at(budget, x.pick) as Written;
          const p = at(plans, x.pick);
          const d = at(pending, x.pick);
          const set = { note: x.word };
          if (x.do === "insert") {
            const w = await insert("budget", { amount: "2", ...set });
            budget.push(w);
            said.push(w);
          } else if (x.do === "correct") said.push(await correct("budget", b, set));
          else if (x.do === "stale") said.push(await correct("budget", b, set, b.ver));
          else if (x.do === "plan") await plan(b, x.word);
          else if (x.do === "replan" && p !== undefined)
            said.push(
              await correct("plans", p, x.pick % 2 === 0 ? { word: x.word } : { memo: x.word }),
            );
          else if (x.do === "stale plan" && p !== undefined)
            said.push(await correct("plans", p, { word: x.word }, p.ver));
          else if (x.do === "revoke" && p !== undefined) {
            const ver = await current("plans", p.row);
            await send({ table: "plans", row: p.row, ver, intent: "revoke" });
          } else if (x.do === "delete") pending.push(await remove(at(said, x.pick) as Written));
          else if ((x.do === "cancel" || x.do === "execute") && d !== undefined) await end(d, x.do);
          else if (x.do === "slot") {
            await slotDeletedAndBack();
            count.slot++;
          }
        };
        const tried = async (go: () => Promise<void>): Promise<void> => {
          try {
            await go();
          } catch (e) {
            if (!refused(e)) throw e;
            const { code, detail } = e as { code?: string; detail?: { reason?: string } };
            const why = `${code ?? (e as Error).name} ${detail?.reason ?? ""}`;
            refusals[why] = (refusals[why] ?? 0) + 1;
          }
        };
        for (const x of steps) await tried(() => run(x));
        // In every history, whatever its steps came to: the whole slot's deletion cancelled, then a
        // deletion cancelled of what a premise rests on, whose row is written again and has a field
        // dropped after.
        // What still waits is cancelled first, or carried out: all of it in every other history, and
        // what this version does not cancel (a row written or deleted from since).
        for (const d of pending) {
          if (steps.length % 2 === 0) await tried(() => end(d, "cancel"));
          if (pending.includes(d)) await end(d, "execute");
        }
        await slotDeletedAndBack();
        const row = await insert("budget", { amount: "3", note: "clove" });
        const over = await correct("budget", row, { note: "plum" });
        await plan(over, "w");
        await correct("plans", plans.at(-1) as Written, { memo: "m" });
        await end(await remove(over), "cancel");
        const fields = PLANS.fields.filter((f) => f.name !== "memo");
        await draft([BUDGET, { ...PLANS, fields, drop_fields: ["memo"] }, TALLY]);
        await execute(await remove(unrelated));
        expect(await found()).toEqual({ left: [] });

        // And they were looked at: with other hashes each is found.
        const cancelled = await rows(
          `SELECT d.confirmed_seq::int AS seq, EXISTS (SELECT 1 FROM log_events e
             WHERE e.op = d.confirmed_seq AND e.type = 'premise.changed') AS premise
           FROM deletions d WHERE d.state = 'cancelled' AND d.kind <> 'slot'`,
        );
        for (const { seq } of cancelled) await putOther(seq);
        const other = (await found()) as { left: unknown[]; kept?: unknown[] };
        const looked = other.left.length + (other.kept?.length ?? 0);
        expect(looked).toBeGreaterThan(0);
        count.histories++;
        count.looked += looked;
        count.premise += cancelled.filter((x) => x.premise).length;
      })
      .beforeEach(reset),
    { numRuns: RUNS, ...(SEED !== undefined ? { seed: SEED } : {}) },
  );
  process.stderr.write(`left-summaries: ${JSON.stringify({ ...count, refusals })}\n`);
  expect(count.premise).toBeGreaterThanOrEqual(count.histories);
});
