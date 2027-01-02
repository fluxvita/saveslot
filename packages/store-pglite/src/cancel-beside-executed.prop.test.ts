// Random histories of one row with two or three deletions: one cancelled after the others were
// carried out leaves what cancelling it first does, or is refused with nothing written, as it was
// told beforehand (03-deletion «Cancelling a deletion and the grace period»). On each kind of table.
// The kinds of block that refuse, each built: cancel-beside-executed.test.ts. Fictional content.

import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import { besideExecuted, type Case, type Step } from "./testing/beside-executed.fixture.ts";

const T = 600_000;
const RUNS = propRuns(40);
/** Drawn here when none is given, so that a run that passes can say which it was too. */
const SEED = Number(process.env["PROP_SEED"] ?? Math.floor(Math.random() * 2 ** 31));
const DAYS = [
  "2026-10-01",
  "2026-10-10",
  "2026-10-20",
  "2026-11-01",
  "2026-11-10",
  "2026-11-20",
  "2026-12-01",
] as const;

let h: Awaited<ReturnType<typeof besideExecuted>>;
beforeAll(async () => {
  h = await besideExecuted();
}, T);
afterAll(() => h?.close(), T);

const step = fc.record({
  kind: fc.constantFrom("write", "write", "stale", "stale", "correct", "revoke", "undo", "decide"),
  from: fc.nat(DAYS.length - 2),
  len: fc.nat(3),
  open: fc.boolean(),
  field: fc.constantFrom("amount", "amount", "note", "both"),
  /** On two pieces of evidence. */
  two: fc.nat(2).map((x) => x === 0),
  of: fc.nat(9),
  how: fc.constantFrom("keep_effective", "take_candidate", "take_previous"),
});
const history = fc.record({
  table: fc.constantFrom("plan", "plan", "line", "meal"),
  steps: fc.array(step, { minLength: 2, maxLength: 6 }),
  picks: fc.array(fc.nat(99), { minLength: 2, maxLength: 4 }),
  others: fc.constantFrom(1, 1, 2),
  bFirst: fc.boolean(),
  /**
   * Most begin with a value written over and given back, or with a conflict decided on, and A
   * deletes the value written over: what the refusals are about.
   */
  begins: fc.constantFrom("as drawn", "undone", "decided", "decided", "settled"),
  b: fc.nat(2),
});

function caseOf(p: typeof history extends fc.Arbitrary<infer X> ? X : never): Case | undefined {
  const state = p.table === "plan";
  const steps: Step[] = [{ w: "w0", ...(state ? { from: DAYS[0] } : {}) }];
  const words = ["w0"];
  const writes = ["w0"];
  const days = (from: string, to?: string) => (state ? { from, ...(to ? { to } : {}) } : {});
  if (p.begins !== "as drawn") {
    const how = p.steps[0]?.how ?? "keep_effective";
    steps.push({ w: "a", ...days(DAYS[2], p.bFirst ? undefined : DAYS[5]) });
    steps.push({ w: "d", ...days(DAYS[3], DAYS[4]) });
    if (p.begins === "undone") steps.push({ undo: "d", as: "u" });
    else {
      steps.push({ w: "x", seen: "a", ...days(p.others === 1 ? DAYS[2] : DAYS[1]) });
      if (p.begins === "decided") steps.push({ decide: how, as: "k" });
      else steps.push({ w: "k", ...days(DAYS[0]) });
    }
    words.push(...(p.begins === "undone" ? ["a", "d"] : ["a", "d", "x"]));
    writes.push("a", "d");
  }
  for (const [i, x] of p.steps.entries()) {
    const w = `w${i + 1}`;
    const earlier = writes[x.of % writes.length] as string;
    if (x.kind === "undo") steps.push({ undo: earlier, as: w });
    else if (x.kind === "decide") steps.push({ decide: x.how, as: w });
    else {
      const ev = x.two ? [w, `${w}b`] : [w];
      const to = DAYS[x.from + 1 + x.len];
      const on =
        state && x.kind !== "correct"
          ? { from: DAYS[x.from] as string, ...(x.open || to === undefined ? {} : { to }) }
          : {};
      const set = {
        ...(x.field === "note" ? {} : { amount: w }),
        ...(x.field === "amount" ? {} : { note: w }),
      };
      const intent = x.kind === "correct" || x.kind === "revoke" ? { intent: x.kind } : {};
      steps.push({
        w,
        ev,
        set,
        ...intent,
        ...on,
        ...(x.kind === "stale" ? { seen: earlier } : {}),
      });
      writes.push(w);
      words.push(...ev.slice(1));
    }
    words.push(w);
  }
  const names = ["B", "A", "E"].slice(0, 1 + p.others);
  const deletions: Record<string, string[]> = Object.fromEntries(names.map((x) => [x, []]));
  const left = [...words];
  const take = (name: string, word: string) =>
    (deletions[name] as string[]).push(...left.splice(left.indexOf(word), 1));
  if (p.begins !== "as drawn") {
    take("A", "a");
    take("B", p.begins === "undone" || p.b === 0 ? "d" : "x");
  }
  for (const [i, x] of p.picks.entries())
    (deletions[names[i % names.length] as string] as string[]).push(
      ...left.splice(x % left.length, 1),
    );
  if (Object.values(deletions).some((x) => x.length === 0)) return undefined;
  const order = p.bFirst ? names : [...names.slice(1), "B"];
  return {
    table: p.table as never,
    steps,
    deletions: Object.fromEntries(order.map((x) => [x, deletions[x] as string[]])),
    random: true,
  };
}

it(
  "one cancelled after the others were carried out: as if it had been first, or refused as told",
  async () => {
    const seen = { through: 0, refused: 0 };
    await fc.assert(
      fc.asyncProperty(history, async (p) => {
        const c = caseOf(p);
        if (c === undefined) return;
        const others = Object.keys(c.deletions)
          .filter((x) => x !== "B")
          .map((x) => `x ${x}` as const);
        const first = await h.play(c, ["c B", ...others]);
        // Refused with every deletion still pending: another matter.
        if (first.void || Object.keys(first.refused).length > 0) return;
        const after = await h.play(c, [...others, "c B"]);
        expect([first.left, after.left]).toEqual([[], []]);
        const no = after.refused["c B"];
        if (no === undefined) {
          seen.through++;
          expect(after.state).toEqual(first.state);
          return;
        }
        seen.refused++;
        expect(no).toEqual({ code: "internal", kind: "executed_deletion_on_row", appended: 0 });
        // Told beforehand of those due before it only.
        if (Object.keys(c.deletions).at(-1) === "B")
          expect(after.told[0]?.["B"]?.until).toBeDefined();
        expect(after.told[1]?.["B"]?.not).toMatch(/^row_erased /);
      }),
      { numRuns: RUNS, seed: SEED },
    );
    // The generator still makes what the property is about.
    expect(seen.through, `seed ${SEED}`).toBeGreaterThan(RUNS / 8);
    console.log(`seed ${SEED}: ${JSON.stringify(seen)}`);
  },
  T,
);
