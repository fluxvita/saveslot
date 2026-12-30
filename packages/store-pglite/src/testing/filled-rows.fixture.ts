// One switch that fills a constant `backfill` into two rows, of one table or of two, and blocks on
// each that name it: the switch, the field and which of the row's, which are the same on both.
// Written by this version in the tests, and by release 0.7.0-rc.0 in
// packages/test-backend/fixtures/filled-rows/. Fictional values.

import {
  A,
  AMOUNT,
  type Any,
  B,
  budget,
  draft,
  FILLED,
  type Op,
  rows,
  text,
  w,
} from "./filled-constants.fixture.ts";

export interface FilledRow {
  readonly table: string;
  readonly entity: string;
  ver: string;
}
export const WHERE = ["two rows", "two tables"] as const;

/** A write to `row`, saying `words`, that saw `seen`. */
export const sayOf = async (
  row: FilledRow,
  words: string,
  op: Op,
  actor?: string,
  seen = row.ver,
) => {
  const r: Any = await w(
    words,
    [{ table: row.table, entity: row.entity, ver: seen, intent: "update", ...op }],
    actor,
  );
  row.ver = r.ops[0].ver ?? row.ver;
};

/** One table's two rows, `<name>gap` as in `filledRows`; a write on the first that rests on a third row, its days ending where the filled stretch does. */
export const premisedRows = async (): Promise<[FilledRow, FilledRow]> => {
  await draft([budget([AMOUNT, text("owner")])]);
  const begin = async (name: string): Promise<FilledRow> => {
    const r: Any = await w(`we said ${name}base`, [
      {
        table: "budget",
        intent: "insert",
        valid_from: "2026-01-01",
        set: { amount: name, owner: "ann" },
      },
    ]);
    return { table: "budget", entity: r.ops[0].target.entity, ver: r.ops[0].ver };
  };
  const [one, two, seen] = [await begin("one"), await begin("two"), await begin("seen")];
  const gap = (from: string, to: string) => ({
    valid_from: from,
    valid_to: to,
    set: { owner: null },
  });
  await sayOf(one, "we said onegap", gap("2026-03-02", "2026-04-03"));
  await sayOf(two, "we said twogap", gap("2026-06-04", "2026-07-05"));
  await draft([budget([AMOUNT, FILLED])]);
  await sayOf(one, "we said onepremised", {
    valid_from: "2026-03-25",
    valid_to: "next_change",
    set: { owner: "dan" },
    premises: [{ table: "budget", entity: seen.entity, ver: seen.ver }],
  });
  return [one, two];
};

/** The two rows: of each, `<name>gap` stated the days filled, March 2nd to April 3rd or June 4th to July 5th. */
export const filledRows = async (
  where: (typeof WHERE)[number],
): Promise<[FilledRow, FilledRow]> => {
  // Each table its own fields: a document is JSON, where no two share an object.
  const tables = (fields: readonly Op[]) =>
    (where === "two rows" ? ["budget"] : ["budget", "travel"]).map((name) => ({
      ...budget(structuredClone(fields)),
      name,
    }));
  await draft(tables([AMOUNT, text("owner")]));
  const begin = async (name: string, table: string): Promise<FilledRow> => {
    const r: Any = await w(`we said ${name}base`, [
      { table, intent: "insert", valid_from: "2026-01-01", set: { amount: name, owner: "ann" } },
    ]);
    return { table, entity: r.ops[0].target.entity, ver: r.ops[0].ver };
  };
  const one = await begin("one", "budget");
  const two = await begin("two", where === "two rows" ? "budget" : "travel");
  const gap = (from: string, to: string) => ({
    valid_from: from,
    valid_to: to,
    set: { owner: null },
  });
  await sayOf(one, "we said onegap", gap("2026-03-02", "2026-04-03"));
  await sayOf(two, "we said twogap", gap("2026-06-04", "2026-07-05"));
  const stale = [one.ver, two.ver];
  await draft(tables([AMOUNT, FILLED]));
  for (const [i, row, name, m, next] of [
    [0, one, "one", "03", "04"],
    [1, two, "two", "06", "07"],
  ] as const) {
    // Its end is the filled stretch's; another writer asks to undo it.
    await sayOf(row, `we said ${name}end`, {
      valid_from: `2026-${m}-25`,
      valid_to: "next_change",
      set: { owner: "dan" },
    });
    const [last] = await rows("SELECT max(op) AS op FROM log_events");
    await w(
      `we said ${name}undo`,
      [{ table: row.table, entity: row.entity, revert: { undo: Number(last.op) } }],
      B,
    );
    // Not having seen that: a conflict, over the constant and over it.
    await sayOf(
      row,
      `we said ${name}stale`,
      { valid_from: `2026-${m}-20`, valid_to: `2026-${m}-27`, set: { owner: "eve" } },
      undefined,
      stale[i],
    );
    // Another writer over the filled stretch's end, acknowledged.
    await sayOf(
      row,
      `we said ${name}over`,
      {
        valid_from: `2026-${m}-28`,
        valid_to: `2026-${next}-12`,
        acknowledge: ["overwrite"],
        set: { owner: "fay" },
      },
      A,
    );
  }
  return [one, two];
};
