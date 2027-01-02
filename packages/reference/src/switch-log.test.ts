// A schema switch inside a log with deletions (03-deletion «Replay rules», "Across a schema switch"):
// one case for each rule. Fictional data.

import type { BizPoint, FieldId, FieldValue } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { evaluateLog } from "./evaluate.ts";
import type { Evaluation, LogEntry, SwitchOp, TableSchema, WriteOp } from "./model.ts";
import { type Conversion, switchEvaluation } from "./switch.ts";

const EVENT: TableSchema = { kind: "event", required: ["f1"] };
const STATE: TableSchema = { kind: "state", required: ["f1"] };
const kg = (value: string) => ({ value, unit: "kg" }) as FieldValue;
const g = (value: string) => ({ value, unit: "g" }) as FieldValue;
const KG_TO_G: Conversion = {
  kind: "number",
  from: { unit: "kg", factor: "1000", scale: 6, rounding: "half_up" },
  to: { unit: "g", factor: "1", scale: 6, rounding: "half_up" },
};
const ONE_PLACE: Conversion = {
  kind: "number",
  from: { scale: 2, rounding: "half_up" },
  to: { scale: 1, rounding: "half_up" },
};

function put(
  op: number,
  fields: Record<string, FieldValue>,
  o: Partial<WriteOp> & { from?: string } = {},
): WriteOp {
  const { from, ...rest } = o;
  return {
    kind: "write",
    op,
    event: op,
    ...(from !== undefined
      ? {
          valid: {
            from: { mode: "given", value: `2026-${from}` as BizPoint },
            to: { mode: "next_change" },
          },
        }
      : {}),
    fields: Object.fromEntries(
      Object.entries(fields).map(([k, value]) => [
        k,
        { value, sources: [`S${op}`], explicit: true },
      ]),
    ),
    ...rest,
  } as WriteOp;
}
const change = (
  op: number,
  schema: TableSchema,
  conversions: SwitchOp["conversions"],
  closes: readonly string[] = [],
): SwitchOp => ({
  kind: "switch",
  op,
  event: op,
  schema,
  ...(conversions !== undefined ? { conversions } : {}),
  closes: closes as FieldId[],
});
const del = (op: number, ...sources: string[]): LogEntry => ({
  kind: "deletion",
  op,
  id: `d${op}`,
  sources,
});
const cancel = (op: number, of: number): LogEntry => ({ kind: "cancel", op, id: `d${of}` });
const shown = (ev: Evaluation) =>
  ev.exists
    ? Object.fromEntries(
        Object.entries(ev.fields).map(([f, segs]) => [
          f,
          (segs ?? []).map((s) => [s.valid.map((x) => x.from?.slice(5) ?? "").join(), s.value]),
        ]),
      )
    : "none";
const status = (ev: Evaluation) =>
  ev.items.map((x) => `${x.event}/${x.target} ${x.status}${x.closed ? " closed" : ""}`);

describe("a deletion by source across a schema switch", () => {
  for (const [kind, schema, from] of [
    ["event", EVENT, [undefined, undefined, undefined]],
    ["state", STATE, ["10-01", "10-01", "10-01"]],
  ] as const) {
    const at = (i: number) => (from[i] === undefined ? {} : { from: from[i] });

    it(`${kind}: the earlier value shows converted, and a cancellation puts the later one back`, () => {
      const log: LogEntry[] = [
        put(1, { f1: kg("6") }, at(0)),
        put(2, { f1: kg("5") }, at(1)),
        change(3, schema, { f1: KG_TO_G }),
        del(4, "S2"),
        cancel(5, 4),
      ];
      const { steps } = evaluateLog(schema, log);
      const f1 = (i: number) => steps[i]?.state.fields["f1" as FieldId]?.[0]?.value;
      expect([f1(2), f1(3), f1(4)]).toEqual([g("5000"), g("6000"), g("5000")]);
    });

    it(`${kind}: judged on the values as written, not on those equal once converted`, () => {
      const log: LogEntry[] = [
        put(1, { f1: "1.24" }, at(0)),
        put(2, { f1: "1.21" }, at(1)),
        put(3, { f1: "1.21" }, at(2)),
        change(4, schema, { f1: ONE_PLACE }),
      ];
      expect(status(evaluateLog(schema, log).final)).toContain("3/f1 corroborated");
      const after = evaluateLog(schema, [...log, del(5, "S2")]).final;
      expect(status(after).filter((x) => x.startsWith("3/"))).toEqual(["3/f1 applied"]);
      // As had S2 never been written.
      const never = evaluateLog(
        schema,
        log.filter((x) => x.op !== 2),
      ).final;
      expect(status(after)).toEqual(status(never));
      expect(shown(after)).toEqual(shown(never));
    });

    it(`${kind}: what is written after the switch is judged on the converted values`, () => {
      const log: LogEntry[] = [
        put(1, { f1: kg("6") }, at(0)),
        put(2, { f1: kg("5") }, at(1)),
        change(3, schema, { f1: KG_TO_G }),
        put(4, { f1: g("6000") }, at(2)),
        del(5, "S2"),
      ];
      expect(status(evaluateLog(schema, log).final)).toContain("4/f1 corroborated");
    });

    it(`${kind}: a removed field has no value, and its items still count for existence`, () => {
      const none: TableSchema = { ...schema, required: [] };
      const log: LogEntry[] = [
        put(1, { f1: "a", f2: "x" }, at(0)),
        put(2, { f2: "y" }, at(1)),
        change(3, none, { f2: { kind: "drop" } }, ["f2"]),
      ];
      const one = evaluateLog(none, [...log, del(4, "S1")]).final;
      expect(one.exists).toBe(true);
      expect(Object.keys(one.fields)).toEqual(["f1"]);
      expect(evaluateLog(none, [...log, del(4, "S1", "S2")]).final.exists).toBe(false);
    });

    it.each([
      ["grouped when written, alone when the other is removed", true, "3/f2 candidate"],
      ["alone when written, grouped when the other is removed", false, "3/f2 applied"],
    ] as const)(`${kind}: a candidate on a field %s`, (_, grouped, then) => {
      const none: TableSchema = { ...schema, required: [] };
      const both: TableSchema = { ...none, groups: [["f2", "f3"] as FieldId[]] };
      const [was, since] = grouped ? [both, none] : [none, both];
      const log: LogEntry[] = [
        put(1, { f2: "x", f3: "a" }, at(0)),
        put(2, { f2: "y" }, { ...at(1), seen: 1 }),
        put(3, { f2: "z" }, { ...at(2), seen: 1 }),
        change(4, since, {}),
        change(5, none, { f3: { kind: "drop" } }, ["f3"]),
      ];
      expect(status(evaluateLog(was, log).final)).toContain(
        grouped ? "3/f2 candidate closed" : "3/f2 candidate",
      );
      const after = evaluateLog(was, [...log, del(6, "S2")]).final;
      expect(status(after).find((x) => x.startsWith("3/f2"))).toContain(then);
    });

    it(`${kind}: a candidate whose item was closed before the switch was not superseded by it`, () => {
      const none: TableSchema = { ...schema, required: [] };
      const both: TableSchema = { ...none, groups: [["f2", "f3"] as FieldId[]] };
      const log = (superseded?: SwitchOp["superseded"]): LogEntry[] => [
        put(1, { f2: "honey", f3: "a" }, at(0)),
        put(2, { f2: "mint" }, { ...at(1), seen: 1 }),
        put(3, { f2: "jam" }, { ...at(2), seen: 1 }),
        put(4, { f2: "jelly" }, { ...at(2), seen: 3 }),
        {
          ...change(5, none, { f3: { kind: "drop" } }, ["f3"]),
          ...(superseded !== undefined ? { superseded } : {}),
        },
      ];
      const reads = (x: LogEntry[], ...gone: string[]) =>
        evaluateLog(both, [...x, del(6, ...gone)]).final.fields["f2" as FieldId]?.at(-1)?.value;
      expect(reads(log([]), "S2", "S4")).toBe("jam");
      expect(reads(log(), "S2", "S4")).toBe("honey");
      // Pending at the switch in the replay: superseded there, the item it had closed or not.
      expect(reads(log([]), "S4")).toBe("mint");
      // Taken back later, what was written before it reads.
      const undone = [...log([]), { kind: "undo", op: 5.5, event: 5.5, target: 4 } as LogEntry];
      expect(reads(undone, "S2")).toBe("jam");
    });

    it(`${kind}: an undo after a field was removed gives that field nothing back`, () => {
      const none: TableSchema = { ...schema, required: [] };
      const log: LogEntry[] = [
        put(1, { f1: "a", f2: "x" }, at(0)),
        put(2, { f1: "b", f2: "y" }, at(1)),
        change(3, none, { f2: { kind: "drop" } }, ["f2"]),
        { kind: "undo", op: 4, event: 4, target: 2 } as LogEntry,
      ];
      const undone = evaluateLog(none, log).final;
      expect(status(undone).filter((x) => x.startsWith("4/"))).toEqual(["4/f1 applied"]);
      expect(undone.fields["f1" as FieldId]?.[0]?.value).toBe("a");
    });

    it(`${kind}: a write of a removed field is no change a later revoke meets`, () => {
      const log = (conversions: Record<string, Conversion>): LogEntry[] => [
        put(1, { f1: "a" }, at(0)),
        put(2, { f2: "x" }, at(1)),
        change(3, schema, conversions, ["f2"]),
        { kind: "revoke", op: 4, event: 4, seen: 1 } as LogEntry,
      ];
      expect(status(evaluateLog(schema, log({})).final)).toContain("4/existence candidate");
      expect(status(evaluateLog(schema, log({ f2: { kind: "drop" } })).final)).toContain(
        "4/existence applied",
      );
    });

    it(`${kind}: a candidate the switch closed stays closed; one on a unit stays open, converted`, () => {
      const log = (closes: string[]): LogEntry[] => [
        put(1, { f1: kg("6") }, at(0)),
        put(2, { f1: kg("5") }, at(1)),
        put(3, { f1: kg("4") }, { ...at(2), seen: 1 }),
        change(4, schema, { f1: KG_TO_G }, closes),
        del(5, "S2"),
      ];
      const closed = evaluateLog(schema, log(["f1"])).final;
      expect(status(closed)).toContain("3/f1 candidate closed");
      expect(closed.fields["f1" as FieldId]?.[0]?.value).toEqual(g("6000"));
      const open = evaluateLog(schema, log([])).final;
      expect(status(open)).toContain("3/f1 applied");
      expect(open.fields["f1" as FieldId]?.[0]?.value).toEqual(g("4000"));
    });

    it(`${kind}: a candidate from before the switch is taken with its converted value`, () => {
      const log: LogEntry[] = [
        put(1, { f1: kg("6") }, at(0)),
        put(2, { f1: kg("5") }, at(1)),
        put(3, { f1: kg("4") }, { ...at(2), seen: 1 }),
        change(4, schema, { f1: KG_TO_G }),
        {
          kind: "resolve",
          op: 6,
          event: 6,
          decision: "take_candidate",
          candidates: [3],
          unit: "f1" as FieldId,
          take: 3,
        },
      ];
      const value = (x: LogEntry[]) =>
        evaluateLog(schema, x).final.fields["f1" as FieldId]?.[0]?.value;
      expect(value(log)).toEqual(g("4000"));
      expect(value([...log, del(7, "S1")])).toEqual(g("4000"));
    });

    it(`${kind}: an undo from before the switch, through two switches`, () => {
      const log: LogEntry[] = [
        put(1, { f1: kg("6") }, at(0)),
        put(2, { f1: kg("5") }, at(1)),
        { kind: "undo", op: 3, event: 3, target: 2 } as LogEntry,
        change(4, schema, { f1: KG_TO_G }),
        change(5, schema, {
          f1: { kind: "number", from: KG_TO_G.to, to: KG_TO_G.from } as Conversion,
        }),
      ];
      const value = (x: LogEntry[]) =>
        evaluateLog(schema, x).final.fields["f1" as FieldId]?.[0]?.value;
      expect(value(log)).toEqual(kg("6"));
      expect(value([...log, del(6, "S2")])).toEqual(kg("6"));
    });
  }

  const days = (from: string, to?: string) => ({
    from: { mode: "given", value: `2026-${from}` as BizPoint },
    to: to === undefined ? { mode: "open" } : { mode: "given", value: `2026-${to}` as BizPoint },
  });
  const none: TableSchema = { kind: "state", required: [] };
  const over = (seen: number) => ({ seen, seenCurrent: true, acknowledge: ["overwrite"] }) as const;

  // The third write read the first version: only the constant gives the entity a value on the days it
  // speaks of there, up to 11-03, where the second write ends too. With S3 deleted the constant's
  // stretch goes; the second write, not deleted, still states 11-03, so what was put back stops there,
  // and the value written from 10-20 on is still there after it.
  it("a day reached through a constant is stated by a source that stands, the constant gone", () => {
    const log = [
      put(1, { f1: "1" }, { valid: days("11-07") } as Partial<WriteOp>),
      put(2, { f1: "2" }, { valid: days("10-10", "11-03"), ...over(1) } as Partial<WriteOp>),
      put(3, { f1: "3" }, { valid: days("10-01", "10-10"), ...over(2) } as Partial<WriteOp>),
      {
        ...change(4, none, {}),
        constraints: { f2: { required: true } },
        backfill: { f2: "unset" },
      },
      put(5, { f1: "5", f2: "e" }, { valid: days("10-20"), ...over(4) } as Partial<WriteOp>),
      put(6, { f1: "6" }, { from: "10-15", seen: 1 }),
      {
        kind: "resolve",
        op: 7,
        event: 7,
        decision: "take_previous",
        candidates: [6],
        unit: ["f1"],
      },
    ] as unknown as LogEntry[];
    const f1 = (x: LogEntry[]) =>
      evaluateLog(none, x)
        .final.items.filter((i) => i.event === 7)
        .map((i) => [i.content.kind, i.valid]);
    const back = [["noValue", [{ from: "2026-10-15", to: "2026-11-03" }]]];
    expect(f1(log)).toEqual(back);
    const after = [...log, del(8, "S3")];
    expect(f1(after)).toEqual(back);
    const five = evaluateLog(none, after).final.fields["f1" as FieldId]?.find(
      (x) => x.value === "5",
    );
    expect(five?.valid).toEqual([{ from: "2026-11-03", to: null }]);
  });

  // Only the second write states 11-03, where the constant's first stretch ends. With S2 deleted
  // nobody does, the constant neither: the value taken runs on to 11-07, which the first write states.
  it("a day reached through a constant, its sources all deleted, is not stated any more", () => {
    const log = [
      put(1, { f1: "4" }, { valid: days("11-07") } as Partial<WriteOp>),
      put(2, { f1: "4" }, { valid: days("10-15", "11-03"), ...over(1) } as Partial<WriteOp>),
      {
        ...change(3, none, {}),
        constraints: { f2: { required: true } },
        backfill: { f2: "unset" },
      },
      put(4, { f1: "1" }, { from: "10-20", seen: 1 }),
      put(5, { f1: "4" }, { valid: days("11-01"), ...over(4) } as Partial<WriteOp>),
      {
        kind: "resolve",
        op: 6,
        event: 6,
        decision: "take_candidate",
        candidates: [4],
        unit: ["f1"],
        take: 4,
      },
    ] as unknown as LogEntry[];
    const taken = (x: LogEntry[]) =>
      evaluateLog(none, x).final.fields["f1" as FieldId]?.find((v) => v.value === "1")?.valid;
    expect(taken(log)).toEqual([{ from: "2026-10-20", to: "2026-11-03" }]);
    expect(taken([...log, del(7, "S2")])).toEqual([{ from: "2026-10-20", to: "2026-11-07" }]);
  });

  // The fourth write, on the other field, gives the entity a value from 11-07, and the conflict is
  // taken back up to that day. The constant fills f1 from there: S4 is a source of the stretch, by
  // way of what was put back, though the entity has a value on both sides of the day by then.
  it("a constant from where a previous value was put back up to goes with whoever gave that day", () => {
    const log = [
      put(1, { f1: "1" }, { valid: days("10-01") } as Partial<WriteOp>),
      {
        kind: "revoke",
        op: 2,
        event: 2,
        seen: 1,
        seenCurrent: true,
        valid: days("11-03", "11-09"),
        validSources: ["S2"],
      },
      put(3, { f1: "3" }, { valid: days("11-05", "11-07"), seen: 1 } as Partial<WriteOp>),
      put(4, { f2: "4" }, { valid: days("11-07", "11-09"), ...over(3) } as Partial<WriteOp>),
      {
        kind: "resolve",
        op: 5,
        event: 5,
        decision: "take_previous",
        candidates: [3],
        unit: "existence",
      },
      {
        ...change(6, none, {}),
        constraints: { f1: { required: true } },
        backfill: { f1: "unset" },
      },
    ] as unknown as LogEntry[];
    const filled = (x: LogEntry[]) =>
      evaluateLog(none, x).final.fields["f1" as FieldId]?.find((v) => v.value === "unset")?.valid;
    const stretch = [{ from: "2026-11-07", to: "2026-11-09" }];
    expect(filled(log)).toEqual(stretch);
    expect(filled([...log, del(7, "S4")])).toBeUndefined();
    expect(filled([...log, del(7, "S1")])).toEqual(stretch);
  });

  // S3 and S4 leave `f2` empty from 11-03 to 11-09, and the constant fills it there: its ends are
  // theirs, so it stays when S1, which created the entity and alone gives `f1`, is deleted.
  it.each(["pending", "carried out"])(
    "an entity a constant alone holds up is there to be written to, the deletion %s",
    (how) => {
      const log = [
        put(1, { f1: "1" }, { valid: days("10-01") } as Partial<WriteOp>),
        put(3, { f2: "a" }, { valid: days("10-01", "11-03"), seen: 1 } as Partial<WriteOp>),
        put(4, { f2: "b" }, { valid: days("11-09"), seen: 3 } as Partial<WriteOp>),
        {
          ...change(5, { kind: "state", required: ["f1", "f2"] as FieldId[] }, {}),
          constraints: { f2: { required: true } },
          backfill: { f2: "unset" },
        },
        del(6, "S1"),
        ...(how === "pending" ? [] : [{ kind: "execute", op: 7, id: "d6" }]),
        put(8, { f1: "2" }, { valid: days("11-03", "11-09"), ...over(7) } as Partial<WriteOp>),
      ] as unknown as LogEntry[];
      const run = evaluateLog(STATE, log);
      const held = run.steps.at(-2)?.state;
      expect(held?.exists).toBe(true);
      expect(held?.fields["f2" as FieldId]).toMatchObject([
        { valid: [{ from: "2026-11-03", to: "2026-11-09" }], value: "unset" },
      ]);
      expect(run.steps.at(-1)).toMatchObject({ refused: false });
      expect(run.final.fields["f1" as FieldId]).toMatchObject([
        { valid: [{ from: "2026-11-03", to: "2026-11-09" }], value: "2" },
      ]);
    },
  );

  it("without a deletion, the log gives what the switch gives on its own", () => {
    const before: LogEntry[] = [
      put(1, { f1: "1.24", f2: "a" }, { from: "10-01" }),
      put(2, { f1: "1.21" }, { from: "11-01" }),
      put(3, { f2: "b" }, { from: "10-15" }),
    ];
    const s = change(4, STATE, { f1: ONE_PLACE, f2: { kind: "drop" } }, ["f1", "f2"]);
    const alone = switchEvaluation(evaluateLog(STATE, before).final, s).evaluation;
    expect(shown(evaluateLog(STATE, [...before, s]).final)).toEqual(shown(alone));
  });
});

describe.each(["event", "timeless"] as const)("a constant a switch filled, %s", (kind) => {
  const none: TableSchema = { kind, required: [] };
  const log: LogEntry[] = [
    put(1, { f1: "a" }),
    {
      ...change(2, none, {}),
      constraints: { f2: { required: true } },
      backfill: { f2: "unset" },
    },
  ];

  it("keeps no row by itself", () => {
    expect(evaluateLog(none, log).final.fields["f2" as FieldId]?.[0]?.value).toBe("unset");
    expect(evaluateLog(none, [...log, del(3, "S1")]).final.exists).toBe(false);
    expect(evaluateLog(none, [...log, del(3, "S1"), cancel(4, 3)]).final.exists).toBe(true);
  });

  it("a write to the row deleted finds none, the deletion pending", () => {
    const { steps } = evaluateLog(none, [...log, del(3, "S1"), put(4, { f1: "b" })]);
    expect(steps.at(-1)).toMatchObject({ refused: true, notFound: ["d3"] });
  });

  it("stays with a row another value keeps", () => {
    const after = evaluateLog(none, [...log, put(3, { f3: "x" }), del(4, "S1")]).final;
    expect(after.exists).toBe(true);
    expect(after.fields["f2" as FieldId]?.[0]?.value).toBe("unset");
  });
});
