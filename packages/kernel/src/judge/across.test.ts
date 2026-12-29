// What a switch superseded on a row, for a deletion's replay (03-data-model/03-deletion.md «Replay
// rules», "Across a schema switch"): what the log says it did; and of what is pending at it only in
// the replay, by the unit its item was opened with, whatever was grouped since. Fictional data.

import type { FieldId, Seq } from "@fluxvita/saveslot-contract-core";
import type { Op } from "@fluxvita/saveslot-reference";
import { EVENT, STATE } from "@fluxvita/saveslot-reference/testing";
import { describe, expect, it } from "vitest";
import { acrossSwitches, fillsLeft } from "./across.ts";
import { endOrigins } from "./ends.ts";
import { emptyState, judgeOp } from "./judge.ts";
import { contributionKey, type FillItem, type OpRecord, type RowCrossing } from "./model.ts";
import { replayDeletion } from "./replay-deletion.ts";
import { deletedContributions, shape, toInput } from "./scenarios.fixture.ts";
import { RowState } from "./state.ts";

const put = (op: number, value: string, seen: number): Op =>
  ({
    kind: "write",
    op,
    event: op + 1,
    seen,
    fields: { f2: { value, sources: [`S${op}`], explicit: true } },
    acknowledge: ["overwrite"],
  }) as unknown as Op;
/** Honey, mint over it, jam on the first version, then jelly by the writer of jam, having read it. */
const OPS = [put(10, "honey", 0), put(20, "mint", 10), put(30, "jam", 10), put(40, "jelly", 30)];
const JAM = contributionKey(31 as Seq, "f2" as FieldId);
const GROUP = ["f2", "f3"] as FieldId[];

/** The row with the switch that removed f3 after it; the unit jam's item was opened with, and now. */
function row(o: { item: readonly FieldId[]; now?: true; superseded: readonly string[] }) {
  const from = {
    ...shape({ ...EVENT, ...(o.now ? { groups: [GROUP] } : {}) }),
    referable: true,
  };
  const to = { ...from, fields: from.fields.filter((f) => f !== "f3"), groups: [] };
  let state = emptyState(from);
  const records: OpRecord[] = [];
  for (const x of OPS) {
    const r = judgeOp(state, toInput(x));
    records.push(r.judgement.record);
    state = r.state;
  }
  const crossing: RowCrossing = {
    op: 50 as never,
    event: 51 as Seq,
    from,
    to,
    convert: (_, c) => c,
    closes: new Set(["f3" as FieldId]),
    units: { candidates: new Map([[JAM, o.item]]), awaiting: new Map() },
    superseded: { candidates: new Set(o.superseded), awaiting: new Set() },
  };
  const across = acrossSwitches([crossing], records);
  return (...gone: string[]) => {
    const { state: after } = replayDeletion(
      to,
      across,
      deletedContributions(OPS, new Set(gone), false),
    );
    return [
      ...new Set(
        after.items
          .filter((x) => x.event === 31 && x.target === "f2")
          .map(
            (x) =>
              `${x.status}${x.status === "candidate" && after.closedCandidate(x.event, x.target) ? " superseded" : ""}`,
          ),
      ),
    ];
  };
}

describe("a candidate whose item a later write closed before a switch that removed a field", () => {
  it("was not superseded by it: in effect once what it was at odds with is deleted", () => {
    const after = row({ item: GROUP, now: true, superseded: [] });
    expect(after("S20", "S40")).toEqual(["applied"]);
    expect(after("S20")).toEqual(["applied"]);
  });

  it("stays superseded when the log says the switch did it", () => {
    const after = row({ item: GROUP, now: true, superseded: [JAM] });
    expect(after("S20", "S40")).toEqual(["candidate superseded"]);
  });

  it.each([
    ["grouped when written, alone at the switch", GROUP, undefined, "candidate superseded"],
    ["alone when written, grouped at the switch", ["f2"] as FieldId[], true, "candidate"],
  ] as const)(
    "pending at the switch in the replay, by the unit of its item: %s",
    (_, item, now, then) => {
      const after = row({ item, ...(now ? { now } : {}), superseded: [] });
      expect(after("S40")).toEqual([then]);
    },
  );
});

describe("the sources of a stretch a switch filled, where its block names less or none", () => {
  const F2 = "f2" as FieldId;
  const F3 = "f3" as FieldId;
  const say = (op: number, f: FieldId, from: string, to?: string): Op =>
    ({
      kind: "write",
      op,
      event: op + 1,
      seen: op - 10,
      valid: {
        from: { mode: "given", value: from },
        to: to === undefined ? { mode: "next_change" } : { mode: "given", value: to },
      },
      fields: { [f]: { value: `v${op}`, sources: [`S${op}`], explicit: true } },
    }) as unknown as Op;
  // The second gives f3 no end: it stops where the first of f3 begins.
  const ops = [
    say(10, F2, "2026-01-02"),
    say(20, F3, "2026-03-04", "2026-04-05"),
    say(30, F3, "2026-02-03"),
  ];
  const from = { ...shape(STATE), referable: true };
  /** The switch's stretch over `valid`, its block naming `named`; which deletions leave it. */
  const filled = (valid: FillItem["valid"], named: FillItem["deps"] = []) => {
    let state = emptyState(from);
    const records: OpRecord[] = [];
    for (const x of ops) {
      const r = judgeOp(state, toInput(x));
      records.push(r.judgement.record);
      state = r.state;
    }
    const fill: FillItem = {
      target: F3,
      k: 0,
      status: "applied",
      valid,
      content: { kind: "value", value: "unset" },
      deps: named,
      schemaConst: { sv: 2, field: F3 },
    };
    const across = acrossSwitches(
      [
        {
          op: 40 as never,
          event: 41 as Seq,
          from,
          to: from,
          convert: (_, c) => c,
          closes: new Set(),
          units: { candidates: new Map(), awaiting: new Map() },
          fills: [fill],
        },
      ],
      records,
    );
    const got = across.flatMap((r) => (r.kind === "schema_switch" ? r.items : [])) as FillItem[];
    return {
      names: got[0]?.deps.map((d) => d.event),
      left: ["S10", "S20", "S30"].filter(
        (x) => fillsLeft(got, deletedContributions(ops, new Set([x]), true)).length > 0,
      ),
    };
  };

  it("none named: found from the row, each end's own", () => {
    expect(filled([{ from: "2026-01-02", to: "2026-02-03" }] as never)).toEqual({
      names: [11, 31],
      left: ["S20"],
    });
  });

  // A deletion pending at the switch clears no constant of it. What it takes is named by nothing given
  // from then on: neither by the constant nor, through it, by a block resting on it (`endOrigins`).
  it("a constant that stays although a source is deleted: the source is not named", () => {
    const gone = contributionKey(21 as Seq, F3);
    const dropped = { event: 31 as Seq, target: F3, k: 0 };
    const fill: FillItem = {
      target: F3,
      k: 0,
      status: "applied",
      valid: [{ from: "2026-02-03", to: null }] as never,
      content: { kind: "value", value: "unset" },
      deps: [{ event: 21 as Seq, target: F3, k: 0 }, dropped],
      schemaConst: { sv: 2, field: F3 },
    };
    expect(fillsLeft([fill], new Set([gone]))).toEqual([]);
    const items = fillsLeft([fill], new Set([gone]), new Set([gone]));
    expect(items.map((x) => x.deps)).toEqual([[dropped]]);
    const state = new RowState(from, [
      { kind: "schema_switch", op: 40, index: 0, event: 41, ruleset: 1, items } as never,
    ]);
    const constant = { event: 41 as Seq, target: F3, k: 0 };
    expect(endOrigins(state, [constant], ["2026-02-03" as never])).toEqual([constant, dropped]);
  });

  it("an end a write only stops at: followed to the write that states it", () => {
    const named = [{ event: 31 as Seq, target: F3, k: 0 }];
    expect(filled([{ from: "2026-03-04", to: null }] as never, named)).toEqual({
      names: [21, 31],
      left: ["S10"],
    });
  });

  it("an end nothing on the row states: any deletion of the row takes it", () => {
    expect(filled([{ from: "2026-05-06", to: null }] as never)).toEqual({ names: [], left: [] });
  });
});
