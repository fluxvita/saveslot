// The kernel's indexes on a base table, from its compiled definition (02-architecture §8
// «The kernel's indexes from the schema»): which indexes, their definitions, their names.

import { createHash } from "node:crypto";
import type { CompiledBaseTable } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { indexAlignment, indexName, indexSet } from "./indexes.ts";
import { COMPILED_V1 } from "./slot.fixture.ts";

const [t1, t2, , t4] = COMPILED_V1.tables as unknown as [
  CompiledBaseTable,
  CompiledBaseTable,
  CompiledBaseTable,
  CompiledBaseTable,
];

const statements = (t: CompiledBaseTable) => [...indexSet(t).values()];

/** An event table whose duplicate keys hold a text, a zoned_datetime and a ref field. */
const keyed = {
  ...(t1 as CompiledBaseTable),
  id: "t7",
  physical: { table: "t_t7_v2" },
  duplicate_keys: [["f4", "f8"], ["f9"]],
} as unknown as CompiledBaseTable;

describe("which indexes a table has", () => {
  it("an event table: its time field descending, then row ID, over rows not revoked; a group of duplicate keys; a ref field; the version table's record interval", () => {
    expect(statements(t1)).toEqual([
      'CREATE INDEX "t_t1_v1__i_81d4a26d3debe447" ON "t_t1_v1" ("f_f1" DESC NULLS LAST, row_id ASC NULLS LAST) WHERE NOT revoked;',
      'CREATE INDEX "t_t1_v1__i_fa5ff2d55dbd345b" ON "t_t1_v1" ("f_f1" ASC NULLS LAST, "f_f2" ASC NULLS LAST, "f_f3" ASC NULLS LAST) WHERE NOT revoked;',
      'CREATE INDEX "t_t1_v1__i_256d433d2960a21e" ON "t_t1_v1" ("f_f9" ASC NULLS LAST) WHERE NOT revoked;',
      'CREATE INDEX "t_t1_v1__ver__i_add2c737fe442f08" ON "t_t1_v1__ver" (rec_from ASC NULLS LAST);',
      'CREATE INDEX "t_t1_v1__ver__i_26ad8f422d1fe45a" ON "t_t1_v1__ver" (rec_to ASC NULLS LAST);',
    ]);
  });

  it("a state table: the stretch end, unconditioned", () => {
    expect(statements(t2)).toEqual([
      'CREATE INDEX "t_t2_v1__i_1f2b0fd7dd29be1a" ON "t_t2_v1" (valid_to ASC NULLS LAST);',
      'CREATE INDEX "t_t2_v1__ver__i_add2c737fe442f08" ON "t_t2_v1__ver" (rec_from ASC NULLS LAST);',
      'CREATE INDEX "t_t2_v1__ver__i_26ad8f422d1fe45a" ON "t_t2_v1__ver" (rec_to ASC NULLS LAST);',
    ]);
  });

  it("a timeless table: its latest version descending, then row ID, over rows not revoked", () => {
    expect(statements(t4)[0]).toBe(
      'CREATE INDEX "t_t4_v1__i_3ed12df8a200612c" ON "t_t4_v1" (last_ver DESC NULLS LAST, row_id ASC NULLS LAST) WHERE NOT revoked;',
    );
  });

  it("in a group of duplicate keys a text field is its SHA-256, a zoned_datetime its instant and its zone", () => {
    const s = statements(keyed);
    expect(s).toContain(
      `CREATE INDEX "${indexName("t_t7_v2", `(saveslot_text_sha256("f_f4") ASC NULLS LAST, "f_f8" ASC NULLS LAST, "f_f8__zone" ASC NULLS LAST) WHERE NOT revoked`)}" ON "t_t7_v2" (saveslot_text_sha256("f_f4") ASC NULLS LAST, "f_f8" ASC NULLS LAST, "f_f8__zone" ASC NULLS LAST) WHERE NOT revoked;`,
    );
  });

  it("two meanings asking for one definition give one index: a group of one ref field is the ref field's index", () => {
    const s = statements(keyed);
    expect(s.filter((x) => x.includes('("f_f9" ASC NULLS LAST) WHERE NOT revoked'))).toHaveLength(
      1,
    );
    expect(new Set(indexSet(keyed).keys()).size).toBe(s.length);
  });

  it("a ref field of a state table is indexed over every row", () => {
    const st = {
      ...(t2 as CompiledBaseTable),
      fields: [...(t2 as CompiledBaseTable).fields, { ...(t1 as CompiledBaseTable).fields[8] }],
    } as unknown as CompiledBaseTable;
    expect(statements(st)).toContain(
      `CREATE INDEX "${indexName("t_t2_v1", '("f_f9" ASC NULLS LAST)')}" ON "t_t2_v1" ("f_f9" ASC NULLS LAST);`,
    );
  });
});

describe("an index's name", () => {
  it("is the table's, then the first 16 hexadecimal characters of the SHA-256 of the definition", () => {
    const body = '("f_f9" ASC NULLS LAST) WHERE NOT revoked';
    const h = createHash("sha256").update(body, "utf8").digest("hex").slice(0, 16);
    expect(indexName("t_t1_v1", body)).toBe(`t_t1_v1__i_${h}`);
  });

  it("the same group of fields on the column and on its hash are two names", () => {
    expect(indexName("t_t1_v1", '("f_f4" ASC NULLS LAST)')).not.toBe(
      indexName("t_t1_v1", `(saveslot_text_sha256("f_f4") ASC NULLS LAST)`),
    );
  });

  it("the longest is within PostgreSQL's 63 bytes", () => {
    const name = indexName("t_t999999999_v999999999__ver", "(rec_to ASC NULLS LAST)");
    expect(name.length).toBe(48);
  });

  it("does not depend on where a group stands among the table's duplicate keys", () => {
    const one = { ...keyed, duplicate_keys: [["f4", "f8"]] } as unknown as CompiledBaseTable;
    const two = {
      ...keyed,
      duplicate_keys: [["f2"], ["f4", "f8"]],
    } as unknown as CompiledBaseTable;
    const named = (t: CompiledBaseTable) =>
      [...indexSet(t)].filter(([, s]) => s.includes("sha256")).map(([n]) => n);
    expect(named(two)).toEqual(named(one));
  });
});

describe("a table kept across a switch", () => {
  it("drops the indexes only the old definition has and builds those only the new one has", () => {
    const before = { ...(t1 as CompiledBaseTable), duplicate_keys: [["f1", "f2", "f3"]] };
    const after = { ...(t1 as CompiledBaseTable), duplicate_keys: [["f5"]] };
    const [old] = [...indexSet(before as never)].filter(([, s]) => s.includes('"f_f3"'));
    const [now] = [...indexSet(after as never)].filter(([, s]) => s.includes('("f_f5"'));
    expect(indexAlignment(before as never, after as never)).toEqual([
      `DROP INDEX "${old?.[0]}";`,
      now?.[1],
    ]);
  });

  it("with the same definition, nothing", () => {
    expect(indexAlignment(t1 as CompiledBaseTable, t1 as CompiledBaseTable)).toEqual([]);
  });
});
