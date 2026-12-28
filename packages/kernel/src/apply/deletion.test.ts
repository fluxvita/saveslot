// The plan of a `deletion.confirmed` on given inputs (09-event-format §5.9 `apply`): the row
// settled from the source table as the deletion leaves it and held to the results; each way the
// results and the row can disagree stops apply as inconsistent; each form this version does not
// apply is refused as not implemented. The comparison with judge on storage is store-pglite's
// (apply-deletion.prop.test.ts).

import type { BizPoint, JsonValue } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { interval } from "../time/index.ts";
import {
  type DeletionInput,
  type DeletionRow,
  planDeletionCancelled as planCancelled,
  planDeletionConfirmed as planConfirmed,
  type StoredItem,
} from "./deletion.ts";
import { ApplyError, type Change } from "./model.ts";
import type { OpenCell } from "./write-base.ts";

// The versions a deletion gives the rows it changed (`deletion_version`, 01-objects «The version mark ver»)
// are checked on their own below; the other changes, by position, without them.
const notVersions = (cs: Change[]) => cs.filter((c) => c.kind !== "deletion_version");
const planDeletionConfirmed = (...a: Parameters<typeof planConfirmed>) =>
  notVersions(planConfirmed(...a));
const planDeletionCancelled = (...a: Parameters<typeof planCancelled>) =>
  notVersions(planCancelled(...a));

const ENTITY = `e_${"7".repeat(26)}`;
const ROW = `r_${"6".repeat(26)}`;
const DELETION = `pi_${"7".repeat(16)}`;
const d = (md: string) => `2026-${md}` as BizPoint;
const iv = (from: string, to?: string) => interval(d(from), to === undefined ? null : d(to));
const SELF = 40;

const STATE_TABLE = {
  id: "t2",
  name: "budget",
  kind: "base",
  description: "a budget over time",
  time: { type: "state", granularity: "date" },
  physical: { table: "t_t2_v1" },
  fields: [
    { id: "f2", name: "amount", type: "text", required: true, description: "how much" },
    { id: "f3", name: "note", type: "text", description: "a note" },
  ],
} as const;

/** A write of f2 from `source`, on `[from, to)`. */
const write = (seq: number, value: string, source: number, from: string, to?: string) => ({
  seq,
  op: seq - 1,
  blocks: {
    target: { table: "t2", entity: ENTITY, intent: "update", sv: 1, cause: "request", op_index: 0 },
    "fields/f2/0": { status: "applied", value },
    "sources/f2/0": [{ kind: "value", source }],
    "span/f2/0": { valid: { from: d(from), ...(to !== undefined ? { to: d(to) } : {}) } },
  } as Record<string, JsonValue>,
});
const stored = (from: string, to?: string) => ({
  status: "applied" as const,
  valid: iv(from, to),
  schemaConst: false,
});
const cell = (from: string, to: string | null, event: number, rec: number): OpenCell => ({
  field: "f2",
  valid_from: d(from),
  valid_to: to === null ? null : d(to),
  src: { event, target: "f2", k: 0 },
  revoked: false,
  no_value: false,
  rec_from: rec,
});

/** #12 [10-01, ∞) 5000; #15 [11-10, ∞) 4000; #22 [11-02, 11-20) 3000 (09 §5.7's example). */
const ROW_IN: DeletionRow = {
  table: STATE_TABLE as never,
  rowId: ENTITY,
  events: [
    write(12, "5000", 9, "10-01"),
    write(15, "4000", 14, "11-10"),
    write(22, "3000", 21, "11-02", "11-20"),
  ],
  stored: new Map([
    ["12/f2/0", stored("10-01")],
    ["15/f2/0", stored("11-10")],
    ["22/f2/0", stored("11-02", "11-20")],
  ]),
  openCells: [
    cell("10-01", "11-02", 12, 12),
    cell("11-02", "11-20", 22, 22),
    cell("11-20", null, 15, 22),
    // f3, never written: empty where the entity has a value, no item giving it.
    {
      field: "f3",
      valid_from: d("10-01"),
      valid_to: null,
      src: null,
      revoked: false,
      no_value: false,
      rec_from: 12,
    },
  ],
  count: 3,
  origin: 12,
  contentGiven: new Map(),
};
const INPUT: DeletionInput = { rows: [ROW_IN] };

/** The deletion of #22's source 21: 5000 back on [11-02, 11-10), 4000 on [11-10, 11-20). */
function event(over: Record<string, JsonValue> = {}): Record<string, JsonValue> {
  return {
    target: {
      deletion: DELETION,
      kind: "privacy",
      due_at: "2026-11-11T05:00:00.000Z",
      sources: [21],
      origin: "request",
    },
    positions: [
      { seq: 21, path: "text" },
      { seq: 22, path: "fields/f2/0" },
      { seq: 22, path: "sources/f2/0" },
      { seq: 22, path: "span/f2/0" },
      { seq: SELF, path: "summary" },
    ],
    summary: { hash: "c".repeat(64) },
    "results/0/target": { table: "t2", entity: ENTITY, outcome: "resegmented" },
    "results/0/fields/f2/0": {
      value: "5000",
      sources: [{ kind: "value", carried: { event: 12, field: "f2", k: 0 } }],
      valid: { from: d("10-01"), to: d("11-10") },
      deps: [
        { event: 12, field: "f2", k: 0 },
        { event: 15, field: "f2", k: 0 },
      ],
    },
    "results/0/fields/f2/1": {
      value: "4000",
      sources: [{ kind: "value", carried: { event: 15, field: "f2", k: 0 } }],
      valid: { from: d("11-10") },
      deps: [{ event: 15, field: "f2", k: 0 }],
    },
    "results/0/existence": { gaps: [{ to: d("10-01") }], deps: [] },
    ...over,
  };
}
const kinds = (cs: Change[]) => cs.map((c) => c.kind);
/** The result targets an event's blocks hold, in order. */
const resultTargets = (blocks: Record<string, unknown>) =>
  Object.entries(blocks)
    .filter(([p]) => /^results\/\d+\/target$/.test(p))
    .sort(([a], [b]) => Number(a.split("/")[1]) - Number(b.split("/")[1]))
    .map(([, v]) => v as Record<string, unknown>);
const stops = (f: () => unknown, reason: string, text: RegExp) => {
  let thrown: unknown;
  try {
    f();
  } catch (e) {
    thrown = e;
  }
  expect(thrown).toBeInstanceOf(ApplyError);
  expect({
    reason: (thrown as ApplyError).reason,
    text: text.test((thrown as Error).message),
  }).toEqual({
    reason,
    text: true,
  });
};

describe("the plan of a deletion.confirmed", () => {
  it("each row its results change is a version of it, cell or not; one only sources_changed is not", () => {
    const cs = planConfirmed(SELF, event(), INPUT);
    const versions = cs.filter((c) => c.kind === "deletion_version");
    // Before the row's cells and `last_ver` (a timeless row's reads it).
    expect(cs.findIndex((c) => c.kind === "deletion_version")).toBeLessThan(
      cs.findIndex((c) => c.kind === "cells"),
    );
    expect(versions).toEqual(
      resultTargets(event())
        .filter((t) => t["outcome"] !== "sources_changed")
        .map((t) => ({
          kind: "deletion_version",
          table_id: t["table"],
          row_id: t["row"] ?? t["entity"],
          op: SELF,
        })),
    );
    expect(versions.length).toBeGreaterThan(0);
  });

  it("the row settled from the source table as the deletion leaves it, as the results say", () => {
    const cs = planDeletionConfirmed(SELF, event(), INPUT);
    expect(kinds(cs)).toEqual([
      "base_sources_row",
      "rows_replace",
      "cells",
      "counts_add",
      "sources_state",
      "deletion_insert",
      "pending_blocks",
    ]);
    // #22 out of the source table; #12 and #15 as they were.
    const sources = cs[0] as Extract<Change, { kind: "base_sources_row" }>;
    expect(sources.rows.map((r) => [r[0], r[2], r[3], r[11], r[12], r[13]])).toEqual([
      [12, "f2", 0, "applied", d("10-01"), null],
      [15, "f2", 0, "applied", d("11-10"), null],
    ]);
    expect(cs[1]).toMatchObject({
      kind: "rows_replace",
      rows: [
        [ENTITY, d("10-01"), d("11-10"), "5000", null],
        [ENTITY, d("11-10"), null, "4000", null],
      ],
    });
    // The cells change at the deletion, intent `deletion`.
    expect(cs[2]).toMatchObject({
      kind: "cells",
      op: SELF,
      close: [
        { field: "f2", valid_from: d("10-01"), rec_from: 12 },
        { field: "f2", valid_from: d("11-02"), rec_from: 22 },
        { field: "f2", valid_from: d("11-20"), rec_from: 22 },
      ],
    });
    expect((cs[2] as Extract<Change, { kind: "cells" }>).rows.map((r) => r[5])).toEqual([
      "deletion",
      "deletion",
    ]);
    // The deleted source reads as pending deletion.
    expect(cs[4]).toEqual({ kind: "sources_state", seqs: [21], state: "pending_deletion" });
    expect(cs[5]).toEqual({
      kind: "deletion_insert",
      id: DELETION,
      deletion_kind: "privacy",
      due_at: "2026-11-11T05:00:00.000Z",
      confirmed_seq: SELF,
    });
    expect(cs[6]).toMatchObject({ kind: "pending_blocks", deletion_seq: SELF });
  });

  it("a restatement of the judgement only keeps naming the block that gave the content", () => {
    // #22's item was given 2500 by an earlier deletion (#30, `restated/0`); this deletion
    // restates it again, its interval only. Its content stays 2500, from #30's block.
    const earlier = { seq: 30, path: "restated/0" };
    const row: DeletionRow = {
      ...ROW_IN,
      events: [
        write(12, "5000", 9, "10-01"),
        write(15, "4000", 14, "11-10"),
        write(22, "3000", 21, "11-02", "11-20"),
      ],
      stored: new Map<string, StoredItem>([
        ["12/f2/0", stored("10-01")],
        ["15/f2/0", stored("11-10")],
        ["22/f2/0", stored("11-02", "11-20")],
      ]),
      contentGiven: new Map([
        [
          "22/f2/0",
          {
            ...earlier,
            block: {
              event: 22,
              field: "f2",
              k: 0,
              status: "applied",
              value: "2500",
              sources: [{ kind: "value", carried: { event: 12, field: "f2", k: 0 } }],
              deps: [{ event: 12, field: "f2", k: 0 }],
            },
          },
        ],
      ]),
    };
    const e = event({
      positions: [
        { seq: 9, path: "text" },
        { seq: SELF, path: "summary" },
      ],
      "restated/0": {
        event: 22,
        field: "f2",
        k: 0,
        status: "applied",
        valid: { from: d("11-03"), to: d("11-20") },
        deps: [],
      },
    });
    const stretch = (value: string, by: number, from: string, to?: string) => ({
      value,
      sources: [{ kind: "value", carried: { event: by, field: "f2", k: 0 } }],
      valid: { from: d(from), ...(to !== undefined ? { to: d(to) } : {}) },
      deps: [{ event: by, field: "f2", k: 0 }],
    });
    e["results/0/fields/f2/0"] = stretch("5000", 12, "10-01", "11-03");
    e["results/0/fields/f2/1"] = stretch("2500", 22, "11-03", "11-20");
    e["results/0/fields/f2/2"] = stretch("4000", 15, "11-20");
    const cs = planDeletionConfirmed(SELF, e, { rows: [row] });
    const sources = cs[0] as Extract<Change, { kind: "base_sources_row" }>;
    const r22 = sources.rows.find((r) => r[0] === 22) as readonly unknown[];
    // given_seq, given_path: the last two columns.
    expect(r22.slice(-2)).toEqual([30, "restated/0"]);
    expect(r22[11]).toBe("applied");
    expect([r22[12], r22[13]]).toEqual([d("11-03"), d("11-20")]);
  });

  describe("the results and the row disagree: inconsistent", () => {
    it("a stretch's value", () => {
      const e = event();
      const changed = {
        ...(e["results/0/fields/f2/0"] as Record<string, JsonValue>),
        value: "3000",
      };
      stops(
        () => planDeletionConfirmed(SELF, event({ "results/0/fields/f2/0": changed }), INPUT),
        "inconsistent",
        /f2 on .*not what the row settles to/,
      );
    });
    it("a stretch's giver", () => {
      const e = event();
      const changed = {
        ...(e["results/0/fields/f2/1"] as Record<string, JsonValue>),
        sources: [{ kind: "value", carried: { event: 12, field: "f2", k: 0 } }],
      };
      stops(
        () => planDeletionConfirmed(SELF, event({ "results/0/fields/f2/1": changed }), INPUT),
        "inconsistent",
        /not what the row settles to/,
      );
    });
    it("the gaps", () => {
      stops(
        () =>
          planDeletionConfirmed(
            SELF,
            event({ "results/0/existence": { gaps: [], deps: [] } }),
            INPUT,
          ),
        "inconsistent",
        /gaps are not the result's/,
      );
    });
    it("the outcome: deleted, yet the entity has a value", () => {
      stops(
        () =>
          planDeletionConfirmed(
            SELF,
            event({ "results/0/target": { table: "t2", entity: ENTITY, outcome: "deleted" } }),
            INPUT,
          ),
        "inconsistent",
        /outcome deleted but it exists/,
      );
    });
    it("a row the deletion touches and changes, not listed", () => {
      const e = event();
      for (const p of Object.keys(e)) if (p.startsWith("results/")) delete e[p];
      stops(
        () => planDeletionConfirmed(SELF, e, INPUT),
        "inconsistent",
        /changes but the deletion does not list it/,
      );
    });
  });

  describe("a row touched and not listed", () => {
    it("an event row whose only write is deleted, the results left out: inconsistent", () => {
      const row: DeletionRow = {
        ...ROW_IN,
        table: {
          ...STATE_TABLE,
          id: "t1",
          time: { type: "none" },
          physical: { table: "t_t1_v1" },
        } as never,
        rowId: ROW,
        events: [
          {
            seq: 22,
            op: 21,
            blocks: {
              target: {
                table: "t1",
                row: ROW,
                intent: "insert",
                sv: 1,
                cause: "request",
                op_index: 0,
              },
              "fields/f2/0": { status: "applied", value: "45" },
              "sources/f2/0": [{ kind: "value", source: 21 }],
            },
          },
        ],
        stored: new Map([["22/f2/0", stored("10-01")]]),
        openCells: [
          {
            field: "f2",
            valid_from: null,
            valid_to: null,
            src: { event: 22, target: "f2", k: 0 },
            revoked: false,
            no_value: false,
            rec_from: 22,
          },
        ],
        count: 1,
        origin: 22,
      };
      const e = event({
        positions: [
          { seq: 22, path: "fields/f2/0" },
          { seq: SELF, path: "summary" },
        ],
      });
      for (const p of Object.keys(e)) if (p.startsWith("results/")) delete e[p];
      stops(
        () => planDeletionConfirmed(SELF, e, { rows: [row] }),
        "inconsistent",
        /changes but the deletion does not list it/,
      );
    });

    it("a state entity whose only write is deleted, the results left out: inconsistent", () => {
      const row: DeletionRow = {
        ...ROW_IN,
        events: [write(22, "3000", 21, "11-02", "11-20")],
        stored: new Map([["22/f2/0", stored("11-02", "11-20")]]),
        openCells: [cell("11-02", "11-20", 22, 22)],
        count: 1,
        origin: 22,
      };
      const e = event();
      for (const p of Object.keys(e)) if (p.startsWith("results/")) delete e[p];
      stops(
        () => planDeletionConfirmed(SELF, e, { rows: [row] }),
        "inconsistent",
        /changes but the deletion does not list it/,
      );
    });
  });

  it("a listed entity with a stretch that changed left out: inconsistent", () => {
    // 4000 on [11-10, ∞) was 4000 on [11-20, ∞): its interval changed, and the result leaves it out.
    const e = event();
    delete e["results/0/fields/f2/1"];
    stops(
      () => planDeletionConfirmed(SELF, e, INPUT),
      "inconsistent",
      /changes .* but is not listed/,
    );
  });

  it("an item not restated keeps the content an earlier deletion gave it", () => {
    // #15's 4000 was given 4500 by an earlier deletion (#30); this deletion does not restate #15.
    const row: DeletionRow = {
      ...ROW_IN,
      contentGiven: new Map([
        [
          "15/f2/0",
          {
            seq: 30,
            path: "restated/0",
            block: {
              event: 15,
              field: "f2",
              k: 0,
              status: "applied",
              value: "4500",
              sources: [{ kind: "value", carried: { event: 12, field: "f2", k: 0 } }],
              deps: [{ event: 12, field: "f2", k: 0 }],
            },
          },
        ],
      ]),
    };
    const e = event();
    const second = e["results/0/fields/f2/1"] as Record<string, JsonValue>;
    e["results/0/fields/f2/1"] = { ...second, value: "4500" };
    const cs = planDeletionConfirmed(SELF, e, { rows: [row] });
    const sources = cs[0] as Extract<Change, { kind: "base_sources_row" }>;
    const r15 = sources.rows.find((r) => r[0] === 15) as readonly unknown[];
    // Its rows still name #30's restatement; carried from #12, as #30 gave it.
    expect(r15.slice(-2)).toEqual([30, "restated/0"]);
    expect(r15[7]).toBe(12);
  });

  it("an item given a new value while a candidate, put back in effect later: that value, not its own block's", () => {
    // #22 was restated by #30 as a candidate with 2600 (out of the source table); this deletion
    // restates it as applied, its judgement only.
    const row: DeletionRow = {
      ...ROW_IN,
      stored: new Map([
        ["12/f2/0", stored("10-01")],
        ["15/f2/0", stored("11-10")],
      ]),
      openCells: [
        cell("10-01", "11-10", 12, 30),
        cell("11-10", null, 15, 30),
        {
          field: "f3",
          valid_from: d("10-01"),
          valid_to: null,
          src: null,
          revoked: false,
          no_value: false,
          rec_from: 12,
        },
      ],
      count: 2,
      contentGiven: new Map([
        [
          "22/f2/0",
          {
            seq: 30,
            path: "restated/0",
            block: {
              event: 22,
              field: "f2",
              k: 0,
              status: "candidate",
              seen_valid: { from: d("11-02"), to: d("11-20") },
              value: "2600",
              sources: [{ kind: "value", carried: { event: 12, field: "f2", k: 0 } }],
              deps: [{ event: 12, field: "f2", k: 0 }],
            },
          },
        ],
      ]),
    };
    const stretch = (value: string, by: number, from: string, to?: string) => ({
      value,
      sources: [{ kind: "value", carried: { event: by, field: "f2", k: 0 } }],
      valid: { from: d(from), ...(to !== undefined ? { to: d(to) } : {}) },
      deps: [{ event: by, field: "f2", k: 0 }],
    });
    const e: Record<string, JsonValue> = {
      ...event(),
      positions: [
        { seq: 9, path: "text" },
        { seq: SELF, path: "summary" },
      ],
      "restated/0": {
        event: 22,
        field: "f2",
        k: 0,
        status: "applied",
        valid: { from: d("11-02"), to: d("11-20") },
        deps: [],
      },
      "results/0/fields/f2/0": stretch("5000", 12, "10-01", "11-02"),
      "results/0/fields/f2/1": stretch("2600", 22, "11-02", "11-20"),
      "results/0/fields/f2/2": stretch("4000", 15, "11-20"),
    };
    const cs = planDeletionConfirmed(SELF, e, { rows: [row] });
    const r22 = (cs[0] as Extract<Change, { kind: "base_sources_row" }>).rows.find(
      (r) => r[0] === 22,
    ) as readonly unknown[];
    expect(r22.slice(-2)).toEqual([30, "restated/0"]);
  });

  it("an item restated with a new value: its cell closes and opens anew, its interval and giver the same", () => {
    // Nothing of #22 deleted; #15 restated: 4100 now, still #15's item on [11-20, ∞).
    const e: Record<string, JsonValue> = {
      ...event(),
      positions: [
        { seq: 30, path: "text" },
        { seq: SELF, path: "summary" },
      ],
      "restated/0": {
        event: 15,
        field: "f2",
        k: 0,
        status: "applied",
        valid: { from: d("11-10") },
        value: "4100",
        sources: [{ kind: "value", carried: { event: 12, field: "f2", k: 0 } }],
        deps: [{ event: 12, field: "f2", k: 0 }],
      },
      "results/0/fields/f2/0": {
        value: "4100",
        sources: [{ kind: "value", carried: { event: 15, field: "f2", k: 0 } }],
        valid: { from: d("11-20") },
        deps: [{ event: 15, field: "f2", k: 0 }],
      },
    };
    delete e["results/0/fields/f2/1"];
    const cs = planDeletionConfirmed(SELF, e, INPUT);
    const cells = cs.find((c) => c.kind === "cells") as Extract<Change, { kind: "cells" }>;
    expect(cells.close).toEqual([{ field: "f2", valid_from: d("11-20"), rec_from: 22 }]);
    expect(cells.rows.map((r) => [r[2], r[3], r[6], r[11]])).toEqual([
      [d("11-20"), null, 15, "4100"],
    ]);
  });

  it("a premise declaration's business time listed: pending as any block, nothing else differs", () => {
    const listed = { seq: 21, path: "ops/0/premise_valid/0" };
    const e = event();
    const positions = [...(e["positions"] as JsonValue[]), listed];
    const without = planDeletionConfirmed(SELF, event(), INPUT);
    const withIt = planDeletionConfirmed(SELF, { ...e, positions }, INPUT);
    const pending = (cs: readonly Change[]) => cs.filter((c) => c.kind === "pending_blocks");
    const rest = (cs: readonly Change[]) => cs.filter((c) => c.kind !== "pending_blocks");
    expect(pending(withIt)).toMatchObject([{ positions }]);
    expect(rest(withIt)).toEqual(rest(without));
  });

  describe("not applied in this version: refused, not worked out", () => {
    const withPosition = (path: string, seq = 22) => {
      const e = event();
      e["positions"] = [...(e["positions"] as JsonValue[]), { seq, path }];
      return e;
    };
    it("a schema constant's backfill listed", () => {
      stops(
        () => planDeletionConfirmed(SELF, withPosition("backfill/t2/f2/0", 5), INPUT),
        "not_implemented",
        /backfill/,
      );
    });
    it("a result on a schema constant", () => {
      const e = event();
      const changed = {
        ...(e["results/0/fields/f2/0"] as Record<string, JsonValue>),
        sources: [{ kind: "schema_const", sv: 1, field: "f2" }],
      };
      stops(
        () => planDeletionConfirmed(SELF, event({ "results/0/fields/f2/0": changed }), INPUT),
        "not_implemented",
        /schema constant/,
      );
    });
    it("a restatement numbering an item anew", () => {
      stops(
        () =>
          planDeletionConfirmed(
            SELF,
            event({
              "restated/0": {
                event: 12,
                field: "f2",
                k: 3,
                status: "applied",
                valid: { from: d("10-01") },
                deps: [],
              },
            }),
            INPUT,
          ),
        "not_implemented",
        /numbers anew/,
      );
    });
    it("a key field listed on a table with an external key", () => {
      const keyed = {
        ...STATE_TABLE,
        id: "t1",
        time: { type: "none" },
        physical: { table: "t_t1_v1" },
        external_key: ["f2"],
      };
      const row: DeletionRow = {
        ...ROW_IN,
        table: keyed as never,
        rowId: ROW,
        events: [{ seq: 22, op: 21, blocks: { "fields/f2/0": { status: "applied", value: "x" } } }],
        stored: new Map([["22/f2/0", stored("10-01")]]),
        openCells: [],
      };
      const e = event();
      for (const p of Object.keys(e)) if (p.startsWith("results/")) delete e[p];
      stops(() => planDeletionConfirmed(SELF, e, { rows: [row] }), "not_implemented", /key field/);
    });
  });

  describe("a deletion.cancelled", () => {
    // The deletion of #22's source cancelled: the row as #22 had it, every item as last given
    // without the deletion (the caller's `stored`); nothing else pending.
    const cancelRow: DeletionRow = {
      ...ROW_IN,
      // As the deletion left it: #22's cell gone.
      openCells: [
        cell("10-01", "11-10", 12, 40),
        cell("11-10", null, 15, 40),
        {
          field: "f3",
          valid_from: d("10-01"),
          valid_to: null,
          src: null,
          revoked: false,
          no_value: false,
          rec_from: 12,
        },
      ],
      count: 2,
    };
    const cancelled = (over: Record<string, JsonValue> = {}) => ({
      target: { deletion: DELETION, origin: "request" },
      "results/0/target": { table: "t2", entity: ENTITY, outcome: "resegmented" },
      "results/0/fields/f2/0": {
        value: "5000",
        sources: [{ kind: "value", carried: { event: 12, field: "f2", k: 0 } }],
        valid: { from: d("10-01"), to: d("11-02") },
        deps: [{ event: 12, field: "f2", k: 0 }],
      },
      "results/0/fields/f2/1": {
        value: "3000",
        sources: [{ kind: "value", carried: { event: 22, field: "f2", k: 0 } }],
        valid: { from: d("11-02"), to: d("11-20") },
        deps: [{ event: 22, field: "f2", k: 0 }],
      },
      "results/0/fields/f2/2": {
        value: "4000",
        sources: [{ kind: "value", carried: { event: 15, field: "f2", k: 0 } }],
        valid: { from: d("11-20") },
        deps: [{ event: 15, field: "f2", k: 0 }],
      },
      "results/0/existence": { gaps: [{ to: d("10-01") }], deps: [] },
      ...over,
    });
    const FLAG = {
      table_id: "t2",
      row_id: ENTITY,
      flag: "disputed",
      item_id: `pi_${"5".repeat(16)}`,
      fields: '["f2"]',
      spans: null,
    };
    const input = {
      rows: [cancelRow],
      cancelled: SELF,
      sources: [21],
      listed: new Set<string>(),
      restored: [{ id: FLAG.item_id, flag: FLAG }],
    };

    it("the row back, the deletion cancelled, its blocks released, the item put back with its flag", () => {
      const cs = planDeletionCancelled(50, cancelled(), input);
      expect(kinds(cs)).toEqual([
        "base_sources_row",
        "rows_replace",
        "cells",
        "counts_add",
        "deletion_cancel",
        "pending_release",
        "sources_state",
        "item_update",
        "flag_insert",
      ]);
      expect((cs[2] as Extract<Change, { kind: "cells" }>).rows.map((r) => r[5])).toEqual([
        "deletion_cancelled",
        "deletion_cancelled",
        "deletion_cancelled",
      ]);
      expect(cs.slice(4)).toEqual([
        { kind: "deletion_cancel", id: DELETION },
        { kind: "pending_release", deletion_seq: SELF },
        { kind: "sources_state", seqs: [21], state: "present" },
        { kind: "item_update", id: FLAG.item_id, state: "open", version_op: 50 },
        { kind: "flag_insert", row: FLAG },
      ]);
    });

    it("an item's own block still pending under another deletion: out of the row, and the results then disagree", () => {
      stops(
        () =>
          planDeletionCancelled(50, cancelled(), {
            ...input,
            listed: new Set(["22 fields/f2/0"]),
          }),
        "inconsistent",
        /not what the row settles to/,
      );
    });
  });

  describe("a no-value item reaching from an existence gap into a segment where the entity exists (09 §5.9)", () => {
    // Both fields optional: the entity has a value where either has one. A writes note `anote` from
    // 10-01 (#13); B writes note `xnote` from 10-15 (#14, source 21) and title `bval` from 10-20
    // (#16); A undoes its write (#20): note written back as no value on [10-01, 10-15).
    const OPTIONAL = {
      ...STATE_TABLE,
      fields: [
        { id: "f2", name: "title", type: "text", description: "a title" },
        { id: "f3", name: "note", type: "text", description: "a note" },
      ],
    } as const;
    const valued = (
      seq: number,
      f: string,
      value: string,
      source: number,
      from: string,
      to?: string,
    ) => ({
      seq,
      op: seq - 1,
      blocks: {
        target: {
          table: "t2",
          entity: ENTITY,
          intent: "update",
          sv: 1,
          cause: "request",
          op_index: 0,
        },
        [`fields/${f}/0`]: { status: "applied", value },
        [`sources/${f}/0`]: [{ kind: "value", source }],
        [`span/${f}/0`]: { valid: { from: d(from), ...(to !== undefined ? { to: d(to) } : {}) } },
      } as Record<string, JsonValue>,
    });
    const undo = {
      seq: 20,
      op: 19,
      blocks: {
        target: {
          table: "t2",
          entity: ENTITY,
          intent: "update",
          sv: 1,
          cause: "request",
          op_index: 0,
        },
        "fields/f3/0": { status: "applied", no_value: true },
        "span/f3/0": {
          valid: { from: d("10-01"), to: d("10-15") },
          deps: [
            { event: 13, field: "f3", k: 0 },
            { event: 14, field: "f3", k: 0 },
          ],
        },
        revert: { before_op: 12, items: [{ event: 13, field: "f3" }] },
      } as Record<string, JsonValue>,
    };
    const EVENTS = [
      valued(13, "f3", "anote", 11, "10-01"),
      valued(14, "f3", "xnote", 21, "10-15"),
      valued(16, "f2", "bval", 15, "10-20"),
      undo,
    ];
    const at = (
      field: string,
      from: string,
      to: string | null,
      src: { event: number; target: NonNullable<OpenCell["src"]>["target"] } | null,
      noValue = false,
    ): OpenCell => ({
      field,
      valid_from: d(from),
      valid_to: to === null ? null : d(to),
      src: src === null ? null : { ...src, k: 0 },
      revoked: false,
      no_value: noValue,
      rec_from: 20,
    });
    const NOTE = { event: 20, field: "f3", k: 0 };
    /** Note on [10-20, ∞): empty, by #20's no-value item, no source (09 §5.9: a write-back item restated as
     * `no_value` is listed as `value: null`, `sources: []`). */
    const noteStretch = (from = "10-20", sources: JsonValue[] = []) => ({
      value: null,
      sources,
      valid: { from: d(from) },
      deps: [NOTE],
    });

    // The deletion of B's note (source 21): #20 restated onto [10-01, ∞). Note has no value on
    // [10-01, ∞), so the entity has none on [10-01, 10-20) (a gap, its note cell `noValue`) and on
    // [10-20, ∞) has title `bval`, its note empty by the same #20 item.
    const confirmedRow: DeletionRow = {
      ...ROW_IN,
      table: OPTIONAL as never,
      events: EVENTS,
      stored: new Map([
        ["13/f3/0", stored("10-01")],
        ["14/f3/0", stored("10-15")],
        ["16/f2/0", stored("10-20")],
        ["20/f3/0", stored("10-01", "10-15")],
      ]),
      openCells: [
        at("f3", "10-01", "10-15", { event: 20, target: "f3" }, true),
        at("f3", "10-15", null, { event: 14, target: "f3" }),
        at("f2", "10-15", "10-20", null),
        at("f2", "10-20", null, { event: 16, target: "f2" }),
      ],
      count: 2,
      origin: 13,
    };
    const confirmed = (over: Record<string, JsonValue> = {}): Record<string, JsonValue> => ({
      target: {
        deletion: DELETION,
        kind: "privacy",
        due_at: "2026-11-11T05:00:00.000Z",
        sources: [21],
        origin: "request",
      },
      positions: [
        { seq: 21, path: "text" },
        { seq: 14, path: "fields/f3/0" },
        { seq: 14, path: "sources/f3/0" },
        { seq: 14, path: "span/f3/0" },
        { seq: 20, path: "span/f3/0" },
        { seq: SELF, path: "summary" },
      ],
      summary: { hash: "c".repeat(64) },
      "restated/0": { ...NOTE, status: "applied", valid: { from: d("10-01") }, deps: [] },
      "results/0/target": { table: "t2", entity: ENTITY, outcome: "resegmented" },
      "results/0/fields/f3/0": noteStretch(),
      "results/0/existence": { gaps: [{ to: d("10-20") }], deps: [] },
      ...over,
    });

    it("a deletion.confirmed: the note's stretch listed from the segment's start, not the gap's, applies", () => {
      const cs = planDeletionConfirmed(SELF, confirmed(), { rows: [confirmedRow] });
      expect(cs[1]).toMatchObject({
        kind: "rows_replace",
        rows: [[ENTITY, d("10-20"), null, "bval", null]],
      });
    });

    it("the same, the stretch listed from the gap's start: inconsistent", () => {
      stops(
        () =>
          planDeletionConfirmed(
            SELF,
            confirmed({ "results/0/fields/f3/0": noteStretch("10-01") }),
            {
              rows: [confirmedRow],
            },
          ),
        "inconsistent",
        /f3 on .*not what the row settles to/,
      );
    });

    it("the same, the empty stretch written as carried from the no-value item, not with no source: inconsistent", () => {
      // 09 §5.9: an empty stretch a no-value item gives is `sources: []`; carried from it would read
      // as an explicit clearing that item made.
      stops(
        () =>
          planDeletionConfirmed(
            SELF,
            confirmed({
              "results/0/fields/f3/0": noteStretch("10-20", [
                { kind: "value", carried: NOTE } as JsonValue,
              ]),
            }),
            { rows: [confirmedRow] },
          ),
        "inconsistent",
        /f3 on .*not what the row settles to/,
      );
    });

    it("the same, the empty stretch naming a giver that is not the row's: inconsistent", () => {
      const wrong = [{ kind: "value", carried: { event: 14, field: "f3", k: 0 } }];
      stops(
        () =>
          planDeletionConfirmed(
            SELF,
            confirmed({ "results/0/fields/f3/0": noteStretch("10-20", wrong) }),
            { rows: [confirmedRow] },
          ),
        "inconsistent",
        /f3 on .*not what the row settles to/,
      );
    });

    // A deletion D of B's title (source 15) confirmed; then E, the deletion of B's note (source
    // 21), restating #20 onto [10-01, ∞); D cancelled while E is pending. The entity, without a
    // value anywhere while both stood, has title `bval` on [10-20, ∞) again; note as above.
    const cancelRow: DeletionRow = {
      ...confirmedRow,
      // The judgement without D: E's.
      stored: new Map([
        ["13/f3/0", stored("10-01")],
        ["16/f2/0", stored("10-20")],
        ["20/f3/0", stored("10-01")],
      ]),
      openCells: [at("f3", "10-01", null, { event: 20, target: "f3" }, true)],
      count: 0,
    };
    const cancelInput = {
      rows: [cancelRow],
      cancelled: 30,
      sources: [15],
      listed: new Set(["14 fields/f3/0", "14 sources/f3/0", "14 span/f3/0", "20 span/f3/0"]),
      restored: [],
    };
    const cancelledEvent = (over: Record<string, JsonValue> = {}) => ({
      target: { deletion: DELETION, origin: "request" },
      "results/0/target": { table: "t2", entity: ENTITY, outcome: "resegmented" },
      "results/0/fields/f2/0": {
        value: "bval",
        sources: [{ kind: "value", carried: { event: 16, field: "f2", k: 0 } }],
        valid: { from: d("10-20") },
        deps: [{ event: 16, field: "f2", k: 0 }],
      },
      "results/0/fields/f3/0": noteStretch(),
      "results/0/existence": { gaps: [{ to: d("10-20") }], deps: [] },
      ...over,
    });

    it("a deletion.cancelled bringing the segment back: the note's stretch from the segment's start applies", () => {
      const cs = planDeletionCancelled(50, cancelledEvent(), cancelInput);
      expect(cs[1]).toMatchObject({
        kind: "rows_replace",
        rows: [[ENTITY, d("10-20"), null, "bval", null]],
      });
    });

    it("the same cancellation, the stretch listed from the gap's start: inconsistent", () => {
      stops(
        () =>
          planDeletionCancelled(
            50,
            cancelledEvent({ "results/0/fields/f3/0": noteStretch("10-01") }),
            cancelInput,
          ),
        "inconsistent",
        /f3 on .*not what the row settles to/,
      );
    });

    /** Note empty by #20's no-value item, no source, on `[from, to)`. */
    const emptyNote = (from: string, to?: string) => ({
      value: null,
      sources: [],
      valid: { from: d(from), ...(to !== undefined ? { to: d(to) } : {}) },
      deps: [NOTE],
    });

    describe("the gap on the right: the no-value item running from the segment on into the gap after it", () => {
      // Title `bval` on [10-01, 10-20) only (#16). Before: the entity has a value on [10-01, ∞)
      // (title, then B's note). The deletion of B's note (source 21) restates #20 onto [10-01, ∞):
      // the entity keeps [10-01, 10-20), its note empty by #20, and has no value from 10-20 on,
      // where #20's cell is `noValue`.
      const rightRow: DeletionRow = {
        ...confirmedRow,
        events: [
          valued(13, "f3", "anote", 11, "10-01"),
          valued(14, "f3", "xnote", 21, "10-15"),
          valued(16, "f2", "bval", 15, "10-01", "10-20"),
          undo,
        ],
        stored: new Map([
          ["13/f3/0", stored("10-01")],
          ["14/f3/0", stored("10-15")],
          ["16/f2/0", stored("10-01", "10-20")],
          ["20/f3/0", stored("10-01", "10-15")],
        ]),
        openCells: [
          at("f3", "10-01", "10-15", { event: 20, target: "f3" }),
          at("f3", "10-15", null, { event: 14, target: "f3" }),
          at("f2", "10-01", "10-20", { event: 16, target: "f2" }),
          at("f2", "10-20", null, null),
        ],
        count: 3,
      };
      const rightConfirmed = (over: Record<string, JsonValue> = {}) =>
        confirmed({
          "results/0/fields/f3/0": emptyNote("10-01", "10-20"),
          "results/0/existence": { gaps: [{ to: d("10-01") }, { from: d("10-20") }], deps: [] },
          ...over,
        });

      it("a deletion.confirmed: the note's stretch listed up to the segment's end, the gap's start, applies", () => {
        const cs = planDeletionConfirmed(SELF, rightConfirmed(), { rows: [rightRow] });
        expect(cs[1]).toMatchObject({
          kind: "rows_replace",
          rows: [[ENTITY, d("10-01"), d("10-20"), "bval", null]],
        });
      });

      it("the same, the stretch listed up to the no-value item's end, into the gap: inconsistent", () => {
        stops(
          () =>
            planDeletionConfirmed(
              SELF,
              rightConfirmed({ "results/0/fields/f3/0": emptyNote("10-01") }),
              { rows: [rightRow] },
            ),
          "inconsistent",
          /f3 on .*not what the row settles to/,
        );
      });
    });

    describe("the same no-value item on both sides of a gap: a segment, a gap, a segment", () => {
      // Title `bval` on [10-01, 10-10) (#16) and `cval` from 10-20 (#17). Before: the entity has a
      // value on [10-01, 10-10) and from 10-15 (B's note), none on [10-10, 10-15), where #20's
      // cell is `noValue`. The deletion of B's note restates #20 onto [10-01, ∞): two segments,
      // [10-01, 10-10) and [10-20, ∞), each with its note empty by #20, and the gap between them.
      const bothRow: DeletionRow = {
        ...confirmedRow,
        events: [
          valued(13, "f3", "anote", 11, "10-01"),
          valued(14, "f3", "xnote", 21, "10-15"),
          valued(16, "f2", "bval", 15, "10-01", "10-10"),
          valued(17, "f2", "cval", 16, "10-20"),
          undo,
        ],
        stored: new Map([
          ["13/f3/0", stored("10-01")],
          ["14/f3/0", stored("10-15")],
          ["16/f2/0", stored("10-01", "10-10")],
          ["17/f2/0", stored("10-20")],
          ["20/f3/0", stored("10-01", "10-15")],
        ]),
        openCells: [
          at("f3", "10-01", "10-10", { event: 20, target: "f3" }),
          at("f3", "10-10", "10-15", { event: 20, target: "f3" }, true),
          at("f3", "10-15", null, { event: 14, target: "f3" }),
          at("f2", "10-01", "10-10", { event: 16, target: "f2" }),
          at("f2", "10-15", "10-20", null),
          at("f2", "10-20", null, { event: 17, target: "f2" }),
        ],
        count: 3,
      };
      const bothConfirmed = (over: Record<string, JsonValue> = {}) =>
        confirmed({
          "results/0/fields/f3/0": emptyNote("10-01", "10-10"),
          "results/0/fields/f3/1": emptyNote("10-20"),
          "results/0/existence": {
            gaps: [{ to: d("10-01") }, { from: d("10-10"), to: d("10-20") }],
            deps: [],
          },
          ...over,
        });

      it("a deletion.confirmed: one note stretch per segment, the gap between them not listed, applies", () => {
        const cs = planDeletionConfirmed(SELF, bothConfirmed(), { rows: [bothRow] });
        expect(cs[1]).toMatchObject({
          kind: "rows_replace",
          rows: [
            [ENTITY, d("10-01"), d("10-10"), "bval", null],
            [ENTITY, d("10-20"), null, "cval", null],
          ],
        });
      });

      it("the same, one note stretch listed across the gap: inconsistent", () => {
        const across = { ...bothConfirmed({ "results/0/fields/f3/0": emptyNote("10-01") }) };
        delete across["results/0/fields/f3/1"];
        stops(
          () => planDeletionConfirmed(SELF, across, { rows: [bothRow] }),
          "inconsistent",
          /f3 on .*not what the row settles to/,
        );
      });
    });
  });
});
