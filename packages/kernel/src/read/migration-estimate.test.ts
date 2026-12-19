// The estimated pause of a migration (`rebuildEstimate`): each cell of a rebuilt table is counted
// once, the build going through the rows once before the switch takes the built tables over.

import type { CompiledSchema } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import type { ReadTx } from "../store/ports.ts";
import { REBUILD_SECONDS_PER_CELL, rebuildEstimate } from "./migration-estimate.ts";

const schema = (tables: { id: string; kind: string; table: string }[]) =>
  ({
    tables: tables.map((t) => ({ id: t.id, kind: t.kind, physical: { table: t.table } })),
  }) as unknown as CompiledSchema;

/** A read transaction whose version tables hold `cells` cells each, recording what it was asked. */
function cellsTx(cells: Record<string, number>): ReadTx & { asked: unknown[][] } {
  const asked: unknown[][] = [];
  return {
    asked,
    query: async <R>(sql: string, params?: readonly unknown[]) => {
      const name = /FROM "([^"]+)__ver"/.exec(sql)?.[1] ?? "";
      asked.push([name, ...(params ?? [])]);
      return { rows: [{ n: String(cells[name] ?? 0) }] as R[] } as never;
    },
  };
}

describe("rebuildEstimate", () => {
  it("10,000 cells in a rebuilt table: one pass of them, 5 seconds", async () => {
    const tx = cellsTx({ t_t1_v1: 10_000 });
    const s = await rebuildEstimate(
      tx,
      schema([{ id: "t1", kind: "base", table: "t_t1_v1" }]),
      schema([{ id: "t1", kind: "base", table: "t_t1_v2" }]),
      42,
    );
    expect(REBUILD_SECONDS_PER_CELL).toBe(0.0005);
    expect(s).toBe(5);
    expect(tx.asked).toEqual([["t_t1_v1", 42]]);
  });

  it("the cells of every rebuilt table added up; a table kept and a derived one not counted", async () => {
    const tx = cellsTx({ t_t1_v1: 10_000, t_t2_v3: 30_000, t_t3_v1: 1_000_000 });
    const s = await rebuildEstimate(
      tx,
      schema([
        { id: "t1", kind: "base", table: "t_t1_v1" },
        { id: "t2", kind: "base", table: "t_t2_v3" },
        { id: "t3", kind: "base", table: "t_t3_v1" },
        { id: "d1", kind: "derived", table: "d_d1_v1" },
      ]),
      schema([
        { id: "t1", kind: "base", table: "t_t1_v2" },
        { id: "t2", kind: "base", table: "t_t2_v4" },
        { id: "t3", kind: "base", table: "t_t3_v1" },
        { id: "d1", kind: "derived", table: "d_d1_v2" },
      ]),
      7,
    );
    expect(s).toBe(20);
    expect(tx.asked.map((x) => x[0])).toEqual(["t_t1_v1", "t_t2_v3"]);
  });

  it("a rebuilt table with no cells: none; a few cells: at least a second", async () => {
    const before = schema([{ id: "t1", kind: "base", table: "t_t1_v1" }]);
    const after = schema([{ id: "t1", kind: "base", table: "t_t1_v2" }]);
    expect(await rebuildEstimate(cellsTx({}), before, after, 1)).toBeUndefined();
    expect(await rebuildEstimate(cellsTx({ t_t1_v1: 3 }), before, after, 1)).toBe(1);
  });
});
