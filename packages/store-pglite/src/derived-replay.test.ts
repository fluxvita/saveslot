// The log of a slot with a derived table, once deletions of what it read are carried out (#1634;
// 09-event-format §5.7 `write.derived`, `apply`): it replays from empty, and its export imports in
// both modes, to the derived rows the store has, `ver` included. A derived write that a deletion
// does not explain still stops the replay. Fictional data.

import { importIntoStaging, reconcileLog } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DerivedHistory, type Step, type Value } from "./testing/derived-history.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";

const T = 240_000;
let h: DerivedHistory;
beforeAll(async () => {
  h = await DerivedHistory.open();
}, T);
afterAll(async () => {
  await h?.close();
}, T);

const insert = (day: number, kcal: number): Step => ({ do: "insert", day, kcal });
const correct = (row: number, to: { day?: number; kcal?: number }): Step => ({
  do: "correct",
  row,
  ...to,
});
const revoke = (row: number): Step => ({ do: "revoke", row });
const deleted = (write: number): Step => ({ do: "delete", write });
const carryOut: Step = { do: "carryOut", pending: 0 };

/** Each history, and what `daily` has after it: the totals by day. */
const HISTORIES: readonly {
  readonly name: string;
  readonly value?: Value;
  readonly steps: readonly Step[];
  readonly daily: readonly number[];
}[] = [
  {
    name: "a day whose first row's source is deleted, a later row still there",
    steps: [insert(0, 100), insert(0, 7), deleted(0)],
    daily: [7],
  },
  {
    name: "a day emptied by a revoke, the source of its other write deleted",
    steps: [insert(0, 100), insert(0, 7), revoke(0), revoke(1), deleted(1), deleted(0)],
    daily: [],
  },
  {
    name: "a write that moved a row out of a day it had alone",
    steps: [insert(0, 100), correct(0, { day: 1 }), correct(0, { day: 2 }), deleted(1)],
    daily: [100],
  },
  {
    name: "a write that moved a row out of a day with another row, moved on since",
    steps: [
      insert(0, 100),
      insert(0, 7),
      correct(0, { day: 1 }),
      correct(0, { day: 2 }),
      deleted(2),
    ],
    daily: [7, 100],
  },
  {
    name: "a write that moved a row out of a day with another row, revoked since",
    steps: [insert(0, 100), insert(0, 7), correct(0, { day: 1 }), revoke(0), deleted(2)],
    daily: [7],
  },
  {
    // The 5 leaves day 0 and a 9 comes, neither changing its maximum then, 9: no derived write.
    name: "changes that left a group's result as it was, and change it without what was deleted",
    value: "max",
    steps: [
      insert(0, 5),
      insert(1, 9),
      correct(1, { day: 0 }),
      correct(0, { day: 2 }),
      insert(0, 9),
      correct(1, { day: 1 }),
      deleted(2),
    ],
    daily: [9, 9, 5],
  },
  {
    // Without the correction down to 1, day 0 has 900 and 900 for a while, which the rule fails on.
    name: "a rule that fails on what is left for a while",
    value: "scaled",
    steps: [insert(0, 900), correct(0, { kcal: 1 }), insert(0, 900), revoke(1), deleted(1)],
    daily: [900e16],
  },
  {
    name: "two deletions, the second of what was written before the first",
    steps: [
      insert(0, 100),
      insert(0, 7),
      correct(0, { day: 1 }),
      insert(1, 11),
      deleted(2),
      insert(0, 13),
      deleted(1),
    ],
    daily: [113, 11],
  },
  {
    name: "a rule changed between the write and its deletion",
    steps: [
      insert(0, 300),
      insert(0, 200),
      correct(0, { day: 1 }),
      { do: "switch" },
      correct(0, { day: 2 }),
      deleted(2),
    ],
    daily: [200, 300],
  },
  {
    name: "an optional field added, then the source of a day's first row deleted",
    steps: [insert(0, 100), insert(0, 7), { do: "addField" }, deleted(0)],
    daily: [7],
  },
  {
    name: "an optional field added, then the write that had moved a row to another day deleted",
    steps: [insert(0, 100), correct(0, { day: 1 }), { do: "addField" }, deleted(1)],
    daily: [100],
  },
  {
    name: "an optional field added between the moves of a row, the first of them deleted",
    steps: [
      insert(0, 100),
      insert(0, 7),
      correct(0, { day: 1 }),
      { do: "addField" },
      correct(0, { day: 2 }),
      deleted(2),
      insert(0, 13),
    ],
    daily: [20, 100],
  },
  {
    // More than are recomputed one by one: the rule is evaluated once for the table. A day with two
    // rows, one emptied, and one that the deleted write had moved a row out of are among them.
    name: "25 days written between a write and its deletion",
    steps: [
      insert(0, 100),
      insert(0, 7),
      correct(0, { day: 1 }),
      ...Array.from({ length: 24 }, (_, i) => insert(i + 1, 10 + i)),
      insert(5, 1000),
      correct(0, { day: 2 }),
      revoke(4),
      deleted(2),
    ],
    daily: [7, 10, 111, ...Array.from({ length: 22 }, (_, i) => 12 + i)].flatMap((x, i) =>
      i === 3 ? [] : [i === 5 ? x + 1000 : x],
    ),
  },
];

describe("a slot with a derived table, after a deletion", () => {
  it.each(HISTORIES)(
    "$name: the log replays and imports to the same derived rows",
    async ({ steps, value, daily }) => {
      await h.run(steps, value);
      const totals = async () => {
        const rows = await h.daily();
        return rows
          .sort((a, b) => (new Date(a.f_f1) < new Date(b.f_f1) ? -1 : 1))
          .map((r) => Number(r.f_f2));
      };
      expect(await totals()).toEqual(daily);
      // Pending, then carried out.
      expect(await h.checkCopies()).toEqual([]);
      await h.carryOutAll();
      expect(await totals()).toEqual(daily);
      expect(await h.checkCopies()).toEqual([]);
    },
    T,
  );

  it(
    "a deletion cancelled, then another carried out",
    async () => {
      await h.run([
        insert(0, 100),
        insert(0, 7),
        correct(0, { day: 1 }),
        deleted(2),
        { do: "cancel", pending: 0 },
        deleted(0),
        carryOut,
      ]);
      expect(await h.checkCopies()).toEqual([]);
    },
    T,
  );
});

describe("a derived write no deletion explains", () => {
  /** Row 0's source is deleted and carried out; the rows of day 1 are touched by no deletion. */
  const STEPS = [
    insert(0, 100),
    insert(0, 7),
    insert(1, 11),
    insert(1, 12),
    deleted(0),
    carryOut,
    insert(1, 13),
  ];
  /** Has the `n`-th derived write say that its day was emptied, as such a write is recorded. */
  async function emptied(n: number): Promise<number> {
    return h.store.write(async (tx) => {
      const r = await tx.query<{ seq: unknown; body: string }>(
        `SELECT e.seq, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
         WHERE e.type = 'write.derived' ORDER BY e.seq`,
      );
      const x = r.rows[n] as { seq: unknown; body: string };
      await tx.query("UPDATE log_content SET body = $2 WHERE seq = $1 AND path = 'target'", [
        x.seq as never,
        x.body.replace('"emptied":false', '"emptied":true'),
      ]);
      await tx.query("DELETE FROM log_content WHERE seq = $1 AND path = 'checksum'", [
        x.seq as never,
      ]);
      return Number(x.seq);
    });
  }
  const replayed = async () => {
    await h.scratch.reset();
    return reconcileLog({ live: h.store, scratch: h.scratch.store });
  };

  it(
    "one that says a day was emptied, a row no deletion touches still in it: stops at the confirmation",
    async () => {
      await h.run(STEPS);
      const seq = await emptied(3);
      await expect(replayed()).rejects.toThrow(
        new RegExp(`seq ${seq + 1}: .* gives a row, its last derived write none`),
      );
    },
    T,
  );

  it(
    "one that gives a day a row, a deletion on the table but no row in the day: stops at the confirmation",
    async () => {
      // Day 1, registered before what is deleted, so that its key stays; its row revoked by a write
      // no deletion touches, made to say it gave a row.
      await h.run([insert(1, 11), insert(0, 100), insert(0, 7), revoke(0), deleted(1), carryOut]);
      const seq = await h.store.write(async (tx) => {
        const r = await tx.query<{ seq: unknown; removed_by: unknown }>(
          `SELECT e.seq, (SELECT max(removed_by) FROM log_content) AS removed_by
           FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
           WHERE e.type = 'write.derived' AND c.body LIKE '%"emptied":true%'`,
        );
        const x = r.rows[0] as { seq: unknown; removed_by: unknown };
        await tx.query(
          `UPDATE log_content SET body = replace(body, '"emptied":true', '"emptied":false')
           WHERE seq = $1 AND path = 'target'`,
          [x.seq as never],
        );
        await tx.query(
          "INSERT INTO log_content (seq, path, removed_by) VALUES ($1, 'checksum', $2)",
          [x.seq, x.removed_by] as never,
        );
        return Number(x.seq);
      });
      await expect(replayed()).rejects.toThrow(
        new RegExp(`seq ${seq + 1}: .* gives no row, its last derived write one`),
      );
    },
    T,
  );

  it(
    "content gone by what is no deletion of the log: a replay stops at the first such write, an import refuses the file as it reads it",
    async () => {
      await h.run(STEPS);
      const first = await h.store.write(async (tx) => {
        // Said to be gone by the last event, a write.
        await tx.query(
          "UPDATE log_content SET removed_by = (SELECT max(seq) FROM log_events) WHERE removed_by IS NOT NULL",
        );
        const r = await tx.query<{ seq: unknown }>(
          `SELECT min(c.seq) AS seq FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE c.removed_by IS NOT NULL AND e.type = 'write.base'`,
        );
        return Number(r.rows[0]?.seq);
      });
      await expect(replayed()).rejects.toThrow(
        new RegExp(`seq ${first}: .* has no such confirmed deletion`),
      );
      const lines = await h.exported(false);
      await h.scratch.reset();
      await expect(
        importIntoStaging({ staging: h.scratch.store, body: bodyOf(lines) }),
      ).rejects.toMatchObject({ reason: "checksum_mismatch" });
    },
    T,
  );

  it(
    "the confirmation's own, once its base rows are those of then: stops",
    async () => {
      await h.run(STEPS);
      const seq = await emptied(4);
      await expect(replayed()).rejects.toThrow(new RegExp(`seq ${seq}: .* is not empty`));
    },
    T,
  );

  it(
    "one after the deletion, whose checksum is there: stops",
    async () => {
      await h.run(STEPS);
      await h.store.write((tx) =>
        tx.query(
          `UPDATE log_content SET body = replace(body, '"13"', '"14"')
           WHERE path LIKE 'fields/%' AND body LIKE '%"13"%'`,
        ),
      );
      await expect(replayed()).rejects.toThrow(/checksum is not the recomputed row's/);
    },
    T,
  );
});
