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
  it("DE1: a write with a default end, its interval reaching past the interval seen: a candidate", () => {
    // With the deletion's record as recorded (no unit of it listed): #160 still counts at its own
    // number for a write with a default end, whose interval resolved now reaches [12-01, inf).
    expect(status(de1, NONE_LISTED)).toEqual(["candidate"]);
    expect(status(de1)).toEqual(["candidate"]);
  });
});
