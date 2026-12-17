// Direct unit tests of `givesVersion` and `cellsOf` (02-architecture §8 «version table»; 04-contract §2
// `ver`): each edge case where what is read stays the same (or has no value) while a version-table
// cell either changes or stays as it was.

import type { BizPoint, FieldId } from "@fluxvita/saveslot-contract-core";
import { EVENT, STATE as STATE_SCHEMA } from "@fluxvita/saveslot-reference/testing";
import { describe, expect, it } from "vitest";
import { emptyState, judgeOp } from "./judge.ts";
import type { JudgeInput, TableShape } from "./model.ts";
import { judged } from "./scenarios.fixture.ts";
import { EVERYTHING, type RowState } from "./state.ts";
import { cellsOf, givesVersion } from "./versions.ts";

const STATE: TableShape = {
  kind: "state",
  fields: ["f1", "f2", "f3"],
  valued: ["f1", "f2"],
  required: ["f1", "f2"],
  groups: [],
};

const GROUPED_EVENT: TableShape = {
  kind: "event",
  fields: ["f2", "f3"],
  valued: ["f2"],
  required: ["f2"],
  groups: [["f2", "f3"]],
};

const PLAIN_EVENT: TableShape = {
  kind: "event",
  fields: ["f2", "f3"],
  valued: ["f2"],
  required: ["f2"],
  groups: [],
};

const d = (md: string) => `2026-${md}` as BizPoint;
const span = (from: string, to?: string) => ({
  from: { mode: "given" as const, value: d(from) },
  to:
    to === undefined
      ? ({ mode: "open" as const } as const)
      : ({ mode: "given" as const, value: d(to) } as const),
});

function run(table: TableShape, inputs: readonly JudgeInput[]) {
  let state: RowState = emptyState(table);
  const steps: { before: RowState; state: RowState; gives: boolean }[] = [];
  for (const input of inputs) {
    const before = state;
    const step = judgeOp(before, input);
    const gives = givesVersion(steps.length === 0 ? undefined : before, step);
    steps.push({ before, state: step.state, gives });
    state = step.state;
  }
  return steps;
}

describe("givesVersion and cellsOf", () => {
  it("an event row revoked: a take_previous writing a field back opens a cell, so it gives a version (settle.prop seed -705763703)", () => {
    // f2 written 1, then 2; the 2 undone alone (back to 1); a stale 3 (seen before the undo) waits
    // as a candidate; the row revoked; an undo of the 2 and everything after it, confirmed, then
    // itself undone (the revoke back in effect). Last, take_previous on the candidate 3: it writes f2
    // back to the 2 it saw. The row is revoked, so the view lists no field, but the version table
    // keeps a revoked row's cells: f2's cell moves to the take_previous, a new version.
    const write = (op: number, seen: number, value: string, source: string) => ({
      kind: "write" as const,
      op,
      event: op + 1,
      seen,
      fields: { f2: { value, sources: [source] } },
      acknowledge: ["overwrite" as const],
    });
    const { steps } = judged(
      EVENT,
      [
        write(10, 0, "1", "S10"),
        write(20, 10, "2", "S20"),
        write(30, 20, "3", "S30"),
        { kind: "undo", op: 40, event: 41, target: 20, includeLater: true },
        { kind: "confirm", op: 50, event: 51, target: 41 },
        { kind: "undo", op: 60, event: 61, target: 40 },
      ] as never,
      [
        { after: 689922422, pick: 0, kind: "revoke", flag: 0, focus: false },
        { after: 299800217, pick: 0, kind: "previous", flag: 0, focus: false },
        { after: 969176995, pick: 350841513, kind: "undo", flag: 0, focus: false },
      ] as never,
    );
    expect(steps.map((x) => x.op.kind)).toEqual([
      "write",
      "write",
      "undo",
      "write",
      "revoke",
      "undo",
      "confirm",
      "undo",
      "resolve",
    ]);
    const last = steps[8] as (typeof steps)[number];
    expect(last.state.revoked(EVERYTHING)).toBe(true);
    expect(givesVersion(steps[7]?.state, last)).toBe(true);
  });

  it("state table: changing an optional field on a no-value stretch gives no version", () => {
    const steps = run(STATE, [
      {
        kind: "write",
        op: 10,
        index: 0,
        event: 11,
        ruleset: 1,
        seen: 0,
        seenExplicit: true,
        now: d("11-05"),
        valid: span("10-01", "11-01"),
        fields: {
          f1: { value: "café", explicit: true },
          f2: { value: "1", explicit: true },
          f3: { value: "x", explicit: true },
        },
      },
      {
        kind: "write",
        op: 20,
        index: 0,
        event: 21,
        ruleset: 1,
        seen: 10,
        seenExplicit: true,
        now: d("11-05"),
        valid: span("12-01"),
        fields: {
          f1: { value: "café", explicit: true },
          f2: { value: "2", explicit: true },
          f3: { value: "y", explicit: true },
        },
      },
      {
        kind: "write",
        op: 30,
        index: 0,
        event: 31,
        ruleset: 1,
        seen: 20,
        seenExplicit: true,
        now: d("11-05"),
        valid: span("12-01"),
        fields: { f3: { value: "w", explicit: true } },
      },
      // Undo op 20: awaits confirmation because op 30 is on [12-01, ..); confirm it.
      {
        kind: "undo",
        op: 40,
        index: 0,
        event: 41,
        ruleset: 1,
        seen: 30,
        seenExplicit: true,
        target: 20,
        includeLater: false,
        acknowledge: true,
      },
      { kind: "confirm", op: 45, index: 0, event: 46, ruleset: 1, target: 41 },
      // Undo op 30: f3 changes on [12-01, ..), where the entity has no value (f1, f2 are no_value).
      {
        kind: "undo",
        op: 50,
        index: 0,
        event: 51,
        ruleset: 1,
        seen: 45,
        seenExplicit: true,
        target: 30,
        includeLater: false,
      },
    ]);
    expect(steps[4]?.gives).toBe(true);
    expect(steps[5]?.gives).toBe(false);
    expect(cellsOf(steps[4]?.state as RowState)).toBe(cellsOf(steps[5]?.state as RowState));
  });

  it("state table: same non-null value with a new giver gives a version", () => {
    const steps = run(STATE, [
      {
        kind: "write",
        op: 10,
        index: 0,
        event: 11,
        ruleset: 1,
        seen: 0,
        seenExplicit: true,
        now: d("11-05"),
        valid: span("10-01"),
        fields: { f1: { value: "café", explicit: true }, f2: { value: "9", explicit: true } },
      },
      {
        kind: "write",
        op: 20,
        index: 0,
        event: 21,
        ruleset: 1,
        seen: 10,
        seenExplicit: true,
        now: d("11-05"),
        valid: span("10-01"),
        fields: { f2: { value: "1", explicit: true } },
        acknowledge: true,
      },
      {
        kind: "undo",
        op: 30,
        index: 0,
        event: 31,
        ruleset: 1,
        seen: 20,
        seenExplicit: true,
        target: 20,
        includeLater: false,
        acknowledge: true,
      },
      {
        kind: "undo",
        op: 40,
        index: 0,
        event: 41,
        ruleset: 1,
        seen: 30,
        seenExplicit: true,
        target: 20,
        includeLater: true,
        acknowledge: true,
      },
      { kind: "confirm", op: 45, index: 0, event: 46, ruleset: 1, target: 41 },
    ]);
    expect(steps[2]?.gives).toBe(true);
    expect(steps[3]?.gives).toBe(false);
    // Op 45 writes back f2 = "9" again, changing only its giver from event 31 to event 46.
    expect(steps[4]?.gives).toBe(true);
  });

  it("state table: re-giving a no_value cell gives a version, both on valued and no-value stretches", () => {
    const onValued = run(STATE, [
      {
        kind: "write",
        op: 10,
        index: 0,
        event: 11,
        ruleset: 1,
        seen: 0,
        seenExplicit: true,
        now: d("11-05"),
        valid: span("10-01"),
        fields: { f1: { value: "café", explicit: true }, f2: { value: "9", explicit: true } },
      },
      {
        kind: "write",
        op: 20,
        index: 0,
        event: 21,
        ruleset: 1,
        seen: 10,
        seenExplicit: true,
        now: d("11-05"),
        valid: span("10-01"),
        fields: { f3: { value: "1", explicit: true } },
      },
      {
        kind: "undo",
        op: 30,
        index: 0,
        event: 31,
        ruleset: 1,
        seen: 20,
        seenExplicit: true,
        target: 20,
        includeLater: false,
      },
      {
        kind: "undo",
        op: 40,
        index: 0,
        event: 41,
        ruleset: 1,
        seen: 30,
        seenExplicit: true,
        target: 20,
        includeLater: true,
      },
      { kind: "confirm", op: 45, index: 0, event: 46, ruleset: 1, target: 41 },
    ]);
    expect(onValued[4]?.gives).toBe(true);

    const onNoValue = run(STATE, [
      {
        kind: "write",
        op: 10,
        index: 0,
        event: 11,
        ruleset: 1,
        seen: 0,
        seenExplicit: true,
        now: d("11-05"),
        valid: span("10-01", "11-01"),
        fields: { f1: { value: "café", explicit: true }, f2: { value: "9", explicit: true } },
      },
      {
        kind: "write",
        op: 20,
        index: 0,
        event: 21,
        ruleset: 1,
        seen: 10,
        seenExplicit: true,
        now: d("11-05"),
        valid: span("12-01"),
        fields: { f1: { value: "café", explicit: true }, f2: { value: "1", explicit: true } },
      },
      {
        kind: "undo",
        op: 30,
        index: 0,
        event: 31,
        ruleset: 1,
        seen: 20,
        seenExplicit: true,
        target: 20,
        includeLater: false,
        acknowledge: true,
      },
      {
        kind: "undo",
        op: 40,
        index: 0,
        event: 41,
        ruleset: 1,
        seen: 30,
        seenExplicit: true,
        target: 20,
        includeLater: true,
        acknowledge: true,
      },
      { kind: "confirm", op: 45, index: 0, event: 46, ruleset: 1, target: 41 },
    ]);
    expect(onNoValue[4]?.gives).toBe(true);
  });

  it("event table: a candidate on a previously unwritten optional field in a conflict group gives no version", () => {
    const steps = run(GROUPED_EVENT, [
      {
        kind: "write",
        op: 10,
        index: 0,
        event: 11,
        ruleset: 1,
        seen: 0,
        seenExplicit: true,
        now: d("11-05"),
        fields: { f2: { value: "a", explicit: true } },
      },
      {
        kind: "write",
        op: 20,
        index: 0,
        event: 21,
        ruleset: 1,
        seen: 10,
        seenExplicit: true,
        now: d("11-05"),
        fields: { f2: { value: "b", explicit: true } },
      },
      // Stale write touching optional f3 (never written before) in the same conflict group as f2:
      // becomes a candidate, changing no version cell.
      {
        kind: "write",
        op: 30,
        index: 0,
        event: 31,
        ruleset: 1,
        seen: 10,
        seenExplicit: true,
        now: d("11-05"),
        fields: { f3: { value: "c", explicit: true } as { value: string; explicit: boolean } },
      },
    ]);
    expect(steps[2]?.gives).toBe(false);
    // Double-check the optional field was never written before op 30 and became a candidate there.
    expect(
      steps[2]?.state.items.some(
        (x) => x.event === 31 && x.target === ("f3" as FieldId) && x.status === "candidate",
      ),
    ).toBe(true);
  });

  it("event table: a restore on a row that neither exists nor is revoked gives no version", () => {
    // f2 is required and never applied: the row only ever has cells while revoked. Op 33 revokes it
    // (a revoked row with cells: a new version), op 53 takes the previous back on f2's candidate (a
    // restore: the row leaves the version table, its cells close and none opens, so no new
    // version), op 63 does so again on the next candidate (a restore on a row with no cells before
    // or after: nothing changes).
    const write = (op: number, seen: number, field: string, value: string, source: string) => ({
      kind: "write" as const,
      op,
      event: op + 1,
      seen,
      fields: { [field]: { value, sources: [source], explicit: false } },
      acknowledge: ["overwrite" as const],
    });
    const previous = { pick: 0, kind: "previous" as const, flag: 0, focus: false };
    const { steps } = judged(
      EVENT,
      [
        write(20, 10, "f3", "1", "S5"),
        write(30, 20, "f3", "1", "S6"),
        write(40, 30, "f2", "1", "S4"),
        write(50, 40, "f2", "1", "S2"),
        { ...write(60, 20, "f2", "9", "S5"), acknowledge: [] },
        write(70, 60, "f2", "9", "S1"),
        write(80, 70, "f2", "9", "S1"),
        {
          kind: "undo",
          op: 90,
          event: 91,
          target: 80,
          includeLater: false,
          seen: 80,
          acknowledge: ["overwrite"],
        },
      ] as never,
      [
        { after: 140523945, pick: 0, kind: "revoke", flag: 0, focus: false },
        { after: 717448851, ...previous },
        { after: 398313780, ...previous },
      ] as never,
    );
    const kinds = steps.map((x) => x.op.kind);
    expect(kinds.slice(0, 7)).toEqual([
      "write",
      "write",
      "revoke",
      "write",
      "resolve",
      "write",
      "resolve",
    ]);
    const gives = steps.map((x, n) => givesVersion(steps[n - 1]?.state, x));
    expect(gives[2]).toBe(true);
    expect(gives[4]).toBe(false);
    expect(gives[6]).toBe(false);
  });

  it.each([
    ["two writes", ["f3", "f2"]],
    ["one write", ["f3"]],
  ])(
    "event table: undoing a revoke that takes the row out of the version table gives no version (%s)",
    (_, fields) => {
      // f2 is required and never applied, so the row does not exist. The revoke puts it in the
      // version table as revoked; undoing it writes back a restore: the row neither exists nor is
      // revoked, every cell closes and none opens, so the row's latest version stays the revoke's.
      const write = (op: number, seen: number, field: string, source: string) => ({
        kind: "write" as const,
        op,
        event: op + 1,
        seen,
        fields: { [field]: { value: "1", sources: [source], explicit: false } },
        acknowledge: ["overwrite" as const],
      });
      const { steps } = judged(
        EVENT,
        fields.map((f, n) => write(20 + 10 * n, 10 + 10 * n, f, n === 0 ? "S6" : "S3")) as never,
        [
          { after: 0, pick: 0, kind: "revoke", flag: 0, focus: false },
          { after: 0, pick: 0, kind: "undo", flag: 0, focus: true },
        ] as never,
      );
      expect(steps.map((x) => x.op.kind).slice(0, 3)).toEqual(["write", "revoke", "undo"]);
      expect(steps[2]?.judgement.record).toMatchObject({
        items: [{ target: "existence", status: "applied", content: { kind: "restore" } }],
      });
      const gives = steps.map((x, n) => givesVersion(steps[n - 1]?.state, x));
      expect(gives[1]).toBe(true);
      expect(gives[2]).toBe(false);
    },
  );

  it("state table: take_previous back to a stretch without a value only closes cells, gives no version", () => {
    // From 11-05 on the entity has f2 and f3 (op 10). A revoke over [11-01, 11-07) (op 20) is
    // restored by a take_previous on a candidate (op 33); f2 is then written on [11-01, 11-03) (op
    // 50), and a candidate on f2 from 11-01 (op 70) is taken back to its merge base, op 30 (op 73):
    // write 51's f2 there goes back to no item (`uncovered`), and the entity has no value on
    // [11-01, 11-03), which neither a no-value item nor a revoke explains. Its cells there close and
    // none opens; the cells from 11-05 stay as they were. So no new version: the entity's latest
    // version stays op 50's (04-contract §2 `ver`).
    const write = (
      op: number,
      seen: number,
      valid: ReturnType<typeof span>,
      fields: Record<string, string>,
      source: string,
      ack = true,
    ) => ({
      kind: "write" as const,
      op,
      event: op + 1,
      seen,
      valid,
      fields: Object.fromEntries(
        Object.entries(fields).map(([f, value]) => [
          f,
          { value, sources: [source], explicit: false },
        ]),
      ),
      ...(ack ? { acknowledge: ["overwrite" as const] } : {}),
    });
    const previous = { pick: 0, kind: "previous" as const, flag: 0, focus: false };
    const { steps } = judged(
      STATE_SCHEMA,
      [
        write(10, 0, span("11-05"), { f2: "1", f3: "a" }, "S10"),
        {
          kind: "revoke",
          op: 20,
          event: 21,
          seen: 10,
          valid: span("11-01", "11-07"),
          validSources: ["S20"],
        },
        write(30, 10, span("11-01", "11-07"), { f2: "2" }, "S30", false),
        {
          kind: "resolve",
          op: 40,
          event: 41,
          decision: "take_candidate",
          candidates: [31],
          take: 31,
          unit: "existence",
        },
        write(50, 40, span("11-01", "11-03"), { f2: "1" }, "S3"),
        write(60, 50, span("11-01", "11-03"), { f2: "1" }, "S1", false),
        write(70, 30, span("11-01"), { f2: "1" }, "S5"),
      ] as never,
      [
        { after: 1116293310, ...previous },
        { after: 1252235686, ...previous },
      ] as never,
    );
    expect(steps.map((x) => [x.op.op, x.op.kind])).toEqual([
      [10, "write"],
      [20, "revoke"],
      [30, "write"],
      [33, "resolve"],
      [50, "write"],
      [60, "write"],
      [70, "write"],
      [73, "resolve"],
    ]);
    const last = steps[7];
    expect(last?.op).toMatchObject({ decision: "take_previous", candidates: [71], unit: "f2" });
    expect(last?.judgement.record).toMatchObject({
      items: [{ target: "f2", status: "applied", content: { kind: "uncovered" } }],
    });
    // Its cells: those from 11-05 kept, those on [11-01, 11-03) gone, none new.
    const cells = (st: RowState) => JSON.parse(cellsOf(st)) as Record<string, unknown[]>;
    const before = cells(steps[6]?.state as RowState);
    const after = cells(last?.state as RowState);
    expect(after["f2"]).toEqual([["2026-11-05", null, 'value "1" 11/f2/0']]);
    expect(after["f3"]).toEqual([["2026-11-05", null, 'value "a" 11/f3/0']]);
    expect(after["existence"]).toEqual([]);
    for (const f of ["f2", "f3"]) expect(before[f]).toEqual(expect.arrayContaining(after[f] ?? []));
    expect(givesVersion(steps[6]?.state, last as (typeof steps)[number])).toBe(false);
    expect(givesVersion(steps[3]?.state, steps[4] as (typeof steps)[number])).toBe(true);
  });

  it("state table: a revoke reaching past every field item leaves no existence cell where none lies under it", () => {
    // Two stretches with a gap between them, then one revoke over all of it and beyond: the entity
    // has no value anywhere, and the revoke's existence cells lie only where a field item does.
    const write = (op: number, seen: number, from: string, to: string) => ({
      kind: "write" as const,
      op,
      index: 0,
      event: op + 1,
      ruleset: 1,
      seen,
      seenExplicit: true,
      now: d("11-20"),
      valid: span(from, to),
      fields: { f1: { value: "café", explicit: true }, f2: { value: "1", explicit: true } },
    });
    const steps = run(STATE, [
      write(10, 0, "10-01", "10-15"),
      write(20, 10, "11-01", "11-15"),
      {
        kind: "revoke",
        op: 30,
        index: 0,
        event: 31,
        ruleset: 1,
        seen: 20,
        seenExplicit: true,
        now: d("11-20"),
        valid: span("09-01", "12-01"),
      },
    ]);
    const cells = JSON.parse(cellsOf(steps[2]?.state as RowState)) as Record<
      string,
      [string | null, string | null, string][]
    >;
    expect(cells["existence"]?.map(([from, to]) => [from, to])).toEqual([
      [d("10-01"), d("10-15")],
      [d("11-01"), d("11-15")],
    ]);
  });

  it("event table: re-giving a no_value cell gives a version", () => {
    // f3 is written, taken back (a no_value write-back given by op 30), and taken back again with
    // the later writes (a no_value write-back given by op 45): only the giver of f3's cell changes.
    const steps = run(PLAIN_EVENT, [
      {
        kind: "write",
        op: 10,
        index: 0,
        event: 11,
        ruleset: 1,
        seen: 0,
        seenExplicit: true,
        now: d("11-05"),
        fields: { f2: { value: "a", explicit: true } },
      },
      {
        kind: "write",
        op: 20,
        index: 0,
        event: 21,
        ruleset: 1,
        seen: 10,
        seenExplicit: true,
        now: d("11-05"),
        fields: { f3: { value: "1", explicit: true } },
      },
      {
        kind: "undo",
        op: 30,
        index: 0,
        event: 31,
        ruleset: 1,
        seen: 20,
        seenExplicit: true,
        target: 20,
        includeLater: false,
      },
      {
        kind: "undo",
        op: 40,
        index: 0,
        event: 41,
        ruleset: 1,
        seen: 30,
        seenExplicit: true,
        target: 20,
        includeLater: true,
      },
      { kind: "confirm", op: 45, index: 0, event: 46, ruleset: 1, target: 41 },
    ]);
    expect(steps[2]?.gives).toBe(true);
    expect(steps[4]?.gives).toBe(true);
  });

  it("state table: an optional field given no_value where the entity has no value gives no version", () => {
    // Op 30 writes optional f3 on [12-01, ..); op 40 (confirmed at 45) takes back op 20, so the
    // entity has no value there; undoing op 30 gives f3 a no_value write-back on that stretch,
    // where only the required fields have cells.
    const steps = run(STATE, [
      {
        kind: "write",
        op: 10,
        index: 0,
        event: 11,
        ruleset: 1,
        seen: 0,
        seenExplicit: true,
        now: d("11-05"),
        valid: span("10-01", "11-01"),
        fields: { f1: { value: "café", explicit: true }, f2: { value: "1", explicit: true } },
      },
      {
        kind: "write",
        op: 20,
        index: 0,
        event: 21,
        ruleset: 1,
        seen: 10,
        seenExplicit: true,
        now: d("11-05"),
        valid: span("12-01"),
        fields: { f1: { value: "café", explicit: true }, f2: { value: "2", explicit: true } },
      },
      {
        kind: "write",
        op: 30,
        index: 0,
        event: 31,
        ruleset: 1,
        seen: 20,
        seenExplicit: true,
        now: d("11-05"),
        valid: span("12-01"),
        fields: { f3: { value: "w", explicit: true } },
      },
      {
        kind: "undo",
        op: 40,
        index: 0,
        event: 41,
        ruleset: 1,
        seen: 30,
        seenExplicit: true,
        target: 20,
        includeLater: false,
        acknowledge: true,
      },
      { kind: "confirm", op: 45, index: 0, event: 46, ruleset: 1, target: 41 },
      {
        kind: "undo",
        op: 50,
        index: 0,
        event: 51,
        ruleset: 1,
        seen: 45,
        seenExplicit: true,
        target: 30,
        includeLater: false,
      },
    ]);
    expect(
      steps[5]?.state.items.some(
        (x) =>
          x.event === 51 &&
          x.target === ("f3" as FieldId) &&
          x.status === "applied" &&
          x.content.kind === "no_value",
      ),
    ).toBe(true);
    expect(steps[5]?.gives).toBe(false);
  });
});
