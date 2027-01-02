// The mark on a reference to a target that is gone (04-contract §7 `dangling_ref`), over histories
// that write to the target, revoke it, take operations back, and delete and give back what was said
// of it in any order. Fictional values.

import { history, pending, query, resolve } from "@fluxvita/saveslot-kernel";
import fc from "fast-check";
import { expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  end,
  type Op,
  ra,
  rows,
  s,
  same,
  startOver,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

type Step =
  | { readonly do: "write" | "revoke"; readonly from: number; readonly days: number | null }
  | { readonly do: "undo" | "delete" | "cancel" | "execute"; readonly of: number };
// From the first day on, open, more often than not: a revoke that leaves the entity no value.
const stretch = {
  from: fc.constantFrom(1, 1, 1, 2, 4),
  days: fc.constantFrom(null, null, null, 2),
};
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 2, arbitrary: fc.record({ do: fc.constant("write" as const), ...stretch }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constant("revoke" as const), ...stretch }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("undo" as const), of: fc.nat(9) }) },
  { weight: 5, arbitrary: fc.record({ do: fc.constant("delete" as const), of: fc.nat(9) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant("cancel" as const), of: fc.nat(9) }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("execute" as const), of: fc.nat(9) }) },
);

const R: Step = { do: "revoke", from: 1, days: null };
const of = (what: "undo" | "delete" | "cancel" | "execute", n: number): Step => ({
  do: what,
  of: n,
});
/** Histories always run: the first write is 0 and the revoke 1, as what to delete. */
const ALWAYS: readonly (readonly Step[])[] = [
  // Both deleted, and given back in either order.
  [R, of("delete", 1), of("delete", 0), of("cancel", 1), of("cancel", 0)],
  [R, of("delete", 1), of("delete", 0), of("cancel", 0), of("cancel", 0)],
  // The write deleted alone; given back; then deleted with the revoke, and the revoke given back.
  [R, of("delete", 0), of("cancel", 0), of("delete", 1), of("delete", 0), of("cancel", 0)],
  // Deleted and given back before the revoke.
  [of("delete", 0), of("cancel", 0), R],
  // The revoke deleted after the write: the moment between keeps its mark.
  [R, of("delete", 0), of("delete", 0), of("execute", 0), of("cancel", 0)],
  // A revoke with no end given, which takes it from one beside it: that one deleted, it stays, its
  // end cleared and given again; then it is deleted too, or the other given back.
  ...[of("delete", 0), of("cancel", 1), of("cancel", 0)].map((last): Step[] => [
    { do: "revoke", from: 4, days: 4 },
    R,
    of("delete", 0),
    of("delete", 0),
    last,
    of("execute", 0),
  ]),
  // A revoke taken back counts no more.
  [R, of("undo", 0), of("delete", 0), of("cancel", 0)],
];
const REFUSED = new Set([
  "not_found",
  "invalid_argument",
  "validation_failed",
  "conflict",
  "revoked",
]);
const seen = { revoked: 0, deleted: 0, there: 0, several: 0, undone: 0 };

it.each(["state", "event", "none"] as const)(
  "%s table: the mark goes by what is in effect, and an earlier moment keeps its own",
  async (kind) => {
    const state = kind === "state";
    let first = true;
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 10 }), async (steps) => {
        if (!first) await startOver();
        first = false;
        await draft([
          budget([AMOUNT, text("note")], kind),
          {
            name: "buys",
            kind: "base",
            description: "what was bought",
            time: { type: "none" },
            fields: [
              text("what", { required: true }),
              {
                name: "of",
                type: "ref",
                description: "of",
                ref: { table: "budget", target: state ? "entity" : "row" },
              },
            ],
          },
        ]);
        const day = (n: number) => `2026-10-${String(n).padStart(2, "0")}`;
        const on = (x: { from: number; days: number | null }): Op =>
          state
            ? {
                valid_from: day(x.from),
                ...(x.days === null ? {} : { valid_to: day(x.from + x.days) }),
              }
            : {};
        const a = (
          await w("said 0", [
            {
              table: "budget",
              intent: "insert",
              ...on({ from: 1, days: null }),
              set: { amount: "0", ...(kind === "event" ? { on: day(1) } : {}) },
            },
          ])
        ).ops[0].target;
        const target = { table: "budget", ...(state ? { entity: a.entity } : { row: a.row }) };
        const buy = (
          await w("bought", [
            { table: "buys", intent: "insert", set: { what: "tea", of: a.entity ?? a.row } },
          ])
        ).ops[0].target.row;

        const latest = async () =>
          Number((await rows("SELECT max(op) AS op FROM log_events"))[0]?.op);
        const now = async (store: Any = s.store): Promise<string> => {
          const r: Any = await query(store, ctx(), { table: "buys" } as never);
          return r.rows[0].marks?.dangling_ref?.[0]?.state ?? "there";
        };
        const at = async (op: number): Promise<string | undefined> => {
          const r: Any = await history(s.store, ctx(), {
            table: "buys",
            row: buy,
            mode: "as_of",
            as_of: op,
          } as never);
          const { dangling_ref, partially_deleted } = r.rows[0].marks ?? {};
          if (partially_deleted === true) return undefined;
          return dangling_ref?.[0]?.state ?? "there";
        };
        const current = async (): Promise<Any> =>
          ((await query(s.store, ctx(), target as never)) as Any).rows[0];

        const said = ["said 0"];
        const ops: number[] = [];
        const open = new Map<string, string>();
        const gone = new Set<string>();
        let executed = false;
        let revokes = 0;
        const marks: { readonly op: number; readonly is: string }[] = [];
        /** By the writes made and the deletions in effect: the mark. */
        const by = new Map<string, string>();
        const note = async () => {
          const [op, is] = [await latest(), await now()];
          marks.push({ op, is });
          expect(await at(op)).toBe(is);
          const key = JSON.stringify([said.length, [...gone].sort()]);
          expect(by.get(key) ?? is, key).toBe(is);
          by.set(key, is);
          if (is === "deleted") expect(gone.size).toBeGreaterThan(0);
          if (is === "revoked") expect(revokes).toBeGreaterThan(0);
          if (gone.size === 0 && is !== "there") expect(is).toBe("revoked");
          seen[is as "there"] += 1;
          if (gone.size > 1) seen.several += 1;
        };
        await note();
        for (const x of steps) {
          const before = await now();
          const words = `said ${said.length}`;
          try {
            if ("from" in x) {
              const row = await current();
              if (row === undefined) continue;
              const r = await w(words, [
                {
                  ...target,
                  ver: row.ver,
                  intent: x.do === "write" ? "update" : "revoke",
                  ...on(x),
                  ...(x.do === "write" ? { set: { amount: words, note: words } } : {}),
                },
              ]);
              for (const item of r.pending ?? []) {
                const { item_ver }: Any = await pending(s.store, ctx(), { id: item.id } as never);
                await resolve(s.store, ctx(), {
                  id: item.id,
                  decision: "confirm",
                  item_ver,
                } as never);
              }
              said.push(words);
              ops.push(await latest());
              if (x.do === "revoke") revokes += 1;
            } else if (x.do === "undo") {
              const undo = ops[x.of % Math.max(1, ops.length)];
              if (undo === undefined) continue;
              await w(words, [{ ...target, revert: { undo } }]);
              said.push(words);
              ops.push(await latest());
              revokes += 1;
              seen.undone += 1;
            } else if (x.do === "delete") {
              const free = said.filter((y) => !gone.has(y));
              const which = free[x.of % Math.max(1, free.length)];
              if (which === undefined) continue;
              open.set((await drop(which)).id, which);
              gone.add(which);
            } else {
              const id = [...open.keys()][x.of % Math.max(1, open.size)];
              if (id === undefined) continue;
              await end(x.do === "cancel" ? "cancelled" : "executed", id);
              if (x.do === "cancel") gone.delete(open.get(id) as string);
              else {
                executed = true;
                expect(await now()).toBe(before);
              }
              open.delete(id);
            }
          } catch (e) {
            const { code, detail } = e as Any;
            if (REFUSED.has(code) || detail?.reason === "not_implemented") continue;
            throw e;
          }
          await note();
        }
        for (const m of marks) {
          const is = await at(m.op);
          if (is === undefined) expect(executed).toBe(true);
          else expect({ op: m.op, is }).toEqual(m);
        }
        await same();
        expect(await now(ra.store)).toBe(await now());
      }),
      { numRuns: 40, examples: ALWAYS.map((x) => [[...x]] as [Step[]]) },
    );
    for (const k of ["revoked", "deleted", "there", "several"] as const)
      expect(seen[k], k).toBeGreaterThan(0);
  },
  600_000,
);
