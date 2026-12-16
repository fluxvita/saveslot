// Fixed cases for a write whose version seen was current until a deletion that judged an item
// again (09-references-conflict-sync «Conflict criteria», the interval of L; 07-scope-v1 §3.4).
// Fictional data.

import type { BizPoint } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { evaluateLog } from "./evaluate.ts";
import type { Evaluation, LogEntry, TableSchema, ToParam, WriteOp } from "./model.ts";
import { itemsOf, timeline } from "./views.ts";

const STATE: TableSchema = { kind: "state", required: ["f2"] };
const d = (md: string) => `2026-${md}` as BizPoint;
const short = (xs: string[]) => xs.map((s) => s.replaceAll("2026-", ""));
const items = (ev: Evaluation, event: number) => short(itemsOf(ev, event));

function put(
  op: number,
  value: string,
  sources: string[],
  from: string,
  end: string,
  opts: Partial<Omit<WriteOp, "kind" | "op" | "event" | "fields">> = {},
): WriteOp {
  const to: ToParam =
    end === "open"
      ? { mode: "open" }
      : end === "next"
        ? { mode: "next_change" }
        : { mode: "given", value: d(end) };
  return {
    kind: "write",
    op,
    event: op + 1,
    valid: { from: { mode: "given", value: d(from) }, to },
    fields: { f2: { value, sources } },
    ...opts,
  };
}
const del = (op: number, id: string, sources: string[]): LogEntry => ({
  kind: "deletion",
  op,
  id,
  sources,
});
const cancel = (op: number, id: string): LogEntry => ({ kind: "cancel", op, id });

/**
 * The units whose record a deletion event's list of positions holds, as the kernel reads them: none
 * here. The evaluator's own reading by ends (`restsOnDeleted`) takes a deletion's record of a
 * segment whose end the deleted contribution gave as resting on it, and so as changed whole.
 */
type Options = Parameters<typeof evaluateLog>[2];
const NONE_LISTED: Options = { forcedWhole: () => new Set() };

/** The probe's status on f2, the last entry of the log. */
const probe = (log: LogEntry[], options?: Options) => {
  const last = log.at(-1) as WriteOp;
  const ev = evaluateLog(STATE, log, options).final;
  return { probe: items(ev, last.event), timeline: short(timeline(ev, "f2")) };
};
// A2: D1 changes a value elsewhere while V is current; #120, a candidate numbered after V, is put
// in effect by D2, after #300 wrote the same value seen at the version D1 left.
const a2 = (extra: { cancelBefore?: true; cancelAfter?: true } = {}): LogEntry[] => [
  put(30, "9", ["S9"], "09-01", "10-01"),
  put(50, "0", ["S0"], "10-01", "open", { seen: 30 }),
  put(80, "1", ["S8"], "11-01", "12-01", { seen: 50 }),
  put(100, "7", ["S7"], "12-01", "open", { seen: 80 }),
  put(120, "2", ["S2"], "11-01", "11-10", { seen: 50 }),
  del(150, "d1", ["S9"]),
  ...(extra.cancelBefore ? [cancel(200, "d1")] : []),
  put(300, "2", ["S3"], "11-01", "11-10", { seen: extra.cancelBefore ? 200 : 150 }),
  del(350, "d2", ["S8", "S3"]),
  ...(extra.cancelAfter ? [cancel(380, "d1")] : []),
  put(400, "x", ["SP"], "11-01", "11-05", { seen: 100 }),
];

// I4: D1 changes no value; #120, a candidate after V, is put in effect by D2.
const i4: LogEntry[] = [
  put(50, "0", ["S0"], "10-01", "open"),
  put(70, "5", ["S7"], "12-01", "12-10", { seen: 50 }),
  put(80, "1", ["S8"], "11-01", "open", { seen: 70, acknowledge: ["overwrite"] }),
  put(100, "7", ["SV"], "09-01", "09-15", { seen: 80 }),
  put(120, "2", ["S12"], "11-01", "next", { seen: 70 }),
  del(150, "d1", ["S7"]),
  put(300, "2", ["S30"], "11-01", "open", { seen: 100 }),
  del(350, "d2", ["S8", "S30"]),
  put(400, "x", ["SP"], "11-01", "11-05", { seen: 100 }),
];

// DE1: one deletion; the probe gives no end, and resolved on the current state its interval reaches
// a stretch the deletion recorded as changed.
const de1: LogEntry[] = [
  put(120, "0", ["S12"], "11-20", "12-01"),
  put(140, "1", ["S14"], "11-10", "12-01", { seen: 120, acknowledge: ["overwrite"] }),
  put(160, "1", ["S16"], "10-10", "open", { seen: 120 }),
  del(200, "d", ["S12"]),
  put(400, "x", ["SP"], "11-10", "next", { seen: 140 }),
];

// History one: #20 corroborates #10 from 11-01; deleting S1 makes #20 the giver there. The value
// over the probe's interval is 1 at V, before and after D: nothing it has not seen.
const one: LogEntry[] = [
  put(10, "1", ["S1"], "10-01", "open"),
  {
    ...put(20, "1", ["S2"], "11-01", "open", { seen: 10 }),
    fields: { f2: { value: "1", sources: ["S2"], explicit: true } },
  },
  del(30, "d", ["S1"]),
  put(400, "x", ["SP"], "11-01", "11-03", { seen: 10 }),
];

// History two: #12 gave the row a version between V and D; #14 corroborates it, and deleting S3
// makes #14 the giver of the 2 the probe never saw.
const two: LogEntry[] = [
  put(10, "1", ["S1"], "10-01", "open"),
  put(12, "2", ["S3"], "11-01", "open", { seen: 10 }),
  {
    ...put(14, "2", ["S4"], "11-01", "open", { seen: 12 }),
    fields: { f2: { value: "2", sources: ["S4"], explicit: true } },
  },
  del(30, "d", ["S3"]),
  put(400, "x", ["SP"], "11-01", "11-03", { seen: 10 }),
];

const status = (log: LogEntry[], options?: Options) =>
  probe(log, options).probe.map((x) => x.split(" ")[1]);

// I4 with the write sent before D2 (round two of the review): judged as it enters the log, W is a
// candidate against #300. D2's replay puts #120 in effect and judges W again; the exemption is not
// used there, so #120 counts at its own number and W stays a candidate.
const i4WriteBeforeD2 = (cancelled = false): LogEntry[] => [
  put(50, "0", ["S0"], "10-01", "open"),
  put(70, "5", ["S7"], "12-01", "12-10", { seen: 50 }),
  put(80, "1", ["S8"], "11-01", "open", { seen: 70, acknowledge: ["overwrite"] }),
  put(100, "7", ["SV"], "09-01", "09-15", { seen: 80 }),
  put(120, "2", ["S12"], "11-01", "next", { seen: 70 }),
  del(150, "d1", ["S7"]),
  // The cancellation variant: the event that last restated #120 is D1's cancellation.
  ...(cancelled ? [cancel(160, "d1")] : []),
  put(300, "2", ["S30"], "11-01", "open", { seen: 100 }),
  put(310, "x", ["SP"], "11-01", "11-05", { seen: 100 }),
  del(350, "d2", ["S8", "S30"]),
];

/** The status of the write numbered `op` on f2, at the end of the log. */
const statusOf = (log: LogEntry[], op: number, options?: Options) => {
  const ev = evaluateLog(STATE, log, options).final;
  return items(ev, op + 1).map((x) => x.split(" ")[1]);
};

// The third step of the argument (round two of the review): #120 takes effect under #140 when D1
// deletes V's source; #300 writes 2; D2 deletes #140's and #300's sources and #120 shows, D2
// recording no change there. Taking E as the restatement that last changed #120 (D1), the write was
// a candidate only because D1's record rests on #140 and D2 lists it.
const thirdStep: LogEntry[] = [
  put(50, "0", ["S0"], "10-01", "open"),
  put(100, "1", ["S10"], "11-01", "open", { seen: 50, acknowledge: ["overwrite"] }),
  put(120, "2", ["S12"], "11-01", "12-01", { seen: 50 }),
  {
    ...put(140, "1", ["S14"], "11-01", "open", { seen: 100 }),
    fields: { f2: { value: "1", sources: ["S14"], explicit: true } },
  },
  del(150, "d1", ["S10"]),
  put(300, "2", ["S30"], "11-01", "12-01", { seen: 150 }),
  del(350, "d2", ["S14", "S30"]),
  put(400, "x", ["SP"], "11-01", "11-05", { seen: 100 }),
];

describe("a version current until a deletion that judged an item again", () => {
  it("history one: the corroboration the deletion made the giver is not a change after V: applied", () => {
    expect(status(one)).toEqual(["applied"]);
  });
  it("history two: V was old before the deletion; the new giver counts at its own number: a candidate", () => {
    expect(status(two)).toEqual(["candidate"]);
  });
  it.each([
    ["A2: D1 changed a value elsewhere, D2 put #120 in effect", a2()],
    ["A2c: as A2, D1 cancelled before D2", a2({ cancelBefore: true })],
    ["A2d: as A2, D1 cancelled after D2", a2({ cancelAfter: true })],
    ["I4: D1 changed no value, D2 put #120 in effect", i4],
  ])("%s: the item counts at its own number, a candidate", (_name, log) => {
    expect(status(log)).toEqual(["candidate"]);
  });
  it.each([
    ["the write sent before D2", false],
    ["the write sent before D2, D1 cancelled before #300", true],
  ])("I4, %s: judged again by D2's replay without the exemption, a candidate", (_name, c) => {
    expect(statusOf(i4WriteBeforeD2(c), 310)).toEqual(["candidate"]);
  });
  it("the third step: a later deletion lists the record E rests on, the unit changed whole: a candidate", () => {
    expect(status(thirdStep)).toEqual(["candidate"]);
    // Before D1: #120 a candidate, #140 a corroboration; after D1 and #300: #120 in effect under
    // #140, which gives the 1, and #300 in effect.
    expect([120, 140].map((op) => statusOf(thirdStep.slice(0, 4), op))).toEqual([
      ["candidate"],
      ["corroborated"],
    ]);
    expect([120, 140, 300].map((op) => statusOf(thirdStep.slice(0, 6), op))).toEqual([
      ["applied"],
      ["applied"],
      ["applied"],
    ]);
    // D2 restates #120 as well (its block as last given, D1's, rests on #140, which D2 deletes:
    // 09-event-format §5.9, which items to restate, rule 2), so E is D2, and V was old before it
    // (D1 deleted V's own source). #120 counts at its own number whether or not D1's record is
    // taken as listed.
    expect(status(thirdStep, NONE_LISTED)).toEqual(["candidate"]);
  });
  it("DE1: a write with a default end, its interval reaching past the interval seen: a candidate", () => {
    // With the deletion's record as recorded (no unit of it listed): #160 still counts at its own
    // number for a write with a default end, whose interval resolved now reaches [12-01, inf).
    expect(status(de1, NONE_LISTED)).toEqual(["candidate"]);
    expect(status(de1)).toEqual(["candidate"]);
  });
});
