// Random histories of one row with two or three deletions: one cancelled after the others were
// carried out leaves what cancelling it first does, or is refused with nothing written, as it was
// told beforehand (03-deletion «Cancelling a deletion and the grace period»). On each kind of table.
// The kinds of block that refuse, each built: cancel-beside-executed.test.ts. Fictional content.

import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  besideExecuted,
  type Case,
  type End,
  marksMissing,
  type Step,
} from "./testing/beside-executed.fixture.ts";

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
  kind: fc.constantFrom(
    ...(["write", "write", "stale", "stale", "correct", "revoke", "undo", "decide"] as const),
    ...(["undo later", "settle", "settle", "refers", "rests", "fill"] as const),
  ),
  from: fc.nat(DAYS.length - 2),
  len: fc.nat(3),
  open: fc.boolean(),
  field: fc.constantFrom("amount", "amount", "note", "both"),
  /** On two pieces of evidence. */
  two: fc.nat(2).map((x) => x === 0),
  of: fc.nat(9),
  /** The value of an earlier write again. */
  again: fc.nat(3).map((x) => x === 0),
  /** By a task that read none of the row's items. */
  elsewhere: fc.nat(3).map((x) => x === 0),
  settle: fc.constantFrom("confirm", "confirm", "reject"),
  /** The row read before it, so that a change by another task marks the read. */
  read: fc.nat(2).map((x) => x === 0),
  how: fc.constantFrom("keep_effective", "take_candidate", "take_previous"),
});
const history = fc.record({
  table: fc.constantFrom("plan", "plan", "plan", "line", "meal", "deal"),
  steps: fc.array(step, { minLength: 2, maxLength: 6 }),
  picks: fc.array(fc.nat(99), { minLength: 2, maxLength: 4 }),
  others: fc.constantFrom(1, 1, 2),
  bFirst: fc.boolean(),
  /** With two others, the second of them is cancelled, before the first is carried out or after. */
  second: fc.constantFrom("carried out", "cancelled before", "cancelled after"),
  /**
   * Most begin with a value written over and given back, with a conflict decided on, or with a
   * write or an undo that waits to be confirmed, and A deletes the value written over: what the
   * refusals are about.
   */
  begins: fc.constantFrom(
    ...(["as drawn", "undone", "decided", "decided", "settled"] as const),
    ...(["confirmed", "confirmed", "undo confirmed"] as const),
  ),
  b: fc.nat(2),
});

function caseOf(p: typeof history extends fc.Arbitrary<infer X> ? X : never): Case | undefined {
  const state = p.table === "plan" || p.table === "deal";
  const steps: Step[] = [{ w: "w0", ...(state ? { from: DAYS[0] } : {}) }];
  const words = ["w0"];
  const writes = ["w0"];
  const days = (from: string, to?: string) => (state ? { from, ...(to ? { to } : {}) } : {});
  const confirmed = p.begins === "confirmed" || p.begins === "undo confirmed";
  if (confirmed) {
    const settle = p.steps[0]?.settle ?? "confirm";
    // `x` gives the value of `a` again, or is an undo with what came after it: either waits.
    steps.push({ w: "a", ...days(DAYS[1]) });
    steps.push({ w: "d", ...days(DAYS[2]) });
    steps.push({ w: "y", ...days(DAYS[5]) });
    if (p.begins === "confirmed") steps.push({ w: "x", set: { amount: "a" }, ...days(DAYS[2]) });
    else steps.push({ undo: "d", as: "x", later: true });
    if (p.b !== 2) steps.push({ w: "m", task: "other", ...days(DAYS[3], DAYS[4]) });
    steps.push({ settle, as: "k" });
    words.push("a", "d", "y", "x", "m", "k");
    writes.push("a", "d", "y");
  } else if (p.begins !== "as drawn") {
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
    if (x.read) steps.push({ read: true });
    if (x.kind === "undo") steps.push({ undo: earlier, as: w });
    else if (x.kind === "undo later") steps.push({ undo: earlier, as: w, later: true });
    else if (x.kind === "decide") steps.push({ decide: x.how, as: w });
    else if (x.kind === "settle") steps.push({ settle: x.settle, as: w });
    else if (x.kind === "refers" || x.kind === "rests") steps.push({ other: x.kind, as: w });
    else if (x.kind === "fill") steps.push({ change: "fill" });
    else {
      const ev = x.two ? [w, `${w}b`] : [w];
      const to = DAYS[x.from + 1 + x.len];
      const on =
        state && x.kind !== "correct"
          ? { from: DAYS[x.from] as string, ...(x.open || to === undefined ? {} : { to }) }
          : {};
      const set = {
        ...(x.field === "note" ? {} : { amount: x.again ? earlier : w }),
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
        ...(x.elsewhere ? { task: "other" } : {}),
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
    if (confirmed) {
      if (p.b !== 1) take("A", "y");
      take("B", p.b === 0 ? "d" : "x");
    } else take("B", p.begins === "undone" || p.b === 0 ? "d" : "x");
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
    const seen = { through: 0, refused: 0, otherwise: 0 };
    await fc.assert(
      fc.asyncProperty(history, async (p) => {
        const c = caseOf(p);
        if (c === undefined) return;
        const others: End[] = Object.keys(c.deletions)
          .filter((x) => x !== "B")
          .map((x) => (x === "E" && p.second !== "carried out" ? "c E" : (`x ${x}` as const)));
        // One of them is carried out, or nothing is beside it.
        if (p.second === "cancelled before") others.sort();
        if (p.second === "cancelled after") others.sort().reverse();
        const first = await h.play(c, ["c B", ...others]);
        // Refused with every deletion still pending: another matter.
        if (first.void || Object.keys(first.refused).length > 0) {
          seen.otherwise++;
          return;
        }
        const after = await h.play(c, [...others, "c B"]);
        expect([first.left, after.left]).toEqual([[], []]);
        // The third one's own cancellation may depend on what is pending (07-scope-v1 «Cancellations
        // in this version»): then it is refused as well where nothing was carried out.
        if (after.refused["c E"]?.kind === "cancellation_opens_item") {
          expect((await h.play(c, ["c E"])).refused).toEqual({ "c E": after.refused["c E"] });
          seen.otherwise++;
          return;
        }
        expect({ ...after.refused, "c B": undefined }).toEqual({ "c B": undefined });
        const no = after.refused["c B"];
        if (no === undefined) {
          seen.through++;
          expect(after.state).toEqual(first.state);
          expect(marksMissing(first.marks, after.marks)).toEqual([]);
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
    console.log(`seed ${SEED}: ${JSON.stringify(seen)}`);
    // The generator still makes what the property is about: about one history in six goes through.
    expect(seen.through, `seed ${SEED}`).toBeGreaterThanOrEqual(RUNS / 40);
  },
  T,
);
