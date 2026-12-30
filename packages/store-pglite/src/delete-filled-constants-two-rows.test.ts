// A schema switch fills a constant into every row of a table that lacks one, and what a block names
// of it (`deps`: the switch, the field, which of the entity's) does not say whose it is. A deletion
// that takes one row's constant away leaves every other row's blocks alone. Fictional data.

import { query } from "@fluxvita/saveslot-kernel";
import { constantsNamedForTests } from "@fluxvita/saveslot-kernel/testing";
import { describe, expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  end,
  entity,
  FILLED,
  finish,
  HOW,
  preview,
  rows,
  s,
  same,
  say,
  seenNow,
  shown,
  start,
  T,
  text,
  useFilledConstants,
  ver,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

/** The last deletion's list, with the row of each event that has one. */
const listed = async () => {
  const [p] = await rows(
    "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions' ORDER BY c.seq DESC LIMIT 1",
  );
  const positions = JSON.parse(p.body) as { seq: number; path: string }[];
  const on = await rows<{ seq: unknown; target_row: string | null }>(
    "SELECT seq, target_row FROM log_events WHERE seq = ANY($1)",
    [positions.map((x) => x.seq)],
  );
  const row = new Map(on.map((x) => [Number(x.seq), x.target_row]));
  return positions.map((x) => ({ ...x, row: row.get(x.seq) ?? null }));
};
const insert = async (words: string, from: string, set: Any): Promise<string> =>
  (await w(words, [{ table: "budget", intent: "insert", valid_from: from, set }])).ops[0].target
    .entity;
/** Two entities filled by one switch, and a write on the first whose end is its own constant's. */
const made = async (named: boolean) => {
  await draft([budget([AMOUNT, text("owner")])]);
  await start("said one", "2026-01-03", { amount: "a1" });
  await say("said two", {
    valid_from: "2026-05-13",
    valid_to: "2026-07-12",
    set: { owner: "o2" },
  });
  const other = await insert("said other", "2026-01-05", { amount: "b1" });
  await draft([budget([AMOUNT, FILLED])]);
  // As releases before 0.7.0 wrote them, the constant named in the interval's block.
  constantsNamedForTests(named);
  await say(
    "said over",
    { valid_from: "2026-04-08", acknowledge: ["overwrite"], set: { owner: "o3" } },
    await seenNow(),
  );
  constantsNamedForTests(false);
  return { mine: entity, other };
};

describe.each([
  ["by this version", false],
  ["by an earlier release", true],
])("written %s", (_by, named) => {
  it.each(HOW)(
    "the source of one row deleted: nothing of the other listed, %s",
    async (how) => {
      const { mine, other } = await made(named);
      const [{ n }] = await rows(
        "SELECT count(*) AS n FROM block_deps d JOIN log_events e ON e.seq = d.dep_event WHERE e.type = 'schema.switched'",
      );
      expect(Number(n) > 0).toBe(named);
      const before = await shown();
      const { id, fills } = await drop("said other");
      expect(fills).toBe(1);
      const list = await listed();
      expect(list.filter((x) => x.row === mine)).toEqual([]);
      expect(list.some((x) => x.row === other)).toBe(true);
      await same();
      const kept = before.filter((x) => !x.includes("b1"));
      expect(await shown()).toEqual(kept);
      await end(how, id);
      expect(await shown()).toEqual(how === "executed" ? kept : before);
      await same();
    },
    T,
  );

  it.each(HOW)(
    "the row's own constant gone: what names it is listed as before, %s",
    async (how) => {
      const { mine, other } = await made(named);
      const { id } = await drop("said two");
      const list = await listed();
      expect(list.some((x) => x.row === mine && x.path.startsWith("span/"))).toBe(true);
      expect(list.filter((x) => x.row === other)).toEqual([]);
      await same();
      await end(how, id);
      await same();
    },
    T,
  );
});

it.each(HOW)(
  "one source with words of a filled row and of another table's: both go, %s",
  async (how) => {
    const travel = { ...budget([AMOUNT]), name: "travel" };
    await draft([budget([AMOUNT, text("owner")]), structuredClone(travel)]);
    await start("said one", "2026-01-03", { amount: "a1" });
    const both = await w("said both", [
      {
        table: "budget",
        entity,
        ver,
        intent: "update",
        valid_from: "2026-05-13",
        valid_to: "2026-07-12",
        set: { owner: "medlar" },
      },
      { table: "travel", intent: "insert", valid_from: "2026-02-04", set: { amount: "tfirst" } },
    ]);
    const trip = both.ops[1].target.entity;
    await w("said later", [
      {
        table: "travel",
        entity: trip,
        ver: both.ops[1].ver,
        intent: "update",
        valid_from: "2026-03-09",
        set: { amount: "tkept" },
      },
    ]);
    await draft([budget([AMOUNT, FILLED]), structuredClone(travel)]);
    const amounts = async () =>
      (
        (await query(s.store, ctx(), {
          table: "travel",
          entity: trip,
          valid_during: ["2026-01-01", null],
        } as never)) as Any
      ).rows.map((x: Any) => x.values.amount);
    const before = [await shown(), await amounts()];
    expect(before[1]).toEqual(["tfirst", "tkept"]);
    const { id, fills } = await drop("said both");
    expect(fills).toBe(2);
    expect(await amounts()).toEqual(["tkept"]);
    await finish(how, id, [
      "said both",
      "tfirst",
      "medlar",
      "2026-05-13",
      "2026-07-12",
      "2026-02-04",
    ]);
    if (how === "cancelled") expect([await shown(), await amounts()]).toEqual(before);
  },
  T,
);

// A premise's days taken from the write's own interval, as releases before 0.7.0 recorded them. A
// deletion on the row that declares a premise is refused for the row, whatever its blocks name
// (`premise`); one on another row the same switch filled is no matter of that premise.
it(
  "a premise's days end where the row's constant does: another row's source goes, this row's is refused",
  async () => {
    await draft([budget([AMOUNT, text("owner")])]);
    await start("said one", "2026-01-03", { amount: "a1" });
    await say("said two", {
      valid_from: "2026-05-13",
      valid_to: "2026-07-12",
      set: { owner: "o2" },
    });
    const rests = await w("said rests", [
      { table: "budget", intent: "insert", valid_from: "2026-01-07", set: { amount: "p1" } },
    ]);
    await insert("said other", "2026-01-05", { amount: "quince" });
    await draft([budget([AMOUNT, FILLED])]);
    const on = rests.ops[0].target.entity;
    const seen: Any = await query(s.store, ctx(), { table: "budget", entity: on } as never);
    constantsNamedForTests(true);
    await say(
      "said over",
      {
        valid_from: "2026-04-08",
        acknowledge: ["overwrite"],
        set: { owner: "o3" },
        premises: [{ table: "budget", entity: on, ver: seen.rows[0].ver }],
      },
      await seenNow(),
    );
    constantsNamedForTests(false);
    const named = await rows(
      `SELECT 1 FROM block_deps d JOIN log_events e ON e.seq = d.dep_event
       WHERE d.path LIKE 'ops/%/premise_valid/%' AND e.type = 'schema.switched'`,
    );
    expect(named).toHaveLength(1);
    await expect(preview("said two")).rejects.toMatchObject({
      detail: { reason: "not_implemented", kind: "premise" },
    });
    const { id } = await drop("said other");
    await finish("executed", id, ["said other", "quince", "2026-01-05"]);
  },
  T,
);
