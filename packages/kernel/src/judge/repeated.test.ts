// What a write only repeated when written, as a decision of its conflict sees it in a replay
// (03-data-model/03-deletion.md «Carried values»): by the days its stretches were cut at, and
// whether anybody who stands still states them.

import { describe, expect, it } from "vitest";
import type { OpRecord, Target } from "./model.ts";
import { contributionKey } from "./model.ts";
import { repeatedWhenWritten } from "./repeated.ts";

const F = "f1" as Target;
type Status = "applied" | "corroborated" | "candidate";
/** `[status, from, to, the events it rests on]`. */
type Piece = readonly [Status, string, string | null, ...number[]];

const record = (event: number, given: readonly string[], ...pieces: readonly Piece[]) =>
  ({
    kind: "write",
    event,
    op: event,
    index: 0,
    now: "2026-01-01",
    valid: {
      from: { mode: "given", value: given[0] },
      to: given[1] === undefined ? { mode: "next_change" } : { mode: "given", value: given[1] },
    },
    items: pieces.map(([status, from, to, ...on], k) => ({
      target: F,
      k,
      status,
      valid: [{ from, to }],
      deps: on.map((e) => ({ event: e, target: F, k: 0 })),
    })),
  }) as unknown as OpRecord;

/** Of the write at event 9, with the writes `gone` deleted. */
const repeated = (records: readonly OpRecord[], ...gone: number[]) =>
  repeatedWhenWritten(records, new Set(gone.map((e) => contributionKey(e, F))))(9, F).map((x) => [
    x.from,
    x.to,
  ]);

const wrote = (event: number, from: string, to: string | null) =>
  record(event, to === null ? [from] : [from, to], ["applied", from, to]);

describe("repeatedWhenWritten", () => {
  const cut = [wrote(1, "2026-02-01", "2026-03-01"), wrote(2, "2026-03-01", "2026-04-01")];
  // Two stretches repeated side by side, then a candidate.
  const three = record(
    9,
    ["2026-02-01"],
    ["corroborated", "2026-02-01", "2026-03-01", 1],
    ["corroborated", "2026-03-01", "2026-04-01", 2],
    ["candidate", "2026-04-01", null, 2],
  );

  it("no candidate when written: nothing", () => {
    expect(repeated([...cut, record(9, ["2026-02-01"], ["applied", "2026-02-01", null])])).toEqual(
      [],
    );
  });

  it("every line still stated: all but the candidate", () => {
    expect(repeated([...cut, three])).toEqual([[null, "2026-04-01"]]);
  });

  it("the line next to the candidate stated by nobody: reached up to the next line stated", () => {
    // 04-01 was event 2's alone; 03-01 is still where event 1 ends.
    expect(repeated([...cut, three], 2)).toEqual([[null, "2026-03-01"]]);
  });

  it("two repeated side by side, the line between them stated by nobody, the one to the candidate still: neither is reached", () => {
    const own = record(
      9,
      ["2026-02-01", "2026-04-01"],
      ["corroborated", "2026-02-01", "2026-03-01", 1],
      ["corroborated", "2026-03-01", "2026-04-01", 1],
      ["candidate", "2026-04-01", null],
    );
    expect(repeated([...cut, own], 1, 2)).toEqual([[null, "2026-04-01"]]);
  });

  it("every line lost but the write's own start: reached one after the other, not past the start", () => {
    expect(repeated([...cut, three], 1, 2)).toEqual([[null, "2026-02-01"]]);
  });

  it("a day followed to who stated it: a write that stands but took its end from a deleted one does not state it", () => {
    const borrowed = record(3, ["2026-03-01"], ["applied", "2026-03-01", "2026-04-01", 2]);
    const d = record(
      9,
      ["2026-03-01"],
      ["corroborated", "2026-03-01", "2026-04-01", 3],
      ["candidate", "2026-04-01", null, 3],
    );
    const later = wrote(2, "2026-04-01", null);
    expect(repeated([later, borrowed, d])).toEqual([[null, "2026-04-01"]]);
    expect(repeated([later, borrowed, d], 2)).toEqual([[null, "2026-03-01"]]);
  });

  it("a day of a write another write cut in two, found by the part that ends elsewhere: as of the whole", () => {
    const later = wrote(2, "2026-04-01", null);
    const d = record(
      9,
      ["2026-03-01"],
      ["corroborated", "2026-03-01", "2026-04-01", 3],
      ["candidate", "2026-04-01", null, 3],
    );
    const inTwo = (given: readonly string[], ...end: number[]) =>
      record(
        3,
        given,
        ["applied", "2026-03-01", "2026-03-11"],
        ["candidate", "2026-03-11", "2026-04-01", ...end],
      );
    // The end it took from a later start goes with that write, though it stands itself.
    const borrowed = inTwo(["2026-03-01"], 2);
    expect(repeated([later, borrowed, d])).toEqual([[null, "2026-04-01"]]);
    expect(repeated([later, borrowed, d], 2)).toEqual([[null, "2026-03-01"]]);
    // The end it gave itself stays while it does.
    const own = inTwo(["2026-03-01", "2026-04-01"]);
    expect(repeated([later, own, d], 2)).toEqual([[null, "2026-04-01"]]);
    expect(repeated([later, own, d], 3)).toEqual([[null, "2026-03-01"]]);
  });

  // Event 9 repeated up to 04-01, resting on event 3, and was a candidate from there on.
  const nine = record(
    9,
    ["2026-03-01"],
    ["corroborated", "2026-03-01", "2026-04-01", 3],
    ["candidate", "2026-04-01", null, 3],
  );
  /** Event `event` as an undo or a switch recorded it: no days of its own. */
  const given = (event: number, kind: string, items: readonly object[]) =>
    ({
      kind,
      event,
      op: event,
      index: 0,
      now: "2026-01-01",
      items: items.map((x, k) => ({ target: F, k, status: "applied", deps: [], ...x })),
    }) as unknown as OpRecord;
  const span = (from: string, to: string | null) => [{ from, to }];
  const to = (event: number, k = 0) => ({ event, target: F, k });

  it("a day of what an undo wrote back in parts: asked of what the part carries", () => {
    const back = (carried: number) =>
      given(3, "revert", [
        { valid: span("2026-03-01", "2026-03-11"), carried: [to(carried)] },
        { valid: span("2026-03-11", "2026-05-01"), carried: [to(2)] },
      ]);
    const later = wrote(2, "2026-03-11", null);
    const all = [wrote(1, "2026-03-01", "2026-04-01"), later, back(1), nine];
    expect(repeated(all)).toEqual([[null, "2026-04-01"]]);
    // Nobody but the write carried stated it.
    expect(repeated(all, 1)).toEqual([[null, "2026-03-01"]]);
    // Its own parts may leave days out: where such a gap begins is no day of it.
    const gap = given(3, "revert", [
      { valid: span("2026-03-01", "2026-03-11") },
      { valid: span("2026-03-11", "2026-04-01"), deps: [to(2)] },
      { valid: span("2026-05-01", null) },
    ]);
    expect(repeated([wrote(2, "2026-04-01", null), gap, nine], 2)).toEqual([[null, "2026-04-01"]]);
  });

  it("the stretches one switch filled are asked each by itself", () => {
    const source = wrote(2, "2026-04-01", "2026-05-01");
    const filled = given(3, "switch", [
      { valid: span("2026-03-01", "2026-03-11"), schemaConst: { sv: 2, field: F } },
      {
        valid: span("2026-03-15", "2026-04-01"),
        schemaConst: { sv: 2, field: F },
        deps: [to(2)],
      },
    ]);
    const at = (k: number) => {
      const d = {
        ...nine,
        items: [{ ...(nine as { items: readonly object[] }).items[0], deps: [to(3, k)] }],
      };
      return repeatedWhenWritten([source, filled, d as OpRecord], new Set()).statedAt(
        9,
        F,
        "2026-04-01",
      );
    };
    expect(at(0)).toEqual([]);
    // Through the one that ends there, who stated the day: never the constant.
    expect(at(1)).toEqual([to(2)]);
    // Where the other write it rests on is deleted, the day goes with that one.
    const on = record(
      9,
      ["2026-03-01"],
      ["corroborated", "2026-03-01", "2026-04-01", 3, 4],
      ["candidate", "2026-04-01", null],
    );
    expect(repeated([source, filled, on], 4)).toEqual([[null, "2026-03-01"]]);
  });

  it("who states a day of a write cut in two: its parts that end there", () => {
    const cutInTwo = record(
      3,
      ["2026-03-01", "2026-04-01"],
      ["applied", "2026-03-01", "2026-03-11"],
      ["candidate", "2026-03-11", "2026-04-01"],
    );
    const by = repeatedWhenWritten([cutInTwo, nine], new Set());
    expect(by.statedAt(9, F, "2026-04-01")).toEqual([to(3, 1)]);
  });
});
