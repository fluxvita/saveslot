// When apply takes a live write's recomputed partition (./recomputed.ts): the table, rule, rule
// version and key the event names, and a rule that reads no derived table.

import type {
  CompiledDerivedTable,
  CompiledSchema,
  JsonValue,
} from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import type { RecomputedPartition } from "../rules/index.ts";
import { takeRecomputed } from "./recomputed.ts";

/** A derived table t9 by rule r1 v1 over `reads`, in a schema with a base t1 and a derived t8. */
function fixture(reads: string) {
  const table = {
    id: "t9",
    kind: "derived",
    rule: { id: "r1", version: 1, depends_on: [{ table: reads }] },
  } as unknown as CompiledDerivedTable;
  const schema = {
    tables: [{ id: "t1", kind: "base" }, { id: "t8", kind: "derived" }, table],
  } as unknown as CompiledSchema;
  return { table, schema };
}

const key: JsonValue = ["2026-11-02"];
const given: RecomputedPartition = {
  table: "t9",
  rule: "r1",
  ruleVersion: 1,
  key: '["2026-11-02"]',
  rows: [],
};

describe("takeRecomputed", () => {
  it("takes the partition given for the event's table, rule, rule version and key", () => {
    const { table, schema } = fixture("t1");
    expect(takeRecomputed(schema, table, given, key)).toBe(given);
  });

  it("takes none when nothing is given, or it is of another table, rule, version or key", () => {
    const { table, schema } = fixture("t1");
    expect(takeRecomputed(schema, table, undefined, key)).toBeUndefined();
    for (const other of [
      { ...given, table: "t16" },
      { ...given, rule: "r2" },
      { ...given, ruleVersion: 2 },
      { ...given, key: '["2026-11-03"]' },
    ])
      expect(takeRecomputed(schema, table, other, key)).toBeUndefined();
  });

  it("takes none for a rule that reads a derived table, whatever matches", () => {
    const { table, schema } = fixture("t8");
    expect(takeRecomputed(schema, table, given, key)).toBeUndefined();
  });
});
