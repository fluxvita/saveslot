// Logs on a field group whose conflict judgement needs more than one field at a time
// (09-references-conflict-sync «Conflict unit», «Group value»; conflict criterion ⑤), each with the statuses
// of one write's items. The reference evaluator's tests and the kernel's both judge them.

import type { BizPoint } from "@fluxvita/saveslot-contract-core";
import type { Op, TableSchema, WriteOp } from "../model.ts";

const d = (md: string) => `2026-${md}` as BizPoint;
const GROUP: TableSchema = { kind: "state", required: ["f2"], groups: [["f2", "f3"]] };

const w = (
  op: number,
  seen: number,
  fields: Record<string, string>,
  from = "10-01",
  /** `open`, `next_change`, or a given end (`MM-DD`). */
  to = "open",
  ack = false,
): WriteOp => ({
  kind: "write",
  op,
  event: op + 1,
  seen,
  valid: {
    from: { mode: "given", value: d(from) },
    to: to === "open" || to === "next_change" ? { mode: to } : { mode: "given", value: d(to) },
  },
  fields: Object.fromEntries(
    Object.entries(fields).map(([f, value]) => [f, { value, sources: [`S${op}${f}`] }]),
  ) as WriteOp["fields"],
  ...(ack ? { acknowledge: ["overwrite"] as const } : {}),
});

type Valid = NonNullable<WriteOp["valid"]>;

/** A write acknowledging overwrite, its interval given as is (`corrected_span` with `now`). */
const at = (
  op: number,
  seen: number,
  valid: Valid,
  fields: Record<string, string>,
  now?: string,
): WriteOp => ({
  kind: "write",
  op,
  event: op + 1,
  seen,
  valid,
  ...(now !== undefined ? { now: d(now) } : {}),
  fields: Object.fromEntries(
    Object.entries(fields).map(([f, value]) => [f, { value, sources: [`S${op}${f}`] }]),
  ) as WriteOp["fields"],
  acknowledge: ["overwrite"],
});
const given = (from: string, to?: string): Valid => ({
  from: { mode: "given", value: d(from) },
  to: to === undefined ? { mode: "open" } : { mode: "given", value: d(to) },
});
const toNext = (from: string): Valid => ({
  from: { mode: "given", value: d(from) },
  to: { mode: "next_change" },
});

/**
 * #11, #21 (in V, a change of `short` over [11-01, 11-05)), #31 (after V, f2 = 3 and f3 = m over
 * [11-03, 11-09)), #61 (seen #20: f2 = 3, f3 = m from 11-01 to the next change).
 */
export function groupInstantOps(short: "f2" | "f3"): Op[] {
  const span = (from: string, to?: string) => ({
    from: { mode: "given" as const, value: d(from) },
    to: to === undefined ? { mode: "open" as const } : { mode: "given" as const, value: d(to) },
  });
  return [
    {
      kind: "write",
      op: 10,
      event: 11,
      seen: 0,
      valid: span("10-01"),
      fields: {
        f2: { value: "1", sources: ["S10"] },
        ...(short === "f3" ? { f3: { value: "1", sources: ["S10f3"] } } : {}),
      },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 20,
      event: 21,
      seen: 10,
      valid: span("11-01", "11-05"),
      fields: { [short]: { value: "2", sources: ["S20"] } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 30,
      event: 31,
      seen: 20,
      valid: span("11-03", "11-09"),
      fields: { f2: { value: "3", sources: ["S30"] }, f3: { value: "m", sources: ["M30"] } },
      acknowledge: ["overwrite"],
    },
    {
      kind: "write",
      op: 60,
      event: 61,
      seen: 20,
      valid: { from: { mode: "given", value: d("11-01") }, to: { mode: "next_change" } },
      fields: {
        f2: { value: "3", sources: ["S6"], explicit: false },
        f3: { value: "m", sources: ["M60"] },
      },
      acknowledge: ["overwrite"],
    },
  ] as Op[];
}

/** #11 f2 = 1, f3 = a over [10-01, 11-10); #31 f2 = 3 over [11-10, 11-12); #41 revokes it; #61 (seen #10) clears f2 there. */
function clearIntoRevoked(): Op[] {
  return [
    at(10, 0, given("10-01", "11-10"), { f2: "1", f3: "a" }),
    at(30, 10, given("11-10", "11-12"), { f2: "3" }),
    {
      kind: "revoke",
      op: 40,
      event: 41,
      seen: 30,
      valid: given("11-10", "11-12"),
      validSources: ["S40"],
      acknowledge: ["overwrite"],
    } as Op,
    {
      ...at(60, 10, given("11-10", "11-12"), {}),
      fields: { f2: { value: null, sources: ["S60f2"] } },
    } as Op,
  ];
}

/** A write as `at` gives it, not acknowledging an overwrite. */
const unack = (o: WriteOp): WriteOp => {
  const { acknowledge: _, ...rest } = o;
  return rest;
};

/** #11 clears f2 over [11-05, 11-07); #21 f2 = 1 over [11-01, 11-03); #41 (seen #11) f2 = 2 over [11-07, 11-09). */
function noRequired(): Op[] {
  return [
    {
      ...at(10, 0, given("11-05", "11-07"), {}),
      fields: { f2: { value: null, sources: ["S10f2"] } },
    } as Op,
    at(20, 10, given("11-01", "11-03"), { f2: "1" }),
    at(40, 10, given("11-07", "11-09"), { f2: "2" }),
  ];
}

export const GROUP_LOGS: Record<
  string,
  { schema: TableSchema; ops: Op[]; event: number; want: string[][] }
> = {
  // #10: f2 = 1, f3 = a. #20 sets f2 to 2 from 11-01 (a change point of f2 in V). #25, after V,
  // sets f3 to b from 11-05. #30 (seen #20) writes f2 and f3 from 10-01 to the next change: f2's
  // interval ends at f2's change point in V (11-01) and does not meet #25's change; f3's runs on
  // and does. Conflict criterion ⑤: the conflict on the group makes both of #30's fields
  // candidates.
  "⑤: one field's interval meets L, the other's does not": {
    schema: GROUP,
    ops: [
      w(10, 0, { f2: "1", f3: "a" }),
      w(20, 10, { f2: "2" }, "11-01", "open", true),
      w(25, 20, { f3: "b" }, "11-05", "open", true),
      w(30, 20, { f2: "5", f3: "c" }, "10-01", "next_change"),
    ],
    event: 31,
    want: [
      ["f2", "candidate"],
      ["f3", "candidate"],
    ],
  },
  // #20 sets f2 to 1 (it was 0 in V); #25 changes f3. #30 (seen #5) writes f2 = 1: the same as now
  // on f2, but its group value (f2 = 1, f3 = a from V) differs from the current one (1, b).
  "the group value: W's field the same as now, another field of the group changed": {
    schema: GROUP,
    ops: [
      w(5, 0, { f2: "0", f3: "a" }),
      w(20, 5, { f2: "1" }, "10-01", "open", true),
      w(25, 20, { f3: "b" }, "10-01", "open", true),
      w(30, 5, { f2: "1" }),
    ],
    event: 31,
    want: [["f2", "candidate"]],
  },
  // The group value instant by instant: #61 (seen #20) writes f2 = 3 and f3 = m from 11-01 to the
  // next change. Each field's seen interval is its own: f2's stops at f2's change point in V
  // (11-05), f3's runs on. #31, after V, wrote f2 and f3 over [11-03, 11-09). On [11-05, 11-09) only
  // f3's interval reaches: W's group value takes f2 from V (1), not W's 3, and differs from the
  // current (3, m): a conflict, both of #61's fields candidates.
  "the group value: a field W wrote whose seen interval does not hold the instant takes V's value":
    {
      schema: GROUP,
      ops: groupInstantOps("f2"),
      event: 61,
      want: [
        ["f2", "candidate"],
        ["f3", "candidate"],
      ],
    },
  // The same, the other way round: f3's seen interval is the short one (#21 changed f3 in V), f2's
  // runs on; on [11-05, 11-09) W's group value takes f3 from V (1).
  "the group value: the same with f3's seen interval the short one": {
    schema: GROUP,
    ops: groupInstantOps("f3"),
    event: 61,
    want: [
      ["f2", "candidate"],
      ["f3", "candidate"],
    ],
  },
  // Seen intervals resolved on V, not on the current state: #61 (seen #20) writes f2 = 3, f3 = m
  // from 11-01 to the next change; f2's seen interval at V is [11-01, 11-05) (#21's change), f3's
  // runs on. #31, after V, wrote the same (3, m) over [11-01, 11-09), so on the current state f2's
  // would run to 11-09. On [11-05, 11-09) W's group value takes f2 from V (1) against the current
  // (3, m): a conflict, both of #61's fields candidates.
  "the group value: a seen interval is resolved on V, not on the current state": {
    schema: GROUP,
    ops: [
      at(10, 0, given("10-01"), { f2: "1", f3: "a" }),
      at(20, 10, given("11-01", "11-05"), { f2: "2" }),
      at(30, 20, given("11-01", "11-09"), { f2: "3", f3: "m" }),
      at(60, 20, toNext("11-01"), { f2: "3", f3: "m" }),
    ],
    event: 61,
    want: [
      ["f2", "candidate"],
      ["f3", "candidate"],
    ],
  },
  // The start of a seen interval holds: #31 sets f2 to 3 over [11-01, 11-05), #41 f3 to m from
  // 11-01. #61 (seen #20) writes (3, m) from 11-01 to the next change: f2's seen interval is
  // [11-01, 11-05), f3's runs on. From 11-01 W's group value is the current one at every instant
  // (W's f2 inside f2's interval, V's after it): no conflict, both take effect.
  "the group value: a field's seen interval holds from its start": {
    schema: GROUP,
    ops: [
      at(10, 0, given("10-01"), { f2: "1", f3: "a" }),
      at(20, 10, given("11-01", "11-05"), { f2: "2" }),
      at(30, 20, given("11-01", "11-05"), { f2: "3" }),
      at(40, 30, given("11-01"), { f3: "m" }),
      at(60, 20, toNext("11-01"), { f2: "3", f3: "m" }),
    ],
    event: 61,
    want: [
      ["f2", "applied"],
      ["f3", "applied"],
    ],
  },
  // Two writes of the same values, both having seen #20, by `corrected_span` (05-time): f2's seen
  // interval [10-01, 11-05), f3's [10-01, ∞). The second's group value is the first's at every
  // instant of its intervals: it takes effect as the first did.
  "the group value: a twin written on the same version takes effect too": {
    schema: GROUP,
    ops: [
      at(10, 0, given("10-01"), { f2: "1", f3: "a" }),
      at(20, 10, given("11-05"), { f2: "2" }),
      at(30, 20, "corrected_span", { f2: "3", f3: "m" }, "11-02"),
      at(40, 20, "corrected_span", { f2: "3", f3: "m" }, "11-02"),
    ],
    event: 41,
    want: [
      ["f2", "applied"],
      ["f3", "applied"],
    ],
  },
  // No value in V, a value now (09-references «Group value»: where V has no value, a field W did not write
  // is empty, as W's write leaves the entity there): #11 f2 = 1, f3 = a over [10-01, 11-10); #31
  // (seen #10) f2 = 3 over [11-10, 11-12), where V had no value; #61 (seen #10) the same. On
  // [11-10, 11-12) W's group value is (3, empty) and the current one (3, empty: f3 where #31 gave
  // the entity a value): the same, no conflict; both of the identical writes take effect.
  "the group value: no value in V and an empty field now are the same": {
    schema: GROUP,
    ops: [
      at(10, 0, given("10-01", "11-10"), { f2: "1", f3: "a" }),
      at(30, 10, given("11-10", "11-12"), { f2: "3" }),
      at(60, 10, given("11-10", "11-12"), { f2: "3" }),
    ],
    event: 61,
    want: [["f2", "applied"]],
  },
  // The same without the group.
  "without the group, the same identical writes take effect": {
    schema: { kind: "state", required: ["f2"] },
    ops: [
      at(10, 0, given("10-01", "11-10"), { f2: "1", f3: "a" }),
      at(30, 10, given("11-10", "11-12"), { f2: "3" }),
      at(60, 10, given("11-10", "11-12"), { f2: "3" }),
    ],
    event: 61,
    want: [["f2", "applied"]],
  },
  // W from 11-08, across the end of the entity's life in V: the group judged as without it.
  "the group value: a write across the end of V's value judged as without the group": {
    schema: GROUP,
    ops: [
      at(10, 0, given("10-01", "11-10"), { f2: "1", f3: "a" }),
      at(30, 10, given("11-10", "11-12"), { f2: "3" }),
      at(60, 10, given("11-08", "11-12"), { f2: "3" }),
    ],
    event: 61,
    want: [["f2", "awaiting"]],
  },
  "without the group, a write across the end of V's value": {
    schema: { kind: "state", required: ["f2"] },
    ops: [
      at(10, 0, given("10-01", "11-10"), { f2: "1", f3: "a" }),
      at(30, 10, given("11-10", "11-12"), { f2: "3" }),
      at(60, 10, given("11-08", "11-12"), { f2: "3" }),
    ],
    event: 61,
    want: [["f2", "awaiting"]],
  },
  // No value in V and none now, W clearing the field: #31 filled [11-10, 11-12), #41 revoked it
  // again; #61 (seen #10) clears f2 there. On W's side the field is empty (W's own value); now the
  // entity is not there, which is not an empty field: a conflict with the revoke, as without the
  // group (a single field's write is judged the same with the group or without it).
  "the group value: W clearing a field where neither V nor now has a value": {
    schema: { kind: "state", required: [], groups: [["f2", "f3"]] },
    ops: clearIntoRevoked(),
    event: 61,
    want: [["f2", "candidate"]],
  },
  "without the group, the same clearing": {
    schema: { kind: "state", required: [] },
    ops: clearIntoRevoked(),
    event: 61,
    want: [["f2", "candidate"]],
  },
  // High impact ① at a value ↔ no value boundary (05-time «High-impact writes»): a change of the fields
  // that define "has a value" together, gone only when none of them differs across it.
  // Two required fields: #11 (1, a) over [11-01, 11-05); #21 (seen #11) (2, a) over [11-05, 11-09),
  // into the gap. At 11-05 f2 still goes from 1 to 2: the moment still changes, nothing is erased,
  // though f3 is a on both sides. Not high impact: both take effect.
  "high impact: a boundary still changing on one defining field is not erased": {
    schema: { kind: "state", required: ["f2", "f3"] },
    ops: [
      at(10, 0, given("11-01", "11-05"), { f2: "1", f3: "a" }),
      unack(at(20, 10, given("11-05", "11-09"), { f2: "2", f3: "a" })),
    ],
    event: 21,
    want: [
      ["f2", "applied"],
      ["f3", "applied"],
    ],
  },
  // The same with (1, a) into the gap: both defining fields the same on both sides, the boundary
  // is gone: high impact, both awaiting.
  "high impact: a boundary with every defining field the same on both sides is erased": {
    schema: { kind: "state", required: ["f2", "f3"] },
    ops: [
      at(10, 0, given("11-01", "11-05"), { f2: "1", f3: "a" }),
      unack(at(20, 10, given("11-05", "11-09"), { f2: "1", f3: "a" })),
    ],
    event: 21,
    want: [
      ["f2", "awaiting"],
      ["f3", "awaiting"],
    ],
  },
  // No required field ("has a value": any field written, a clearing too): #11 clears f2 over
  // [11-05, 11-07); #21 f2 = 1 over [11-01, 11-03); #41 (seen #11) f2 = 2 over [11-07, 11-09). At
  // 11-07 f2 goes from empty to 2: still a change, though f3 (never written) is empty on both
  // sides. Not high impact: #41 takes effect.
  "high impact, no required field: the boundary still changing on f2": {
    schema: { kind: "state", required: [] },
    ops: noRequired(),
    event: 41,
    want: [["f2", "applied"]],
  },
  "high impact, no required field, on a group: the same": {
    schema: { kind: "state", required: [], groups: [["f2", "f3"]] },
    ops: noRequired(),
    event: 41,
    want: [["f2", "applied"]],
  },
  // The same rule on an undo's write-back: #11 f2 = 1 from 10-01; #21 revokes [11-01, 11-07); #31
  // f2 = 5 over [11-03, 11-05); #41 undoes #31 (awaiting, confirmed at #53: no value there again);
  // #51 undoes #21 around it; #55 undoes #41, writing 5 back into the gap. At 11-03 and 11-05 f2
  // goes 1 | 5 | 1: still changing, though f3 (never written) is empty on both sides. Not high
  // impact: the write-back takes effect.
  "high impact, no required field: an undo's write-back into a gap, f2 still changing": {
    schema: { kind: "state", required: [] },
    ops: [
      at(10, 0, given("10-01"), { f2: "1" }),
      {
        kind: "revoke",
        op: 20,
        event: 21,
        seen: 10,
        valid: given("11-01", "11-07"),
        validSources: ["S20"],
      } as Op,
      at(30, 20, given("11-03", "11-05"), { f2: "5" }),
      { kind: "undo", op: 40, event: 41, target: 30, acknowledge: ["overwrite"] } as Op,
      {
        kind: "undo",
        op: 50,
        event: 51,
        target: 20,
        seen: 40,
        acknowledge: ["overwrite"],
      } as Op,
      { kind: "confirm", op: 53, event: 54, target: 41 } as Op,
      { kind: "undo", op: 55, event: 56, target: 40 } as Op,
    ],
    event: 56,
    want: [["f2", "applied"]],
  },
  // Without the group, field by field: neither field's seen interval meets #31 where its value
  // differs, both take effect (up to #31's change point, 11-03).
  "without the group the same log takes effect": {
    schema: { kind: "state", required: ["f2"] },
    ops: groupInstantOps("f2"),
    event: 61,
    want: [
      ["f2", "applied"],
      ["f3", "applied"],
    ],
  },
};

/**
 * A take on a group into a hole (a property counterexample): #30, having seen #10, writes f2 = 1
 * (the same as in V: a no-op, no item) and f3 = b (a candidate against #20's f2 on the group); #40
 * revokes [11-01, 11-03). Taking #30's candidate writes f3 only, over [11-01, ∞): into the hole
 * without the required f2, so the take is refused (04-write-and-read «The order of judgement» step 5, on what
 * takes effect). The take is the resolution at #43.
 */
export const GROUP_TAKE_INTO_HOLE: { schema: TableSchema; ops: Op[]; take: Op } = {
  schema: GROUP,
  ops: [
    w(10, 0, { f2: "1", f3: "a" }, "11-01", "open", true),
    w(20, 10, { f2: "5" }, "11-01", "open", true),
    {
      ...w(30, 10, { f2: "1", f3: "b" }, "11-01"),
      fields: { f2: { value: "1", sources: ["S30"] }, f3: { value: "b", sources: ["S30f3"] } },
    },
    {
      kind: "revoke",
      op: 40,
      event: 41,
      seen: 30,
      valid: {
        from: { mode: "given", value: d("11-01") },
        to: { mode: "given", value: d("11-03") },
      },
      validSources: ["S1"],
    } as Op,
  ],
  take: {
    kind: "resolve",
    op: 43,
    event: 44,
    decision: "take_candidate",
    candidates: [31],
    unit: ["f2", "f3"],
    take: 31,
  } as unknown as Op,
};

/**
 * A take on a group of a write that gave one field as a no-op (a property counterexample): #30,
 * having seen #10, writes f2 = 1 (the same as in V: a no-op, no item) and f3 = b (a candidate on
 * the group, against #20's f2); #40, having seen nothing, writes f2 = 1: a candidate in the same
 * item. Taking #30's candidate writes f3 only: #30 has nothing on f2 to take, and #40's same value
 * does not stand in for it. f2 stays #20's 5.
 */
export const GROUP_TAKE_NOOP_FIELD: { schema: TableSchema; ops: Op[]; take: Op } = {
  schema: GROUP,
  ops: [
    w(10, 0, { f2: "1", f3: "a" }, "11-01", "open", true),
    w(20, 10, { f2: "5" }, "11-01", "open", true),
    {
      ...w(30, 10, { f2: "1", f3: "b" }, "11-01"),
      fields: { f2: { value: "1", sources: ["S30"] }, f3: { value: "b", sources: ["S30f3"] } },
    },
    w(40, 0, { f2: "1" }, "11-01", "open", true),
  ],
  take: {
    kind: "resolve",
    op: 43,
    event: 44,
    decision: "take_candidate",
    candidates: [31, 41],
    unit: ["f2", "f3"],
    take: 31,
  } as unknown as Op,
};

/** The same on an event table (a second counterexample): no interval, the same take. */
export const GROUP_TAKE_NOOP_FIELD_EVENT: { schema: TableSchema; ops: Op[]; take: Op } = {
  schema: { kind: "event", required: ["f2"], groups: [["f2", "f3"]] },
  ops: GROUP_TAKE_NOOP_FIELD.ops.map((o) => {
    const { valid: _, ...rest } = o as WriteOp;
    return rest as Op;
  }),
  take: GROUP_TAKE_NOOP_FIELD.take,
};
