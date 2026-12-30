// Deleting by source where a constant a schema switch filled in lies beside a stretch the entity
// has no value on (09-event-format.md §3.5, §5.5): a request written over the constant there, whose
// days later blocks keep; and a second switch, whose constant gives the entity a value where the
// deletion takes the first one's away. In logs of this version and as releases before 0.7.0 wrote
// them. Fictional values.

import {
  applyEvents,
  pending,
  query,
  readEvents,
  resolve,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { constantsNamedForTests, unsaidDaysOffForTests } from "@fluxvita/saveslot-kernel/testing";
import { describe, expect, it } from "vitest";
import { endsMayBeUnnamed } from "../../test-backend/src/interval-ends-off.fixture.ts";
import {
  AMOUNT,
  type Any,
  B,
  budget,
  ctx,
  draft,
  drop,
  end,
  entity,
  FILLED,
  fills,
  finish,
  HOW,
  nowSeen,
  type Op,
  ra,
  rows,
  s,
  same,
  say,
  shown,
  start,
  T,
  text,
  USER,
  useFilledConstants,
  ver,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const lastOp = async () => Number((await rows("SELECT max(op) AS op FROM log_events"))[0].op);
/** Confirms what waits, `not` apart. */
const confirmAll = async (not = "", actor = USER) => {
  for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
    if (id === not) continue;
    const i: Any = await pending(s.store, ctx(actor), { id } as never);
    await resolve(s.store, ctx(actor), {
      id,
      item_ver: i.item_ver,
      decision: "confirm",
    } as never);
  }
};
const read = async () => {
  const r: Any = await query(s.store, ctx(), { table: "budget", entity } as never);
  nowSeen(r.rows[0].ver);
};
/** Takes back the write that gave the entity a value before 2026-10-01: the constant alone is there. */
const undo = async (op: number, actor = USER, not = "") => {
  await w("we said back", [{ table: "budget", entity, revert: { undo: op } }], actor);
  await confirmAll(not, actor);
};

// The request deleted lies over a constant that stays, so the ends are its own days. What a later
// block keeps of the stretches without a value ends there too, and in an older log names nobody.
type Later = "acknowledged" | "had not seen the last" | "waiting, given again";
const LATER: readonly Later[] = ["acknowledged", "had not seen the last", "waiting, given again"];
describe.each(
  LATER.flatMap((later) =>
    HOW.flatMap((how) => [false, true].map((old) => [later, how, old] as const)),
  ),
)("a request over a constant, then a write %s; the deletion %s, old %s", (later, how, old) => {
  const history = async () => {
    if (old) endsMayBeUnnamed("blocks as releases before 0.7.0 wrote them");
    await draft([budget([AMOUNT, text("owner")])]);
    const seen = await start("we said one", "2026-10-01", { amount: "1" });
    await say("we said two", { valid_from: "2026-01-01", set: { amount: "2" } });
    const two = await lastOp();
    await draft([budget([AMOUNT, FILLED])]);
    const over = () =>
      say("we said secretword", {
        valid_from: "2026-05-05",
        valid_to: "2026-07-07",
        set: { owner: "dora" },
        acknowledge: ["overwrite"],
      });
    constantsNamedForTests(old);
    try {
      if (later === "waiting, given again") {
        await over();
        await read();
        const r: Any = await w("we said three", [
          {
            table: "budget",
            entity,
            ver,
            intent: "update",
            valid_from: "2026-02-02",
            valid_to: "2026-12-12",
            set: { amount: "3" },
          },
        ]);
        await undo(two, B, r.ops[0].fields.amount[0].item);
        return;
      }
      await undo(two);
      await read();
      await over();
      await read();
      const op: Op =
        later === "acknowledged"
          ? {
              valid_from: "2026-02-02",
              valid_to: "2026-12-12",
              set: { amount: "3", owner: "emil" },
              acknowledge: ["overwrite"],
            }
          : { valid_from: "2026-01-09", set: { amount: "3" } };
      await say("we said three", op, later === "acknowledged" ? ver : seen);
    } finally {
      constantsNamedForTests(false);
    }
  };
  /** The later blocks with a day of the request, and those of them that do not name it. */
  const kept = async () => {
    const [own] = await rows(
      `SELECT min(e.seq) AS seq FROM log_content c JOIN log_events e ON e.seq = c.seq
       WHERE e.type = 'write.base' AND c.path LIKE 'fields/%' AND c.body LIKE '%dora%'`,
    );
    const all = (
      await rows<{ body: string }>(
        `SELECT body FROM log_content WHERE (path LIKE 'ack/%' OR path LIKE 'impact/%')
           AND body ~ '2026-0(5-05|7-07)'`,
      )
    ).map((x) => JSON.parse(x.body));
    const names = (x: Any) => x.deps.some((d: Any) => d.event === Number(own.seq));
    return { all, unsaid: all.filter((x) => !names(x)) };
  };

  it(
    "nothing it said is left, its days included",
    async () => {
      await history();
      const { all, unsaid } = await kept();
      expect(all.length).toBeGreaterThan(0);
      expect(unsaid.length > 0).toBe(old);
      const before = await shown();
      const d = await drop("secretword");
      await finish(how, d.id, ["secretword", "dora", "2026-05-05", "2026-07-07"]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );

  it.runIf(old && how === "executed")(
    "with the rule by the day off, it is refused whole",
    async () => {
      await history();
      unsaidDaysOffForTests(true);
      try {
        await expect(drop("secretword")).rejects.toMatchObject({
          detail: { kind: "day_without_source" },
        });
      } finally {
        unsaidDaysOffForTests(false);
      }
    },
    T,
  );
});

// The first switch's constant holds the entity where the undo left it without a value, and goes with
// the request; the second one's, recorded on the same days, holds it there then: the undone field is
// empty there, where it had none. Found by a random search over whole histories.
describe("two switches, the first one's constant deleted", () => {
  const history = async () => {
    await draft([budget([AMOUNT, text("owner"), text("note")])]);
    await start("we said one", "2026-12-12", { amount: "1" });
    await say("we said two", { valid_from: "2026-02-02", set: { amount: "2" } });
    const two = await lastOp();
    await say("we said secretword", {
      valid_from: "2026-09-09",
      valid_to: "2027-01-01",
      set: { owner: "dora" },
    });
    await draft([budget([AMOUNT, FILLED, text("note")])]);
    await undo(two);
    await say("we said keepone", {
      valid_from: "2026-03-03",
      acknowledge: ["overwrite"],
      set: { owner: "fred", note: "n" },
    });
    await draft([
      budget([
        AMOUNT,
        text("owner", { required: true }),
        text("note", { required: true, backfill: { const: "none" } }),
      ]),
    ]);
  };

  it.each(HOW)(
    "the log replays and imports to the same, the deletion %s",
    async (how) => {
      await history();
      const before = await shown();
      const d = await drop("secretword");
      await finish(how, d.id, ["secretword", "dora", "2026-09-09", "2027-01-01"]);
      if (how === "cancelled") expect(await shown()).toEqual(before);
    },
    T,
  );

  // What the second switch may change of such a cell is that it is empty there now, by the same
  // item: one another item is recorded for stops the replay still.
  it(
    "a cell there given by another item stops the replay",
    async () => {
      await history();
      await end("executed", (await drop("secretword")).id);
      const seqs = await rows<{ before: unknown; at: unknown }>(
        `WITH l AS (SELECT max(op) AS last FROM log_events WHERE type = 'schema.switched')
         SELECT max(seq) FILTER (WHERE op < last) AS before, max(seq) FILTER (WHERE op = last) AS at
         FROM log_events, l`,
      );
      const [before, at] = [Number(seqs[0]?.before), Number(seqs[0]?.at)];
      await ra.reset();
      const copied = async (from: number, to: number) => {
        const [events, content] = [
          await rows("SELECT * FROM log_events WHERE seq > $1 AND seq <= $2 ORDER BY seq", [
            from,
            to,
          ]),
          await rows("SELECT * FROM log_content WHERE seq > $1 AND seq <= $2", [from, to]),
        ];
        await ra.store.write(async (tx) => {
          for (const [table, rs] of [
            ["log_events", events],
            ["log_content", content],
          ] as const)
            for (const r of rs) {
              const cols = Object.keys(r);
              await tx.query(
                `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
                Object.values(r) as never,
              );
            }
          await applyEvents(tx, await readEvents(tx, (from + 1) as never, to as never));
        });
      };
      await copied(0, before);
      const changed = await ra.store.write((tx) =>
        tx.query(
          "UPDATE t_t1_v2__ver SET src_event = src_event - 1 WHERE rec_to IS NULL AND no_value RETURNING 1",
        ),
      );
      expect(changed.rows.length).toBeGreaterThan(0);
      await expect(copied(before, at)).rejects.toThrow(/settles to a value where it had none/);
    },
    T,
  );
});

// A switch that fills a constant rebuilds the table, after which a deletion still pending on it could
// not be cancelled (03-deletion «Cancelling a deletion and the grace period»): its confirmation is
// refused and leaves nothing half made. The draft itself, submitted, is in the log.
describe("a second switch beside a pending deletion", () => {
  it.each(HOW)(
    "is refused, with no version made; it goes through once the deletion is %s",
    async (how) => {
      await draft([budget([AMOUNT, text("owner"), text("note")])]);
      await start("we said one", "2026-10-01", { amount: "1" });
      await say("we said secretword", { valid_from: "2026-12-12", set: { amount: "2" } });
      await draft([budget([AMOUNT, FILLED, text("note")])]);
      const d = await drop("secretword");

      const submitted: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          timezone: "UTC",
          base_version: 2,
          tables: [
            budget([
              AMOUNT,
              text("owner", { required: true }),
              text("note", { required: true, backfill: { const: "none" } }),
            ]),
          ],
        },
      } as never);
      expect(submitted.outcome).toBe("pending");
      const { id } = submitted.item;
      const confirm = async () => {
        const i: Any = await pending(s.store, ctx(), { id } as never);
        return resolve(s.store, ctx(), {
          id,
          item_ver: i.item_ver,
          decision: "confirm",
        } as never);
      };
      const log = () => rows("SELECT seq, op, type FROM log_events ORDER BY seq");
      const before = await log();
      const error: Any = await confirm().then(
        () => undefined,
        (e) => e,
      );
      const names = (
        await rows<{ t: string }>(
          "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1",
        )
      ).map((x) => x.t);
      const named: string[] = [];
      for (const t of names)
        if (
          (await rows(`SELECT 1 FROM "${t}" x WHERE x::text LIKE '%t_t1_v3%' LIMIT 1`)).length > 0
        )
          named.push(t);
      const holds = await rows(
        "SELECT e.type, c.path FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE c.body LIKE '%t_t1_v3%'",
      );
      expect(error).toMatchObject({
        code: "invalid_argument",
        detail: { reason: "pending_deletion_target", param: "decision", deletions: [d.id] },
      });
      expect(await log()).toEqual(before);
      expect(names.filter((t) => t.startsWith("t_t1_v3"))).toEqual([]);
      expect(named).toEqual(["log_content"]);
      expect(holds).toEqual([{ type: "schema.compiled", path: "compiled" }]);
      expect(await rows("SELECT current_sv::int AS sv FROM slots")).toEqual([{ sv: 2 }]);
      expect(await rows(`SELECT state FROM pending_items WHERE id = '${id}'`)).toEqual([
        { state: "open" },
      ]);

      await finish(how, d.id, ["secretword", "2026-12-12"]);
      await confirm();
      expect(await rows("SELECT current_sv::int AS sv FROM slots")).toEqual([{ sv: 3 }]);
      await same();
    },
    T,
  );
});

// Earlier releases made such a switch beside a pending deletion. A second deletion that takes a
// contribution the first one takes as well, and the constant with it, is refused while the first is
// pending: the row as judged without the constant is not what the table holds.
describe("a deletion pending since before the switch, in a log of an earlier release", () => {
  it.each(HOW)(
    "a second one taking the same contribution is refused until the first is %s",
    async (how) => {
      await draft([budget([AMOUNT, text("owner")])]);
      await w(
        "",
        [
          {
            table: "budget",
            intent: "insert",
            valid_from: "2026-10-01",
            set: { amount: "1", owner: "dora" },
            evidence_by_field: { owner: [0], amount: [1], valid: [1] },
          },
        ],
        undefined,
        [
          { kind: "user_message", text: "we said ownerword" },
          { kind: "user_message", text: "we said dayword" },
        ],
      );
      const first = await drop("ownerword");
      // This version refuses the switch: made as if the deletion were not there.
      const state = (to: string) =>
        s.store.write((tx) =>
          tx.query("UPDATE deletions SET state = $2 WHERE id = $1", [first.id, to]),
        );
      await state("cancelled");
      await draft([budget([AMOUNT, FILLED])]);
      await state("pending");
      expect(await fills()).toHaveLength(1);
      await same();
      const before = await shown();
      expect(before).toEqual(["2026-10-01.. 1 unset"]);

      const log = () => rows("SELECT seq, type FROM log_events ORDER BY seq");
      const written = await log();
      await expect(drop("dayword")).rejects.toMatchObject({
        code: "invalid_argument",
        detail: { reason: "pending_deletion_target", deletions: [first.id] },
      });
      expect(await log()).toEqual(written);
      expect(await shown()).toEqual(before);

      await finish(how, first.id, how === "executed" ? ["ownerword", "dora"] : []);
      if (how === "executed") {
        expect(await shown()).toEqual(before);
        // A row a deletion was carried out on takes no further one in this version.
        await expect(drop("dayword")).rejects.toMatchObject({
          detail: { kind: "executed_deletion_on_row" },
        });
        return;
      }
      const both = await shown();
      const second = await drop("dayword");
      expect(second.fills).toBe(1);
      expect(await shown()).toEqual([]);
      await finish("cancelled", second.id);
      expect(await shown()).toEqual(both);
      await finish("executed", (await drop("dayword")).id, ["dayword", "2026-10-01"]);
      expect(await shown()).toEqual([]);
    },
    T,
  );

  // The second takes a conflict's candidate, which changes nothing of the row: the empty cells the
  // first opened, which the switch left open under its constant, stay as they are. So they must in
  // a replay once the first is carried out.
  it(
    "a second one changing nothing of the row, the first carried out before it",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said one", "2026-01-01", { amount: "1" });
      const seen = ver;
      await say("we said ownerword", {
        valid_from: "2026-03-01",
        valid_to: "2026-06-01",
        set: { owner: "dora" },
      });
      await say("we said endword", { valid_from: "2026-05-01", set: { owner: null } });
      await confirmAll();
      await say("we said two", { valid_from: "2026-02-01", set: { amount: "2" } });
      await say(
        "we said waitword",
        { valid_from: "2026-01-15", valid_to: "2026-07-01", set: { amount: "9" } },
        seen,
        B,
      );
      const first = await drop("endword");
      // This version refuses the switch: made as if the deletion were not there.
      const state = (to: string) =>
        s.store.write((tx) =>
          tx.query("UPDATE deletions SET state = $2 WHERE id = $1", [first.id, to]),
        );
      await state("cancelled");
      await draft([budget([AMOUNT, FILLED])]);
      await state("pending");
      expect(await fills()).toHaveLength(2);
      const before = await shown();
      const second = await drop("waitword");
      expect(await shown()).toEqual(before);

      await finish("executed", first.id, ["endword"]);
      expect(await shown()).toEqual(before);
      await finish("executed", second.id, ["waitword"]);
      expect(await shown()).toEqual(before);
    },
    T,
  );

  // The same switch makes `amount` optional, so the entity has a stretch the switch did not show:
  // the second, touching the row, opens empty cells there and settles the whole row with them, the
  // empty cells under the constant among them. A replay does as much, the first carried out or not.
  it.each([true, false])(
    "a second one changing nothing it lists, `amount` made optional: %s, the first carried out before it",
    async (optional) => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("we said one", "2026-03-01", { amount: "1" });
      const seen = ver;
      await say("we said endword", {
        valid_from: "2026-01-01",
        valid_to: "2026-03-01",
        set: { amount: "2" },
      });
      await say("we said ownerword", {
        valid_from: "2026-01-01",
        valid_to: "2026-02-01",
        set: { owner: "dora" },
      });
      await say("we said four", { valid_from: "2026-04-01", set: { amount: "4" } });
      await say(
        "we said waitword",
        { valid_from: "2026-03-15", valid_to: "2026-07-01", set: { amount: "9" } },
        seen,
        B,
      );
      const first = await drop("endword");
      // This version refuses the switch: made as if the deletion were not there.
      const state = (to: string) =>
        s.store.write((tx) => tx.query("UPDATE deletions SET state = $1", [to]));
      await state("cancelled");
      await draft([budget([optional ? text("amount") : AMOUNT, FILLED])]);
      await state("pending");
      const second = await drop("waitword");
      const after = await shown();
      await finish("executed", first.id, ["endword"]);
      expect(await shown()).toEqual(after);
      await finish("executed", second.id, ["waitword"]);
      expect(await shown()).toEqual(after);
    },
    T,
  );
});
