// What a deletion event says of a row (09 §5.9 `results`, `outcome`, `recreated`), on judged logs.

import type { BizPoint } from "@fluxvita/saveslot-contract-core";
import type { Op, TableSchema } from "@fluxvita/saveslot-reference";
import { EVENT, STATE } from "@fluxvita/saveslot-reference/testing";
import { describe, expect, it } from "vitest";
import { endSources, proposalEndSources } from "./ends.ts";
import { itemsByRecords } from "./fates.ts";
import { candidateImpact, scopeOf, unitEntries } from "./items.ts";
import type { ItemRef, Restatement } from "./model.ts";
import { deletionResult } from "./replay-deletion.ts";
import { givenByRecords } from "./restate.ts";
import { rowResult } from "./results.ts";
import { deletedContributions, judged } from "./scenarios.fixture.ts";
import { RowState } from "./state.ts";

const d = (md: string) => `2026-${md}` as BizPoint;
const w = (
  op: number,
  seen: number,
  fields: Record<string, string>,
  o: { from?: string; to?: string; explicit?: boolean; ack?: boolean; state?: boolean } = {},
): Op => ({
  kind: "write",
  op,
  event: op + 1,
  seen,
  ...(o.state === false
    ? {}
    : {
        valid: {
          from: { mode: "given", value: d(o.from ?? "10-01") },
          to: o.to === undefined ? { mode: "open" } : { mode: "given", value: d(o.to) },
        },
      }),
  fields: Object.fromEntries(
    Object.entries(fields).map(([f, value]) => [
      f,
      { value, sources: [`S${op}${f}`], ...(o.explicit ? { explicit: true } : {}) },
    ]),
  ) as never,
  ...(o.ack ? { acknowledge: ["overwrite"] as const } : {}),
});

function run(schema: TableSchema, ops: Op[], sources: string[], pending: string[] = []) {
  const { table, steps } = judged(schema, ops, []);
  expect(steps).toHaveLength(ops.length);
  const kept = steps.map((x) => x.op);
  const isState = schema.kind === "state";
  const all = deletedContributions(kept, new Set([...pending, ...sources]), isState);
  const before = deletedContributions(kept, new Set(pending), isState);
  return deletionResult(
    table,
    steps.map((x) => x.judgement.record),
    all,
    before,
    itemsByRecords(
      new RowState(
        table,
        steps.map((x) => x.judgement.record),
      ),
    ),
    () => [],
  );
}

describe("outcome", () => {
  it("state table, a value gone back to an earlier one: resegmented; the stretch listed with what cuts it", () => {
    const r = run(
      STATE,
      [w(10, 0, { f2: "1" }), w(20, 10, { f2: "2" }, { from: "11-01", ack: true })],
      ["S20f2"],
    );
    expect(r.outcome).toBe("resegmented");
    expect(r.result.stretches).toEqual([
      {
        field: "f2",
        j: 0,
        value: "1",
        carried: [{ event: 11, target: "f2", k: 0 }],
        valid: [{ from: d("10-01"), to: null }],
        deps: [{ event: 11, target: "f2", k: 0 }],
      },
    ]);
    // The gap before 10-01 is cut by #11 (09 §5.9: the revokes leaving it and what cuts it).
    expect(r.result.gaps).toEqual({
      gaps: [{ from: null, to: d("10-01") }],
      deps: [{ event: 11, target: "f2", k: 0 }],
    });
  });

  it("event table, a value gone back to an earlier one: fields_reverted, j = 0, no interval", () => {
    const r = run(
      EVENT,
      [
        w(10, 0, { f2: "1" }, { state: false }),
        w(20, 10, { f2: "2" }, { state: false, ack: true }),
      ],
      ["S20f2"],
    );
    expect(r.outcome).toBe("fields_reverted");
    expect(r.result.stretches).toEqual([
      { field: "f2", j: 0, value: "1", carried: [{ event: 11, target: "f2", k: 0 }], deps: [] },
    ]);
    expect(r.result.gaps).toBeUndefined();
  });

  it.each([
    ["state", STATE, true],
    ["event", EVENT, false],
  ] as const)("%s table, the only write deleted: deleted", (_, schema, state) => {
    const r = run(schema, [w(10, 0, { f2: "1" }, { state })], ["S10f2"]);
    expect(r.outcome).toBe("deleted");
    expect(r.result.stretches).toEqual([]);
  });

  it.each([
    ["state", STATE, true],
    ["event", EVENT, false],
  ] as const)(
    "%s table, an optional field's only value deleted: kept_fields_cleared",
    (_, schema, state) => {
      const r = run(
        schema,
        [w(10, 0, { f2: "1" }, { state }), w(20, 10, { f3: "x" }, { state })],
        ["S20f3"],
      );
      expect(r.outcome).toBe("kept_fields_cleared");
      expect(r.result.stretches.map((x) => [x.field, x.value])).toEqual([["f3", null]]);
    },
  );

  it.each([
    ["state", STATE, true],
    ["event", EVENT, false],
  ] as const)(
    "%s table, the same value from another write: sources_changed",
    (_, schema, state) => {
      // #20 points at evidence for the same value: a corroboration; #10's deleted, #20 gives it.
      const r = run(
        schema,
        [w(10, 0, { f2: "1" }, { state }), w(20, 10, { f2: "1" }, { state, explicit: true })],
        ["S10f2"],
      );
      expect(r.outcome).toBe("sources_changed");
      expect(r.result.stretches.map((x) => [x.field, x.value, x.carried])).toEqual([
        ["f2", "1", [{ event: 21, target: "f2", k: 0 }]],
      ]);
    },
  );

  it("state table, the row exists only after the deletion: fields_reverted", () => {
    const r = run(
      STATE,
      [
        w(10, 0, { f2: "1" }),
        {
          kind: "revoke",
          op: 20,
          event: 21,
          seen: 10,
          valid: { from: { mode: "given", value: d("10-01") }, to: { mode: "open" } },
          validSources: ["R20"],
        },
      ],
      ["R20"],
    );
    expect(r.result.existedBefore).toBe(false);
    expect(r.result.existsAfter).toBe(true);
    expect(r.outcome).toBe("fields_reverted");
  });

  it("nothing of the row changes: not listed", () => {
    const r = run(STATE, [w(10, 0, { f2: "1" }), w(20, 10, { f3: "x" })], ["S99"]);
    expect(r.result.listed).toBe(false);
    expect(r.outcome).toBeUndefined();
  });
});

describe("listing", () => {
  it("the creating write deleted, the row kept by a later write: recreated, every field listed", () => {
    // Event table: #10 creates with f2; #20 writes f2 and f3. S10 deleted: #20 creates the row.
    const r = run(
      EVENT,
      [
        w(10, 0, { f2: "1" }, { state: false }),
        w(20, 10, { f2: "1", f3: "x" }, { state: false, explicit: true }),
      ],
      ["S10f2"],
    );
    expect(r.result.recreated).toEqual([
      { event: 11, created: false },
      { event: 21, created: true },
    ]);
    expect(r.result.stretches.map((x) => x.field)).toEqual(["f2", "f3"]);
  });

  it("a revoke with an interval deleted: the row listed, the stretches meeting it, the gaps after", () => {
    const r = run(
      STATE,
      [
        w(10, 0, { f2: "1" }),
        {
          kind: "revoke",
          op: 20,
          event: 21,
          seen: 10,
          valid: {
            from: { mode: "given", value: d("11-01") },
            to: { mode: "given", value: d("11-05") },
          },
          validSources: ["R20"],
        },
      ],
      ["R20"],
    );
    expect(r.result.listed).toBe(true);
    expect(r.result.stretches.map((x) => [x.field, x.valid])).toEqual([
      ["f2", [{ from: d("10-01"), to: null }]],
    ]);
    expect(r.result.gaps?.gaps).toEqual([{ from: null, to: d("10-01") }]);
  });

  it("a deletion still pending before: the state before is its replay", () => {
    // S20 already deleted by a pending deletion; this one deletes S10: the row goes from #10's
    // value (as before) to nothing.
    const r = run(
      STATE,
      [w(10, 0, { f2: "1" }), w(20, 10, { f2: "2" }, { from: "11-01", ack: true })],
      ["S10f2"],
      ["S20f2"],
    );
    expect(r.result.existedBefore).toBe(true);
    expect(r.outcome).toBe("deleted");
  });
});

describe("listing, one rule at a time (the same state before and after)", () => {
  // #10 f2 = 1 from 10-01; #20 f2 = 2 from 11-05: two stretches, nothing changes.
  const { table, steps } = judged(
    STATE,
    [w(10, 0, { f2: "1" }), w(20, 10, { f2: "2" }, { from: "11-05", ack: true })],
    [],
  );
  const state = steps.at(-1)?.state as RowState;
  const stretches = (r: ReturnType<typeof rowResult>) => r.stretches.map((x) => [x.field, x.valid]);

  it("nothing changed, nothing restated, nothing touched: not listed", () => {
    expect(rowResult(state, state, [], undefined).listed).toBe(false);
  });

  it("a stretch given by a restated item is listed, the others not", () => {
    const restated: Restatement[] = [
      {
        item: { event: 21, target: "f2", k: 0 },
        status: "applied",
        valid: [{ from: d("11-05"), to: null }],
        deps: [],
      },
    ];
    expect(stretches(rowResult(state, state, restated, undefined))).toEqual([
      ["f2", [{ from: d("11-05"), to: null }]],
    ]);
  });

  it("existence items touched: the stretches meeting their intervals are listed, with the gaps", () => {
    const r = rowResult(state, state, [], [{ from: d("10-02"), to: d("10-03") }]);
    expect(stretches(r)).toEqual([["f2", [{ from: d("10-01"), to: d("11-05") }]]]);
    expect(r.gaps?.gaps).toEqual([{ from: null, to: d("10-01") }]);
    void table;
  });
});

describe("a stretch's deps", () => {
  it("the carried item and what cuts it at each end", () => {
    // #10 1 from 10-01; #20 2 on [11-01, 11-05); #30 3 from 11-05. S20 deleted: #11 gives
    // [10-01, 11-05), cut at 11-05 by #31.
    const r = run(
      STATE,
      [
        w(10, 0, { f2: "1" }),
        w(20, 10, { f2: "2" }, { from: "11-01", to: "11-05", ack: true }),
        w(30, 20, { f2: "3" }, { from: "11-05", ack: true }),
      ],
      ["S20f2"],
    );
    expect(r.result.stretches.map((x) => [x.valid, x.deps])).toEqual([
      [
        [{ from: d("10-01"), to: d("11-05") }],
        [
          { event: 11, target: "f2", k: 0 },
          { event: 31, target: "f2", k: 0 },
        ],
      ],
    ]);
  });
});

describe("gaps", () => {
  it("a listed entity gives every gap after, resting on the revokes leaving them and what cuts them", () => {
    // #20 revokes [11-01, 11-05); #30 writes 2 from 11-10. S30 deleted: listed; the gap
    // [11-01, 11-05) rests on #21 and on #11 cutting it at both ends.
    const r = run(
      STATE,
      [
        w(10, 0, { f2: "1" }),
        {
          kind: "revoke",
          op: 20,
          event: 21,
          seen: 10,
          valid: {
            from: { mode: "given", value: d("11-01") },
            to: { mode: "given", value: d("11-05") },
          },
        },
        w(30, 20, { f2: "2" }, { from: "11-10", ack: true }),
      ],
      ["S30f2"],
    );
    expect(r.result.gaps?.gaps).toEqual([
      { from: null, to: d("10-01") },
      { from: d("11-01"), to: d("11-05") },
    ]);
    expect(r.result.gaps?.deps).toContainEqual({ event: 21, target: "existence", k: 0 });
    // The stretch from 11-05 is cut at its start by the gap #21 leaves.
    const after = r.result.stretches.find((x) => x.valid?.[0]?.from === d("11-05"));
    expect(after?.deps).toContainEqual({ event: 21, target: "existence", k: 0 });
  });
});

describe("a stretch cut where a required field has no value (09 §3.5: the fields deciding has a value)", () => {
  // f2 required. #10 f2=1 from 10-01; #15 f2=2 from 10-20; #20 f3=x from 10-05. S10 deleted: the
  // entity has no value before 10-20, where #16 starts; the f3 stretch now starts there.
  const ops = [
    w(10, 0, { f2: "1" }),
    w(15, 10, { f2: "2" }, { from: "10-20", ack: true }),
    w(20, 15, { f3: "x" }, { from: "10-05" }),
  ];

  it("its deps name the required field's giver at the boundary", () => {
    const r = run(STATE, ops, ["S10f2"]);
    const f3 = r.result.stretches.find((x) => x.field === "f3");
    expect(f3?.valid).toEqual([{ from: d("10-20"), to: null }]);
    expect(f3?.deps).toEqual(
      expect.arrayContaining([
        { event: 21, target: "f3", k: 0 },
        { event: 16, target: "f2", k: 0 },
      ]),
    );
  });

  it("so a later deletion of that giver clears the block", () => {
    const first = run(STATE, ops, ["S10f2"]);
    const second = run(STATE, ops, ["S15f2"], ["S10f2"]);
    const gone = new Set([
      ...deletedContributions(
        judged(STATE, ops, []).steps.map((x) => x.op),
        new Set(["S15f2"]),
        true,
      ),
      ...second.replay.restated.map((x) => `${x.item.event}/${x.item.target}`),
    ]);
    for (const b of first.result.stretches) {
      expect({
        f: b.field,
        cleared: b.deps.some((x) => gone.has(`${x.event}/${x.target}`)),
      }).toEqual({
        f: b.field,
        cleared: true,
      });
    }
  });

  it("an optional field's only write deleted: listed as none, resting on what makes the entity", () => {
    const r = run(
      STATE,
      [w(10, 0, { f2: "1" }), w(20, 10, { f3: "x" }, { from: "11-01" })],
      ["S20f3"],
    );
    expect(r.result.stretches).toEqual([
      {
        field: "f3",
        j: 0,
        value: null,
        carried: [],
        valid: [{ from: d("10-01"), to: null }],
        deps: [{ event: 11, target: "f2", k: 0 }],
      },
    ]);
  });
});

describe("a no_value write-back's stretch (09 §5.9 «Which to list»: class 2, deps name it)", () => {
  it("restated by the deletion: listed as none, its deps naming the write-back", () => {
    // #15 f3=y from 11-01; #20 f3=x from 10-01 to the next change; #30 undoes #20: a no_value
    // write-back on f3. S15f3 deleted: #20's interval runs on, and the write-back with it.
    const ops: Op[] = [
      w(10, 0, { f2: "1" }),
      w(15, 10, { f3: "y" }, { from: "11-01" }),
      {
        ...w(20, 15, { f3: "x" }),
        valid: { from: { mode: "given", value: d("10-01") }, to: { mode: "next_change" } },
      } as Op,
      { kind: "undo", op: 30, event: 31, target: 20, includeLater: false } as Op,
    ];
    const r = run(STATE, ops, ["S15f3"]);
    expect(r.replay.restated.map((x) => [x.item, x.content?.kind ?? "value"])).toContainEqual([
      { event: 31, target: "f3", k: 0 },
      "no_value",
    ]);
    const f3 = r.result.stretches.find((x) => x.field === "f3");
    expect(f3).toMatchObject({ value: null, carried: [], valid: [{ from: d("10-01"), to: null }] });
    expect(f3?.deps).toContainEqual({ event: 31, target: "f3", k: 0 });
  });

  it("a write-back's piece in a gap, before and after, given by nothing once it is dropped: listed, no stretch", () => {
    // #20 f2=2 on [11-01, 11-05); #30 f2=3 on [11-05, 11-11), having seen #20; #50 undoes #30:
    // "no value" written back on [11-05, 11-11), in a gap (f2 is required). S30f2 deleted: #50's
    // write-back is dropped, the piece given by nothing.
    const ops: Op[] = [
      w(20, 0, { f2: "2" }, { from: "11-01", to: "11-05", ack: true }),
      w(30, 20, { f2: "3" }, { from: "11-05", to: "11-11", ack: true }),
      {
        kind: "undo",
        op: 50,
        event: 51,
        target: 30,
        includeLater: false,
        seen: 31,
        acknowledge: ["overwrite"],
      } as Op,
    ];
    const r = run(STATE, ops, ["S30f2"]);
    expect(r.replay.restated.map((x) => [x.item.event, x.status])).toContainEqual([51, "dropped"]);
    expect(r.result.listed).toBe(true);
    expect(r.result.stretches.filter((x) => x.field === "f2" && x.value === null)).toEqual([]);
    expect(r.result.gaps?.gaps.length).toBeGreaterThan(0);
  });

  // #11 f2=9 from 10-01; #21 f2=1 on [11-01, 11-03); #31 f2=9 on the same days, having seen
  // version 0, opens a conflict; taking the previous writes back "no value" there (#34, as of op 0):
  // a gap of the entity. S1 deleted: #34 is restated (its deps change), still no value on
  // [11-01, 11-03), the same gap. In a replay from empty storage the write-back's interval block is
  // cleared and the gap is given only by this event's results (09 §5.9 «Which to list», rule 2).
  const gapByWriteBack = () => {
    const g = (from: string, to?: string) => ({
      valid: {
        from: { mode: "given", value: d(from) },
        to: to === undefined ? { mode: "open" } : { mode: "given", value: d(to) },
      },
    });
    const ops = [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        ...g("10-01"),
        fields: { f2: { value: "9", sources: ["S5"] } },
      },
      {
        kind: "write",
        op: 20,
        event: 21,
        seen: 10,
        ...g("11-01", "11-03"),
        fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
      },
      {
        kind: "write",
        op: 30,
        event: 31,
        seen: 0,
        ...g("11-01", "11-03"),
        fields: { f2: { value: "9", sources: ["S4"], explicit: false } },
      },
    ] as unknown as Op[];
    const { table, steps } = judged(STATE, ops, [
      { after: 13572986, pick: 0, kind: "previous", flag: 0, focus: false },
    ]);
    const records = steps.map((x) => x.judgement.record);
    const kept = steps.map((x) => x.op);
    const r = deletionResult(
      table,
      records,
      deletedContributions(kept, new Set(["S1"]), true),
      new Set(),
      itemsByRecords(new RowState(table, records)),
      () => [],
    );
    const wb = r.replay.restated.find((x) => x.content?.kind === "no_value");
    if (wb === undefined) throw new Error("the write-back is not restated as no_value");
    return { r, wb };
  };

  it("a no_value write-back restated, its piece a gap before and after: listed, with the gaps", () => {
    const { r, wb } = gapByWriteBack();
    expect(wb.item).toMatchObject({ target: "f2", k: 0 });
    expect(r.result.listed).toBe(true);
    expect(r.result.stretches).toEqual([]);
    expect(r.result.gaps?.gaps).toEqual([
      { from: null, to: d("10-01") },
      { from: d("11-01"), to: d("11-03") },
    ]);
  });

  it("the same gap, its giver not restated: not listed (nor for another item restated that gives nothing there)", () => {
    const { r, wb } = gapByWriteBack();
    const same = r.replay.state;
    // Nothing restated: the gap is as it was, given by an item whose block is not cleared.
    expect(rowResult(same, same, [], undefined).listed).toBe(false);
    // Restated, an item that gives no piece of the gap (the stale write, still a candidate).
    const other = {
      ...wb,
      item: { event: 31, target: "f2", k: 0 },
      status: "candidate",
    } as Restatement;
    expect(rowResult(same, same, [other], undefined).listed).toBe(false);
    // Restated, the gap's giver: listed.
    expect(rowResult(same, same, [wb], undefined).listed).toBe(true);
  });

  it('a no_value write-back restated on a field that does not decide "has a value", in a gap: not listed', () => {
    // f2 (required) to 11-03, then 2 on [11-03, 11-11) by #15; #20 gives f3 (optional) on
    // [11-05, 11-09) and #30 undoes it: a no_value write-back on f3 there; #40 undoes #15: a
    // no_value write-back on f2, a gap from 11-03. The f3 write-back restated, the f2 one not: not
    // listed, since in a gap apply keeps no_value cells only for the fields that decide "has a
    // value" (09 §5.9 «Which to list»), and f2's giver there is not restated.
    const undo = (op: number, seen: number, target: number) =>
      ({
        kind: "undo",
        op,
        event: op + 1,
        seen,
        target,
        includeLater: false,
        acknowledge: ["overwrite"],
      }) as Op;
    const ops: Op[] = [
      w(10, 0, { f2: "1" }, { to: "11-03" }),
      w(15, 11, { f2: "2" }, { from: "11-03", to: "11-11", ack: true }),
      w(20, 16, { f3: "x" }, { from: "11-05", to: "11-09" }),
      undo(30, 21, 20),
      undo(40, 31, 15),
    ];
    const { table, steps } = judged(STATE, ops, []);
    expect(steps).toHaveLength(ops.length);
    const state = new RowState(
      table,
      steps.map((x) => x.judgement.record),
    );
    const wb = state.items.find((x) => x.event === 31 && x.target === "f3");
    expect([wb?.status, wb?.content.kind]).toEqual(["applied", "no_value"]);
    const restated = {
      item: { event: 31, target: "f3", k: wb?.k ?? 0 },
      status: "applied",
      valid: wb?.valid ?? [],
      deps: [],
      content: { kind: "no_value" },
    } as Restatement;
    expect(rowResult(state, state, [restated], undefined).listed).toBe(false);
  });

  it("an entity there neither before nor after, the no_value write-back giving it changed: listed", () => {
    // #10 gives f2 (required) and a pending deletion takes it: no value anywhere, the entity does
    // not exist. #30 undoes #20 and #50 undoes #40, each writing back "no value" from 11-01.
    // S40f2 deleted as well: #50's write-back is dropped and #30's gives the piece instead.
    const ops: Op[] = [
      w(10, 0, { f2: "1" }, { from: "11-01" }),
      w(20, 10, { f2: "2" }, { from: "11-01", ack: true }),
      { kind: "undo", op: 30, event: 31, target: 20, includeLater: false } as Op,
      w(40, 31, { f2: "3" }, { from: "11-01", ack: true }),
      { kind: "undo", op: 50, event: 51, target: 40, includeLater: false } as Op,
    ];
    const r = run(STATE, ops, ["S40f2"], ["S10f2"]);
    expect([r.result.existedBefore, r.result.existsAfter]).toEqual([false, false]);
    expect(r.replay.restated.map((x) => [x.item.event, x.status])).toContainEqual([51, "dropped"]);
    expect(r.result.listed).toBe(true);
  });

  it("an entity there neither before nor after, no giver changed: not listed", () => {
    // As above, and #60, having seen #10 only: a candidate, giving nothing. Its words deleted:
    // no piece's giver changes.
    const ops: Op[] = [
      w(10, 0, { f2: "1" }, { from: "11-01" }),
      w(20, 10, { f2: "2" }, { from: "11-01", ack: true }),
      { kind: "undo", op: 30, event: 31, target: 20, includeLater: false } as Op,
      w(40, 31, { f2: "3" }, { from: "11-01", ack: true }),
      { kind: "undo", op: 50, event: 51, target: 40, includeLater: false } as Op,
      w(60, 10, { f2: "6" }, { from: "11-01" }),
    ];
    // The blocks last given as the log has them once S10f2's deletion is confirmed: its event
    // restates the write-backs #31 and #51 (their deps change). This deletion, after it, finds them
    // as that event gave them, and restates nothing.
    const { table, steps } = judged(STATE, ops, []);
    const records = steps.map((x) => x.judgement.record);
    const kept = steps.map((x) => x.op);
    const latest = givenByRecords(records);
    const first = run(STATE, ops, ["S10f2"]);
    expect(first.replay.restated.map((x) => x.item.event)).toEqual([31, 51]);
    for (const x of first.replay.restated) {
      const k = `${x.item.event}/${x.item.target}`;
      latest.set(
        k,
        (latest.get(k) ?? []).map((b) =>
          b.k === x.item.k
            ? {
                k: x.item.k,
                status: x.status,
                valid: x.valid ?? [],
                deps: x.deps,
                ...(x.content !== undefined ? { content: x.content } : {}),
                restatement: true as const,
              }
            : b,
        ),
      );
    }
    const r = deletionResult(
      table,
      records,
      deletedContributions(kept, new Set(["S10f2", "S60f2"]), true),
      deletedContributions(kept, new Set(["S10f2"]), true),
      itemsByRecords(new RowState(table, records)),
      () => [],
      latest,
    );
    expect(r.replay.restated).toEqual([]);
    expect([r.result.existedBefore, r.result.existsAfter]).toEqual([false, false]);
    expect(r.result.listed).toBe(false);
  });

  it("a field item coming into effect under a revoke, every field's giver the same: listed", () => {
    // #30 (a candidate: it had not seen #20) is in effect once #20's words are deleted, on
    // [11-03, 11-07), all under #70's revoke: every field there is given by the revoke before and
    // after, but apply keeps the revoked existence cell only over a field item in effect, and it
    // now reaches back to 11-03 (09 §5.9 «Which to list», state tables).
    const ops: Op[] = [
      w(10, 0, { f2: "1", f3: "a" }, { from: "11-05", ack: true }),
      w(20, 10, { f3: "b" }, { from: "11-05", to: "11-09" }),
      w(30, 10, { f3: "c" }, { from: "11-03", to: "11-07" }),
      {
        kind: "revoke",
        op: 70,
        event: 71,
        seen: 20,
        valid: {
          from: { mode: "given", value: d("11-03") },
          to: { mode: "given", value: d("11-11") },
        },
        validSources: ["S70"],
      } as Op,
    ];
    const r = run(STATE, ops, ["S20f3"]);
    expect(r.replay.restated.map((x) => [x.item.event, x.status])).toEqual([[31, "applied"]]);
    expect(r.result.stretches).toEqual([]);
    expect(r.result.listed).toBe(true);
  });

  it("a no_value cell appearing where the giver of every field stays the same: listed", () => {
    // Two required fields. #10 gives f2 (A) and f3 (B) on [11-01, 11-10); #20 gives f2 again and
    // #30 undoes it, writing #10's f2 back. A pending deletion takes B: no value there, the
    // write-back giving f2 its carried value. This deletion takes A: the write-back is restated
    // as no_value, and apply keeps a no_value cell for f2 where there was none, while each field's
    // giver is the same (f2's #30, f3's none).
    const R2: TableSchema = { kind: "state", required: ["f2", "f3"] } as TableSchema;
    const valid = {
      from: { mode: "given", value: d("11-01") },
      to: { mode: "given", value: d("11-10") },
    };
    const ops: Op[] = [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        valid,
        validSources: ["V"],
        fields: { f2: { value: "1", sources: ["A"] }, f3: { value: "a", sources: ["B"] } },
        acknowledge: ["overwrite"],
      } as Op,
      {
        kind: "write",
        op: 20,
        event: 21,
        seen: 10,
        valid,
        validSources: ["V2"],
        fields: { f2: { value: "2", sources: ["X"], explicit: true } },
        acknowledge: ["overwrite"],
      } as Op,
      {
        kind: "undo",
        op: 30,
        event: 31,
        seen: 21,
        target: 20,
        includeLater: false,
        acknowledge: ["overwrite"],
      } as Op,
    ];
    const r = run(R2, ops, ["A"], ["B"]);
    expect(r.replay.restated.map((x) => [x.item.event, x.item.target, x.content?.kind])).toEqual([
      [31, "f2", "no_value"],
    ]);
    expect(r.result.stretches).toEqual([]);
    expect(r.result.listed).toBe(true);
  });

  it("an entity there neither before nor after, a field's giver gone: listed", () => {
    // #10 gives f2 (required) and a pending deletion takes it: no value anywhere. This deletion
    // takes #20, the only giver of f3 on [11-07, 11-09). Apply stores no cell for f3 there, but the
    // field's giver changed (09 §5.9 «Which to list»: the exemption for a row there neither before nor
    // after is an event or timeless table's only).
    const ops: Op[] = [
      w(10, 0, { f2: "1" }, { ack: true }),
      w(20, 10, { f3: "3" }, { from: "11-07", to: "11-09" }),
    ];
    const r = run(STATE, ops, ["S20f3"], ["S10f2"]);
    expect([r.result.existedBefore, r.result.existsAfter]).toEqual([false, false]);
    expect(r.replay.restated).toEqual([]);
    expect(r.result.listed).toBe(true);
  });

  it("an entity revoked all along, a write-back that only registers restated: listed", () => {
    // #20 revokes the entity everywhere; #50 writes f2 on [11-03, 11-09) and #53 undoes it, a
    // write-back that only registers. S3, the words of #50 and #60, deleted: the write-back is
    // restated as dropped. Apply's cells stay the same, but such a restatement lists the entity
    // (09 §5.9 «Which to list»: an uncovered write-back restated).
    const ops: Op[] = [
      w(10, 0, { f2: "1" }, { ack: true }),
      { kind: "revoke", op: 20, event: 21, seen: 10 } as Op,
      { kind: "revoke", op: 30, event: 31, seen: 10 } as Op,
      {
        kind: "write",
        op: 50,
        event: 51,
        valid: {
          from: { mode: "given", value: d("11-03") },
          to: { mode: "given", value: d("11-09") },
        },
        fields: { f2: { value: "2", sources: ["S3", "S6"], explicit: true } },
        acknowledge: ["overwrite"],
      } as Op,
      {
        kind: "undo",
        op: 53,
        event: 54,
        target: 50,
        includeLater: false,
        seen: 52,
        acknowledge: ["overwrite"],
      } as Op,
      {
        kind: "write",
        op: 60,
        event: 61,
        seen: 20,
        valid: {
          from: { mode: "given", value: d("11-07") },
          to: { mode: "given", value: d("11-09") },
        },
        fields: { f2: { value: "9", sources: ["S3"], explicit: true } },
      } as Op,
    ];
    const r = run(STATE, ops, ["S3"]);
    expect([r.result.existedBefore, r.result.existsAfter]).toEqual([false, false]);
    expect(r.before.items.find((x) => x.event === 54)?.content.kind).toBe("uncovered");
    expect(r.replay.restated.map((x) => [x.item.event, x.status])).toEqual([[54, "dropped"]]);
    expect(r.result.listed).toBe(true);
  });

  it("the same state before and after, the write-back only restated: listed", () => {
    const { table, steps } = judged(
      STATE,
      [
        w(10, 0, { f2: "1" }),
        w(20, 10, { f3: "x" }),
        { kind: "undo", op: 30, event: 31, target: 20, includeLater: false } as Op,
      ],
      [],
    );
    const state = new RowState(
      table,
      steps.map((x) => x.judgement.record),
    );
    const wb = state.items.find((x) => x.event === 31);
    expect(wb?.content.kind).toBe("no_value");
    const restated = [
      {
        item: { event: 31, target: wb?.target, k: wb?.k },
        status: "applied",
        valid: wb?.valid,
        deps: [],
        content: { kind: "no_value" },
      },
    ] as unknown as Restatement[];
    const res = rowResult(state, state, restated, undefined);
    expect(res.listed).toBe(true);
    expect(res.stretches.map((x) => [x.field, x.value, x.deps])).toContainEqual([
      "f3",
      null,
      expect.arrayContaining([{ event: 31, target: "f3", k: 0 }]),
    ]);
  });
});

describe("a deletion still pending before this one (the state before is its replay)", () => {
  it("the same source pending and deleted again: nothing new, not listed", () => {
    const ops = [
      w(10, 0, { f2: "1" }),
      w(20, 10, { f2: "2" }, { from: "11-01", ack: true }),
      w(30, 20, { f2: "3" }, { from: "11-10", ack: true }),
    ];
    const r = run(STATE, ops, ["S30f2"], ["S30f2"]);
    expect(r.result.listed).toBe(false);
    expect(r.outcome).toBeUndefined();
    // Against the records as written, the same deletion lists the row.
    expect(run(STATE, ops, ["S30f2"]).result.listed).toBe(true);
  });

  it("a revoke's interval source pending and deleted again: its existence item not touched again", () => {
    const rv = {
      kind: "revoke",
      op: 20,
      event: 21,
      seen: 10,
      valid: {
        from: { mode: "given", value: d("11-01") },
        to: { mode: "given", value: d("11-05") },
      },
      validSources: ["R20"],
    } as Op;
    const ops = [w(10, 0, { f2: "1" }), rv];
    const r = run(STATE, ops, ["R20"], ["R20"]);
    expect(r.result.listed).toBe(false);
    expect(run(STATE, ops, ["R20"]).result.listed).toBe(true);
  });
});

describe("a stretch's deps at its ends, by the definition (09 §3.5)", () => {
  it("a covered contribution with an end there counts", () => {
    // #10 f2=1 from 10-01; #20 f2=2 on [11-01, 11-10); #30 f2=3 on the same stretch, over #20.
    // #30's stretch, listed by a restatement of it: at both ends #20 ends too, covered.
    const { table, steps } = judged(
      STATE,
      [
        w(10, 0, { f2: "1" }),
        w(20, 10, { f2: "2" }, { from: "11-01", to: "11-10", ack: true }),
        w(30, 20, { f2: "3" }, { from: "11-01", to: "11-10", ack: true }),
      ],
      [],
    );
    const state = new RowState(
      table,
      steps.map((x) => x.judgement.record),
    );
    const it30 = state.items.find((x) => x.event === 31);
    const restated = [
      {
        item: { event: 31, target: "f2", k: it30?.k },
        status: "applied",
        valid: it30?.valid,
        deps: [],
      },
    ] as unknown as Restatement[];
    const s = rowResult(state, state, restated, undefined).stretches.find(
      (x) => x.valid?.[0]?.from === d("11-01"),
    );
    expect(s?.carried).toEqual([{ event: 31, target: "f2", k: 0 }]);
    expect(s?.deps).toContainEqual({ event: 21, target: "f2", k: 0 });
  });

  it("an existence item with an end there counts, covered or not", () => {
    // #10 f2=1 from 10-01; #20 revokes [11-01, 11-05); #30, having seen #20, fills the hole and
    // runs on: f2=3 from 11-01. #10's stretch ends at 11-01, where #30 starts and #20 starts too.
    const { table, steps } = judged(
      STATE,
      [
        w(10, 0, { f2: "1" }),
        {
          kind: "revoke",
          op: 20,
          event: 21,
          seen: 10,
          valid: {
            from: { mode: "given", value: d("11-01") },
            to: { mode: "given", value: d("11-05") },
          },
        } as Op,
        w(30, 20, { f2: "3" }, { from: "11-01", ack: true }),
      ],
      [],
    );
    expect(steps).toHaveLength(3);
    const state = new RowState(
      table,
      steps.map((x) => x.judgement.record),
    );
    const it10 = state.items.find((x) => x.event === 11);
    const restated = [
      {
        item: { event: 11, target: "f2", k: it10?.k },
        status: "applied",
        valid: it10?.valid,
        deps: [],
      },
    ] as unknown as Restatement[];
    const s = rowResult(state, state, restated, undefined).stretches.find(
      (x) => x.carried[0]?.event === 11,
    );
    expect(s?.valid).toEqual([{ from: d("10-01"), to: d("11-01") }]);
    expect(s?.deps).toContainEqual({ event: 21, target: "existence", k: 0 });
  });

  it("a no_value write-back's stretch names it, also where neither of its ends is the write-back's", () => {
    // #20 f3=x from 10-01; #30 undoes it: a no_value write-back on f3 from 10-01 on. #40 f3=y on
    // [10-01, 10-05), #50 f3=z from 11-01: the write-back shows on [10-05, 11-01) only.
    const { table, steps } = judged(
      STATE,
      [
        w(10, 0, { f2: "1" }),
        w(20, 10, { f3: "x" }),
        { kind: "undo", op: 30, event: 31, target: 20, includeLater: false } as Op,
        w(40, 31, { f3: "y" }, { to: "10-05", ack: true }),
        w(50, 41, { f3: "z" }, { from: "11-01", ack: true }),
      ],
      [],
    );
    expect(steps).toHaveLength(5);
    const state = new RowState(
      table,
      steps.map((x) => x.judgement.record),
    );
    const wb = state.items.find((x) => x.event === 31);
    expect(wb?.content.kind).toBe("no_value");
    const restated = [
      {
        item: { event: 31, target: "f3", k: wb?.k },
        status: "applied",
        valid: wb?.valid,
        deps: [],
        content: { kind: "no_value" },
      },
    ] as unknown as Restatement[];
    const s = rowResult(state, state, restated, undefined).stretches.find((x) => x.field === "f3");
    expect(s).toMatchObject({
      value: null,
      carried: [],
      valid: [{ from: d("10-05"), to: d("11-01") }],
    });
    expect(s?.deps).toContainEqual({ event: 31, target: "f3", k: 0 });
  });
});

describe("a stretch's deps at its ends, besides what ends there (09 §3.5)", () => {
  it("what gives the stretch next to it, with no end of its own there", () => {
    // #21 lies over #11, which goes on on both sides of it; #31, inside #21, is deleted.
    const r = run(
      STATE,
      [
        w(10, 0, { f2: "1" }),
        w(20, 10, { f2: "2" }, { from: "11-01", to: "11-20", ack: true }),
        w(30, 20, { f2: "3" }, { from: "11-05", to: "11-10", ack: true }),
      ],
      ["S30f2"],
    );
    const x = r.result.stretches.find((y) => y.value === "2");
    expect(x?.valid).toEqual([{ from: d("11-01"), to: d("11-20") }]);
    expect(x?.deps).toContainEqual({ event: 11, target: "f2", k: 0 });
  });

  it("where no field is required, an item on a field a schema switch dropped since", () => {
    // The entity begins on the day of #11, on f3, which the table no longer has.
    const { table, steps } = judged(
      { ...STATE, required: [] },
      [w(10, 0, { f3: "1" }, { to: "11-01" }), w(20, 10, { f2: "2" }, { from: "11-10" })],
      [],
    );
    const records = steps.map((x) => x.judgement.record);
    const now = { ...table, fields: table.fields.filter((f) => f !== "f3") };
    expect(now.valued).toEqual([]);
    const state = new RowState(now, records);
    const x = rowResult(state, state, [], [{ from: null, to: null }]);
    expect(x.gaps?.gaps).toContainEqual({ from: null, to: d("10-01") });
    expect(x.gaps?.deps).toContainEqual({ event: 11, target: "f3", k: 0 });
  });
});

it("an entry's end is followed to the write that stated the day (09 §5.8)", () => {
  // #21 gives no end and stops at 10-20, where #11 begins: the day is #11's.
  const { table, steps } = judged(
    STATE,
    [
      w(10, 0, { f2: "1" }, { from: "10-20" }),
      {
        ...w(20, 10, { f2: "2" }),
        valid: { from: { mode: "given", value: d("10-10") }, to: { mode: "next_change" } },
      } as Op,
    ],
    [],
  );
  const records = steps.map((x) => x.judgement.record);
  const state = new RowState(table, records);
  const own = state.items.filter((x) => x.event === 21 && x.target === "f2");
  const valid = { from: d("10-10"), to: d("10-20") };
  expect(own.map((x) => x.valid)).toEqual([[valid]]);
  const events = (xs: readonly ItemRef[]) => [...new Set(xs.map((x) => x.event))].sort();
  // What a revoke or an undo would remove, and what a write awaiting confirmation would overwrite.
  const at = { upTo: 20 as never };
  const removed = { field: "f2" as never, valid, op: 20 as never, gap: false };
  expect(events(endSources(state, at, removed, null))).toEqual([11, 21]);
  expect(events(proposalEndSources(state, { field: "f2" as never, valid }, own))).toEqual([11, 21]);
});

it("an item's own end is followed to the write that stated the day (09 §3.5)", () => {
  // #31 gives no end and stops at 11-10, where #21 begins; the entry shows what was there as of
  // #11, which neither #21 nor its day is part of.
  const { table, steps } = judged(
    STATE,
    [
      w(10, 0, { f2: "1" }),
      w(20, 10, { f2: "2" }, { from: "11-10" }),
      {
        ...w(30, 20, { f2: "3" }),
        valid: { from: { mode: "given", value: d("11-01") }, to: { mode: "next_change" } },
      } as Op,
    ],
    [],
  );
  const records = steps.map((x) => x.judgement.record);
  const state = new RowState(table, records);
  const own = { event: 31, target: "f2", k: 0 } as ItemRef;
  const scope = scopeOf(state, [own]);
  expect(scope).toEqual([{ from: d("11-01"), to: d("11-10") }]);
  const unit = { fields: ["f2" as never] };
  const [entry, ...rest] = unitEntries(state, unit, scope, { upTo: 10 as never }, [own]);
  expect(rest).toEqual([]);
  expect(entry?.deps.map((x) => x.event).sort()).toEqual([11, 21, 31]);
});

it("a candidate's own end is followed to what gave the row its value there (09 §5.8)", () => {
  // On the version #31 saw the row has a value from 11-10 on, by #11 on f3: #31, giving no end,
  // stops there. #21 has given it one from 11-05 since, so nothing on f2 has that day any more.
  const { table, steps } = judged(
    { ...STATE, required: [] },
    [
      w(10, 0, { f3: "a" }, { from: "11-10" }),
      w(20, 10, { f2: "2" }, { from: "11-05" }),
      {
        ...w(30, 10, { f2: "3" }),
        valid: { from: { mode: "given", value: d("11-01") }, to: { mode: "next_change" } },
      } as Op,
    ],
    [],
  );
  const records = steps.map((x) => x.judgement.record);
  const state = new RowState(table, records);
  const own = { event: 31, target: "f2", k: 0 } as ItemRef;
  expect(scopeOf(state, [own])).toEqual([{ from: d("11-01"), to: d("11-10") }]);
  const entry = candidateImpact(state, [own], { upTo: 20 as never }).find(
    (x) => x.kind === "overwritten_segment" && x.valid?.to === d("11-10"),
  );
  expect(entry?.deps.map((x) => x.event).sort()).toEqual([11, 21, 31]);
});

describe("a stretch that becomes a gap, every field's stretches as they were", () => {
  // #10 f2=1, f3=a from 10-01; #20 revokes [11-01, 11-07); #30 (seen #10) writes f2=2 there: a
  // candidate (it met the revoke); #40 (seen #20) writes f2=1 from 11-01 to the next change,
  // filling the gap. Deleting S30 and S40 leaves [11-01, 11-07) a gap again: no field's stretch
  // changed where there still is one, but the entity differs, so it is listed and the gap given
  // with `existence` (09 §5.9 «Which to list»).
  const ops: Op[] = [
    w(10, 0, { f2: "1", f3: "a" }),
    {
      kind: "revoke",
      op: 20,
      event: 21,
      seen: 10,
      valid: {
        from: { mode: "given", value: d("11-01") },
        to: { mode: "given", value: d("11-07") },
      },
    } as Op,
    w(30, 10, { f2: "2" }, { from: "11-01", to: "11-07" }),
    {
      ...w(40, 20, { f2: "1" }, { from: "11-01", ack: true }),
      valid: { from: { mode: "given", value: d("11-01") }, to: { mode: "next_change" } },
    } as Op,
  ];
  it("listed, with the gap", () => {
    const r = run(STATE, ops, ["S30f2", "S40f2"]);
    expect(r.result.listed).toBe(true);
    expect(r.result.gaps?.gaps).toContainEqual({ from: d("11-01"), to: d("11-07") });
    expect(r.outcome).toBe("resegmented");
  });
});
