// `values.resettled` on an entity of a state table a schema switch filled a constant into, and a
// deletion on it afterwards (09-event-format §5.9, §5.14): the event does not stop at an empty cell
// of a field it does not list, and the log replays, and its export imports, to the same tables, the
// deletion pending, carried out and cancelled. Fictional values.

import {
  applyEvents,
  pending,
  readEvents,
  readTail,
  resolve,
  restoreTenant,
} from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import {
  type Any,
  anchor,
  budget,
  ctx,
  draft,
  drop,
  end,
  entity,
  FILLED,
  holding,
  now,
  nowSeen,
  type Op,
  rows,
  s,
  same,
  say,
  seenNow,
  start,
  T,
  TENANT,
  text,
  useFilledConstants,
} from "./testing/filled-constants.fixture.ts";
import {
  deleted,
  fieldIds,
  filledAndSettled,
  GONE,
  LISTED,
  NOTE,
  SHAPES,
  settleAgain,
} from "./testing/resettled-filled.fixture.ts";

useFilledConstants();

const ENDS = ["executed", "cancelled"] as const;
const CASES = SHAPES.flatMap((shape) =>
  LISTED.flatMap((fields) =>
    GONE.flatMap((gone) => ENDS.map((how) => [shape, fields, gone, how] as const)),
  ),
);
it.each(CASES)(
  "the owner %s, %j settled again, what was '%s' deleted and %s",
  async (shape, fields, gone, how) => {
    await filledAndSettled("state", shape, fields);
    await deleted(gone, how);
  },
  T,
);

// The constant's cell and the empty one under it are open at one start, and nothing says which the
// database returns first. The version table's rows are laid down in either order, and read in it.
it.each([true, false])(
  "settled again, whichever open cell of the field is returned first (the constant's: %s)",
  async (constantFirst) => {
    const id = await filledAndSettled("state", "given by the second", ["note"]);
    const scans = async (on: boolean) => {
      await s.store.write(async (tx) => {
        for (const x of ["indexscan", "bitmapscan", "indexonlyscan"])
          await tx.query(`SET enable_${x} = ${on ? "on" : "off"}`);
      });
    };
    const { owner } = await fieldIds();
    const [{ t }] = await rows(
      `SELECT table_name AS t FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_name ~ '^t_t1_v[0-9]+__ver$'
       ORDER BY length(table_name) DESC, table_name DESC LIMIT 1`,
    );
    await s.store.write(async (tx) => {
      await tx.query(`CREATE TEMP TABLE laid AS SELECT * FROM "${t}"`);
      await tx.query(`DELETE FROM "${t}"`);
      await tx.query(
        `INSERT INTO "${t}" SELECT * FROM laid ORDER BY rec_from ${constantFirst ? "DESC" : "ASC"}`,
      );
      await tx.query("DROP TABLE laid");
    });
    await scans(false);
    try {
      const open = await rows(
        `SELECT valid_from::text AS at, src_event IS NOT NULL AS given FROM "${t}"
         WHERE field_id = '${owner}' AND rec_to IS NULL`,
      );
      const both = open.filter((x) => x.at === "2026-10-01").map((x) => x.given);
      expect(both).toEqual(constantFirst ? [true, false] : [false, true]);
      await settleAgain("state", id, ["amount"]);
    } finally {
      await scans(true);
    }
    await same();
  },
  T,
);

// Each of them opened the cells of the fields it lists: the last one alone does not say which.
it.each([
  ["before the other", [["owner"], ["amount"]]],
  ["after the other", [["amount"], ["owner"]]],
] as const)(
  "the field added, listed by one of two events that settle the row again, %s",
  async (_, lists) => {
    const id = await filledAndSettled("state", "added", lists[0]);
    await settleAgain("state", id, lists[1]);
    await same();
    await deleted("said one", "cancelled", "executed");
  },
  T,
);

// The deleted request had been undone. In a replay with it cleared, the entity's stretches are others
// than they were when the event was made, and so are the empty cells of a field nobody ever gave.
it.each(ENDS)(
  "a field never given does not stop the replay of a row whose stretches moved (%s)",
  async (how) => {
    const shape = (required: boolean, owner?: Op) =>
      budget([
        ...(owner === undefined ? [] : [owner]),
        text("amount", required ? { required } : {}),
        text("rate"),
        NOTE,
        text("load"),
      ]);
    /** Says it, and confirms what it has to wait for. Its operation. */
    const said = async (words: string, op: Op): Promise<number> => {
      await say(words, op);
      for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
        const i: Any = await pending(s.store, ctx(), { id } as never);
        await resolve(s.store, ctx(), {
          id,
          item_ver: i.item_ver,
          decision: "confirm",
        } as never);
      }
      nowSeen(await seenNow());
      const [x] = await rows(
        `SELECT COALESCE(e.op, e.seq) AS op FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE c.path = 'text' AND c.body LIKE $1`,
        [`%${words}%`],
      );
      return Number(x.op);
    };
    const undo = (of: number): Op => ({ intent: undefined, revert: { undo: of } });
    await draft([shape(true)]);
    await start("said one", "2026-03-01", { amount: "a1" });
    const two = await said("said two", {
      valid_from: "2026-02-01",
      valid_to: "2026-03-01",
      set: { amount: "a2" },
    });
    const open = { valid_from: "2026-02-01", valid_to: "open" };
    const three = await said("said three", { ...open, set: { note: "n3" } });
    await said("said four", { ...open, set: { rate: "r4" } });
    await said("taking the second back", undo(two));
    await said("said six", {
      valid_from: "2026-01-01",
      set: { amount: "a6", rate: "r6", note: null },
    });
    await said("taking the third back", undo(three));
    await draft([shape(true, FILLED)]);
    await draft([shape(false, text("owner", { required: true }))]);
    await settleAgain("state", entity, ["amount"]);
    await same();
    await deleted("said two", how);
  },
  T,
);

it(
  "a field with a value it does not list still stops it",
  async () => {
    const id = await filledAndSettled("state", "given by the second", ["amount", "note", "owner"]);
    const { amount, owner } = await fieldIds();
    const [{ t }] = await rows(
      `SELECT table_name AS t FROM information_schema.tables
       WHERE table_schema = current_schema() AND table_name ~ '^t_t1_v[0-9]+$'
       ORDER BY length(table_name) DESC, table_name DESC LIMIT 1`,
    );
    const was = await rows(`SELECT to_jsonb(x) AS r FROM "${t}__ver" x ORDER BY x::text`);
    for (const [field, other] of [
      ["amount", "owner"],
      ["owner", "amount"],
    ] as const) {
      const f = { amount, owner }[field];
      const column = `f_${f}`;
      // A value the version table has wrong, and, apart from it, a cell that ends too early.
      for (const damage of [
        `SET ${column} = 'wrong' WHERE field_id = '${f}' AND rec_to IS NULL`,
        `SET valid_to = '2026-12-01' WHERE field_id = '${f}' AND rec_to IS NULL AND valid_to IS NULL`,
      ])
        await expect(
          (async () => {
            await s.store.write(async (tx) => {
              await tx.query(`UPDATE "${t}__ver" ${damage}`);
            });
            try {
              await settleAgain("state", id, [other]);
            } finally {
              await s.store.write(async (tx) => {
                await tx.query(
                  damage.includes("valid_to =")
                    ? `UPDATE "${t}__ver" SET valid_to = NULL WHERE field_id = '${f}' AND rec_to IS NULL AND valid_to = '2026-12-01'`
                    : `UPDATE "${t}__ver" SET ${column} = b.${column} FROM "${t}" b
                       WHERE field_id = '${f}' AND rec_to IS NULL AND b.entity_id = row_id
                         AND b.valid_from <= "${t}__ver".valid_from AND (b.valid_to IS NULL OR b.valid_to > "${t}__ver".valid_from)`,
                );
              });
            }
          })(),
          `${field}: ${damage}`,
        ).rejects.toThrow(`rows/0: ${f} changes and is not in its fields`);
    }
    // Put back as it was, nothing stops it.
    expect(await rows(`SELECT to_jsonb(x) AS r FROM "${t}__ver" x ORDER BY x::text`)).toEqual(was);
    await settleAgain("state", id, ["amount"]);
    await same();
  },
  T,
);

// The deletion is carried out again on the log of before it: the event is under it there too.
it.each([
  ["added", ["owner"]],
  ["given by the second", ["amount"]],
] as const)(
  "a backup taken before the deletion is restored to the same (the owner %s, %j settled again)",
  async (shape, fields) => {
    await filledAndSettled("state", shape, fields);
    const backup = [
      await rows("SELECT * FROM log_events ORDER BY seq"),
      await rows("SELECT * FROM log_content ORDER BY seq, path"),
    ] as const;
    const d = await drop("said one");
    await end("executed", d.id);
    await same();
    await s.reset();
    await s.store.write(async (tx) => {
      await insertRows(tx, "log_events", backup[0]);
      await insertRows(tx, "log_content", backup[1]);
      await applyEvents(tx, await readEvents(tx, 1, (await readTail(tx))?.seq ?? 0));
    });
    expect(await holding(["said one"])).not.toEqual([]);
    await restoreTenant({ store: s.store, anchor, tenant: TENANT as never, now: now() as never });
    await same();
    const left = await rows("SELECT id FROM deletions WHERE state = 'pending'");
    for (const { id } of left) await end("executed", id);
    expect(await holding(["said one"])).toEqual([]);
    await same();
  },
  T,
);
