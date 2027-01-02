// A field made optional changes whether a row or entity exists (05-time «Intervals without a
// value»), and what the log and the tables hold of it is told by the definition of when it was
// written: the register of first creations by that of the deletion which last changed it
// (03-deletion «First-creation mark (recomputed)»: a schema change since does not change it), the open cells
// by that of the write which last settled the row. Fictional data.

import {
  appendOperation,
  applyEvents,
  eventsOf,
  history,
  pending,
  policySet,
  query,
  resolve,
} from "@fluxvita/saveslot-kernel";
import { revertEntriesOf } from "@fluxvita/saveslot-kernel/testing";
import { describe, expect, it } from "vitest";
import {
  A,
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  end,
  entity,
  finish,
  HOW,
  type Kind,
  now,
  type Op,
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
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const LOOSE = text("amount");
const [NOTE, MORE] = [text("note"), text("more")];

describe.each(["none", "event", "state"] as const)(
  "a row of kind %s a pending deletion took, its required field made optional since",
  (kind) => {
    const from: Op = kind === "state" ? { valid_from: "2026-03-25" } : {};
    const day: Op = kind === "event" ? { on: "2026-05-05" } : {};
    const cited = (field: string) =>
      kind === "event" ? { evidence_by_field: { on: [0], [field]: [0] } } : {};
    const op = (target: Op, field: string, value: string) => ({
      table: "budget",
      ...target,
      ...from,
      set: { [field]: value, ...day },
      ...cited(field),
    });
    /** The same without its day: undone, a write that gives an event its day would leave it none. */
    const undated = ({ evidence_by_field: _, ...o }: Op): Op => ({
      ...o,
      set: Object.fromEntries(Object.entries(o["set"] as Op).filter(([f]) => f !== "on")),
    });
    const taken = async () => {
      await draft([budget([AMOUNT, NOTE], kind as Kind)]);
      const one = await w("said one", [
        { ...op({}, "amount", "secret1"), intent: "insert", evidence_by_field: undefined },
      ]);
      const { target, ver } = one.ops[0];
      await w("said two", [op({ ...target, ver, intent: "update" }, "note", "n2")]);
      const d = await drop("said one");
      // The version a read gives now: the deletion's.
      const [c] = await rows(
        "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.confirmed'",
      );
      return { target, ver: `v${c.seq}.0`, id: d.id };
    };
    /** The row as it reads now, as of the last operation, and what happened to its `note`. */
    const read = async (target: Any) => {
      const of = { table: "budget", ...target };
      const [e] = await rows("SELECT max(seq) AS seq FROM log_events WHERE type = 'write.head'");
      const asOf: Any = await history(s.store, ctx(), {
        ...of,
        mode: "as_of",
        as_of: Number(e.seq),
      } as never);
      const line: Any = await history(s.store, ctx(), { ...of, mode: "timeline" } as never);
      const current: Any = await query(s.store, ctx(), { table: "budget" } as never);
      return {
        current: current.rows.map((x: Any) => x.values),
        asOf: asOf.rows.map((x: Any) => x.values),
        written: line.entries.filter((x: Any) => x.seq === Number(e.seq)),
      };
    };
    it.each([
      ["only", [[LOOSE, NOTE]]],
      [
        "and the table rebuilt",
        [
          [LOOSE, NOTE],
          [LOOSE, NOTE, MORE],
        ],
      ],
    ])(
      "takes a write (made optional %s)",
      async (_, drafts) => {
        const { target, ver, id } = await taken();
        for (const fields of drafts) await draft([budget(fields, kind as Kind)]);
        const r = await w("said three", [op({ ...target, ver, intent: "update" }, "note", "n3")]);
        expect([r.ops[0].fields.note].flat()).toMatchObject([{ after: "n3", result: "applied" }]);
        await same();
        const reads = await read(target);
        expect(reads.current).toMatchObject([{ note: "n3" }]);
        expect(reads.asOf).toEqual(reads.current);
        expect(reads.written).toHaveLength(1);
        expect(JSON.stringify(reads)).not.toContain("secret1");
        // As on any row written since a deletion touched it (07-scope-v1): refused, and changes nothing.
        await expect(end("cancelled", id)).rejects.toMatchObject({
          detail: { reason: "not_implemented", kind: "ops_after_deletion" },
        });
        await finish("executed", id, ["secret1"]);
        expect(await read(target)).toEqual(reads);
      },
      T,
    );
    it(
      "stops a write where the register has lost the first creation and no definition changed",
      async () => {
        await draft([budget([AMOUNT, NOTE], kind as Kind)]);
        const one = await w("said one", [
          { ...op({}, "amount", "a1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target, ver } = one.ops[0];
        await w("said two", [op({ ...target, ver, intent: "update" }, "note", "secret2")]);
        await drop("said two");
        const [c] = await rows(
          "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.confirmed'",
        );
        await s.store.write((tx) => tx.query("DELETE FROM row_origins"));
        await expect(
          w("said three", [op({ ...target, ver: `v${c.seq}.0`, intent: "update" }, "note", "n3")]),
        ).rejects.toMatchObject({ code: "internal", detail: { reason: "inconsistent" } });
      },
      T,
    );
    it.each(["executed", "cancelled"] as const)(
      "takes a write when the deletion that took it is cancelled and a later one is pending, then %s",
      async (how) => {
        await draft([budget([AMOUNT, NOTE], kind as Kind)]);
        const one = await w(
          "first",
          [{ ...op({}, "amount", "secret1"), intent: "insert", evidence_by_field: undefined }],
          undefined,
          [
            { kind: "user_message", text: "said one a" },
            { kind: "user_message", text: "said one b" },
          ],
        );
        const { target, ver } = one.ops[0];
        await w("said two", [op({ ...target, ver, intent: "update" }, "note", "n2")]);
        const next = async (note: string) => {
          const now: Any = await query(s.store, ctx(), { table: "budget" } as never);
          const at = { ...target, ver: now.rows[0].ver, intent: "update" };
          return (await w(`said ${note}`, [op(at, "note", note)])).ops[0].fields.note;
        };
        const first = await drop("said one a");
        await draft([budget([LOOSE, NOTE], kind as Kind)]);
        const later = await drop("said one b");
        await end("cancelled", first.id);
        if (how === "cancelled") await end(how, later.id);
        expect([await next("n3")].flat()).toMatchObject([{ after: "n3", result: "applied" }]);
        await same();
        if (how === "executed") await end(how, later.id);
        expect([await next("n4")].flat()).toMatchObject([{ after: "n4", result: "applied" }]);
        await same();
      },
      T,
    );
    it(
      "stops a write where the register has lost the first creation, a field made optional since",
      async () => {
        await draft([budget([AMOUNT, NOTE], kind as Kind)]);
        const one = await w("said one", [
          { ...op({}, "amount", "a1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target, ver } = one.ops[0];
        await w("said two", [op({ ...target, ver, intent: "update" }, "note", "secret2")]);
        await drop("said two");
        const [c] = await rows(
          "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.confirmed'",
        );
        await draft([budget([LOOSE, NOTE], kind as Kind)]);
        await s.store.write((tx) => tx.query("DELETE FROM row_origins"));
        await expect(
          w("said three", [op({ ...target, ver: `v${c.seq}.0`, intent: "update" }, "note", "n3")]),
        ).rejects.toMatchObject({ code: "internal", detail: { reason: "inconsistent" } });
      },
      T,
    );
    it(
      "stops a write where the log and the register have lost it, the field made optional before",
      async () => {
        await draft([budget([AMOUNT, NOTE], kind as Kind)]);
        const one = await w("said one", [
          { ...op({}, "amount", "secret1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target, ver } = one.ops[0];
        await w("said two", [op({ ...target, ver, intent: "update" }, "note", "n2")]);
        await draft([budget([LOOSE, NOTE], kind as Kind)]);
        await drop("said one");
        const now: Any = await query(s.store, ctx(), { table: "budget" } as never);
        // The deletion made the second write the first creation.
        const lost = await s.store.write(async (tx) => {
          await tx.query("DELETE FROM row_origins");
          return tx.query(
            `UPDATE log_content SET body = replace(body, '"created":true', '"created":false')
             WHERE path LIKE 'recreated/%' AND body LIKE '%"created":true%' RETURNING 1`,
          );
        });
        expect(lost.rows).toHaveLength(1);
        await expect(
          w("said three", [
            op({ ...target, ver: now.rows[0].ver, intent: "update" }, "note", "n3"),
          ]),
        ).rejects.toMatchObject({ code: "internal", detail: { reason: "inconsistent" } });
      },
      T,
    );
    it(
      "is not found once later deletions took the rest, the register left at a write of before",
      async () => {
        await draft([budget([AMOUNT, NOTE], kind as Kind)]);
        const one = await w("said one", [
          { ...op({}, "amount", "a1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target, ver } = one.ops[0];
        const two = await w("said two", [op({ ...target, ver, intent: "update" }, "note", "n2")]);
        const at = { ...target, ver: two.ops[0].ver, intent: "update" };
        await w("said three", [op(at, "amount", "a3")]);
        // The first creation is the third write now; by the later definition it is the second.
        await drop("said one");
        await draft([budget([LOOSE, NOTE], kind as Kind)]);
        await drop("said three");
        await drop("said two");
        await same();
        const [c] = await rows(
          "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.confirmed'",
        );
        const ids = expect.any(String);
        await expect(
          w("said four", [op({ ...target, ver: `v${c.seq}.0`, intent: "update" }, "note", "n4")]),
        ).rejects.toMatchObject({ code: "not_found", detail: { deletions: [ids, ids, ids] } });
      },
      T,
    );
    // Each deletion records its change against the last mark, not against what the definition of now
    // makes of the row before it (03-deletion «First-creation mark (recomputed)»).
    it.each([
      ["executed", false],
      ["cancelled", false],
      ["executed", true],
      ["cancelled", true],
    ] as const)(
      "registers no write that later deletions took as the first creation (%s, one left by an earlier version: %s)",
      async (how, earlier) => {
        const register = async () =>
          (await rows("SELECT origin_seq FROM row_origins")).map((x) => Number(x.origin_seq));
        const wrote = async (words: string) => {
          const [x] = await rows(
            `SELECT b.seq FROM log_content c JOIN log_events e ON e.seq = c.seq
             JOIN log_events b ON b.op = e.op AND b.type = 'write.base'
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%${words}%`],
          );
          return Number(x.seq);
        };
        await draft([budget([AMOUNT, NOTE], kind as Kind)]);
        const one = await w("said one", [
          { ...op({}, "amount", "a1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target, ver } = one.ops[0];
        const two = await w("said two", [op({ ...target, ver, intent: "update" }, "note", "n2")]);
        const at = { ...target, ver: two.ops[0].ver, intent: "update" };
        await w("said three", [op(at, "amount", "a3")]);
        const [first, second, third] = [
          await wrote("said one"),
          await wrote("said two"),
          await wrote("said three"),
        ];
        expect(await register()).toEqual([first]);
        const deletions = [await drop("said one")];
        expect(await register()).toEqual([third]);
        await draft([budget([LOOSE, NOTE], kind as Kind)]);
        deletions.push(await drop("said three"));
        expect(await register()).toEqual([second]);
        if (earlier) {
          // Earlier versions recorded no change here, and the register stayed at the write taken.
          await s.store.write(async (tx) => {
            await tx.query(
              `DELETE FROM log_content WHERE path LIKE 'recreated/%'
               AND seq = (SELECT max(seq) FROM log_events WHERE type = 'deletion.confirmed')`,
            );
            await tx.query("UPDATE row_origins SET origin_seq = $1", [third]);
          });
          await same();
        }
        deletions.push(await drop("said two"));
        expect(await register()).toEqual([]);
        await same();
        if (how === "cancelled") {
          await end(how, (deletions[2] as Any).id);
          expect(await register()).toEqual([second]);
          await end(how, (deletions[1] as Any).id);
          expect(await register()).toEqual([second]);
          await end(how, (deletions[0] as Any).id);
          expect(await register()).toEqual([first]);
        } else {
          for (const d of deletions) await end(how, d.id);
          expect(await register()).toEqual([]);
        }
        await same();
      },
      T,
    );
    // `undo` goes by the write marked as the first creation, which the change of the schema leaves
    // as it was, not by the one the definition of now would give (04-write-and-read «What write n
    // is»): when it is asked, and when one that waits is judged again.
    it(
      "undo refuses the write marked as the first creation and takes back the earlier one",
      async () => {
        const row = async () =>
          ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows[0];
        await draft([budget([AMOUNT, NOTE, text("more")], kind as Kind)]);
        const one = await w("said one", [
          { ...op({}, "amount", "a1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target } = one.ops[0];
        const say = async (words: string, field: string, value: string) =>
          w(words, [op({ ...target, ver: (await row()).ver, intent: "update" }, field, value)]);
        const undo = async (undone: Any) =>
          w("said undo", [
            { table: "budget", ...target, ver: (await row()).ver, revert: { undo: undone.seq } },
          ]);
        const creation = {
          code: "invalid_argument",
          message: "the first creation cannot be undone; revoke it",
          detail: { reason: "undo_target" },
        };
        const two = await w("said two", [
          undated(op({ ...target, ver: (await row()).ver, intent: "update" }, "note", "n2")),
        ]);
        const three = await say("said three", "amount", "a3");
        await say("said four", "more", "m4");
        await end("executed", (await drop("said one")).id);
        await expect(undo(three)).rejects.toMatchObject(creation);

        await draft([budget([LOOSE, NOTE, text("more")], kind as Kind)]);
        await expect(undo(three)).rejects.toMatchObject(creation);
        const back = await undo(two);
        expect(back.ops[0].undo.of).toBe(two.seq);
        expect((await row()).values).toMatchObject({ amount: "a3", note: null, more: "m4" });
        await same();
        // Taken back in its turn, the second write says its note again.
        await undo(back);
        expect((await row()).values).toMatchObject({ note: "n2" });
        await same();
      },
      T,
    );
    // The write marked took effect only by a decision: what is in effect is the decision's item, which
    // carries it. Only on a state table does a correction wait for confirmation: over a later change.
    it.each(kind === "state" ? (["taken", "confirmed"] as const) : (["taken"] as const))(
      "the mark on a write put in effect by a decision (%s): undo takes back an earlier one",
      async (how) => {
        const row = async () =>
          ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows[0];
        await draft([budget([AMOUNT, NOTE, MORE], kind as Kind)]);
        const one = await w("said one", [
          { ...op({}, "amount", "a1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target, ver } = one.ops[0];
        const say = async (words: string, field: string, value: string, more: Op = {}) =>
          w(words, [
            {
              ...op({ ...target, ver: (await row()).ver, intent: "correct" }, field, value),
              ...more,
            },
          ]);
        const two = await say("said two", "note", "n2");
        await say(
          "said other",
          "amount",
          "ax",
          how === "taken" ? {} : { valid_from: "2026-04-10" },
        );
        const three = await say(
          "said three",
          "amount",
          "a3",
          how === "taken" ? { ver } : { valid_to: "open" },
        );
        const four = await say("said four", "more", "m4");
        expect(three.pending).toHaveLength(1);
        const { id, item_ver } = three.pending[0];
        await resolve(s.store, ctx(), {
          id,
          item_ver,
          ...(how === "taken"
            ? { decision: "take_candidate", candidate: 0 }
            : { decision: "confirm" }),
        } as never);
        await end("executed", (await drop("said one", "said other")).id);
        const [o] = await rows<{ origin_seq: unknown }>("SELECT origin_seq FROM row_origins");
        expect(Number(o?.origin_seq)).toBeGreaterThan(three.seq);
        expect(Number(o?.origin_seq)).toBeLessThan(four.seq);

        await draft([budget([LOOSE, NOTE, MORE], kind as Kind)]);
        const undo = async (undone: Any) =>
          w("said undo", [
            { table: "budget", ...target, ver: (await row()).ver, revert: { undo: undone.seq } },
          ]);
        await expect(undo(three)).rejects.toMatchObject({
          code: "invalid_argument",
          detail: { reason: "undo_target" },
        });
        expect((await undo(two)).ops[0].undo.of).toBe(two.seq);
        expect((await row()).values).toMatchObject({ amount: "a3", note: null, more: "m4" });
        await same();
      },
      T,
    );
    // 0.6.1 marked, once a schema switch had filled a constant, a later write besides the one that
    // created the row, and registered it. A deletion that takes the first leaves the register as it
    // is, and the later is the creation.
    it(
      "a row marked twice, the first write deleted: undo goes by the other mark",
      async () => {
        const row = async () =>
          ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows[0];
        await draft([budget([AMOUNT, NOTE], kind as Kind)]);
        const one = await w("said one", [
          { ...op({}, "amount", "a1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target } = one.ops[0];
        const two = await w("said two", [
          undated(op({ ...target, ver: (await row()).ver, intent: "update" }, "note", "n2")),
        ]);
        const owner = text("owner", { required: true });
        const filled = { ...owner, backfill: { const: "o0" } };
        await draft([budget([AMOUNT, NOTE, filled], kind as Kind)]);
        const both = op({ ...target, ver: (await row()).ver, intent: "update" }, "amount", "a3");
        const three = await w("said three", [
          {
            ...both,
            set: { ...both.set, owner: "o3" },
            ...(kind === "event"
              ? { evidence_by_field: { on: [0], amount: [0], owner: [0] } }
              : {}),
          },
        ]);
        // The event of `three`, marked and registered as 0.6.1 did.
        const [e] = await rows<{ seq: number; body: string }>(
          `SELECT e.seq, c.body FROM log_events e
           JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
           WHERE e.op = $1 AND e.type = 'write.base'`,
          [three.seq],
        );
        if (e === undefined) throw new Error("no event of the write");
        const body = JSON.stringify({ ...JSON.parse(e.body), created: true });
        await s.store.write(async (tx) => {
          await tx.query("UPDATE log_content SET body = $1 WHERE path = 'target' AND seq = $2", [
            body,
            e.seq,
          ]);
          await tx.query("UPDATE row_origins SET origin_seq = $1", [e.seq]);
        });
        await end("executed", (await drop("said one")).id);
        expect(
          await rows(
            "SELECT seq, body FROM log_content WHERE path LIKE 'recreated/%' AND body IS NOT NULL",
          ),
        ).toEqual([]);
        expect(await rows("SELECT origin_seq FROM row_origins")).toEqual([{ origin_seq: e.seq }]);

        await draft([budget([LOOSE, NOTE, owner], kind as Kind)]);
        const undo = async (undone: Any) =>
          w("said undo", [
            { table: "budget", ...target, ver: (await row()).ver, revert: { undo: undone.seq } },
          ]);
        await expect(undo(three)).rejects.toMatchObject({
          code: "invalid_argument",
          detail: { reason: "undo_target" },
        });
        expect((await undo(two)).ops[0].undo.of).toBe(two.seq);
      },
      T,
    );
    // A deletion by a release before 0.7.2 could leave the register on the write it took: nothing of
    // that write is in effect, so the definition of now tells which write is refused.
    it(
      "the mark left on a write a deletion took: undo refuses the earliest write that creates the row now",
      async () => {
        const row = async () =>
          ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows[0];
        await draft([budget([AMOUNT, NOTE], kind as Kind)]);
        const one = await w("said one", [
          { ...op({}, "amount", "a1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target } = one.ops[0];
        const say = async (words: string, field: string, value: string) =>
          w(words, [op({ ...target, ver: (await row()).ver, intent: "update" }, field, value)]);
        const two = await say("said two", "note", "n2");
        const three = await say("said three", "amount", "a3");
        const registered = async () =>
          Number(
            (await rows<{ origin_seq: unknown }>("SELECT origin_seq FROM row_origins"))[0]
              ?.origin_seq,
          );
        const left = await registered();
        await end("executed", (await drop("said one")).id);
        expect(await registered()).toBeGreaterThan(left);
        await s.store.write((tx) => tx.query("UPDATE row_origins SET origin_seq = $1", [left]));
        await draft([budget([LOOSE, NOTE], kind as Kind)]);
        const undo = async (undone: Any) =>
          w("said undo", [
            { table: "budget", ...target, ver: (await row()).ver, revert: { undo: undone.seq } },
          ]);
        await expect(undo(two)).rejects.toMatchObject({
          code: "invalid_argument",
          detail: { reason: "undo_target" },
        });
        expect((await undo(three)).ops[0].undo.of).toBe(three.seq);
      },
      T,
    );
    it.each(["in effect itself", "put in effect by a decision"])(
      "an undo that waits, of a write the mark is not on, still says what it takes back: the mark on a write %s",
      async (how) => {
        const row = async () =>
          ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows[0];
        await draft([budget([AMOUNT, NOTE, text("more")], kind as Kind)]);
        await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" });
        const one = await w("said one", [
          { ...op({}, "amount", "a1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target, ver } = one.ops[0];
        const say = async (words: string, field: string, value: string) =>
          w(words, [op({ ...target, ver: (await row()).ver, intent: "update" }, field, value)]);
        const two = await w("said two", [
          undated(op({ ...target, ver: (await row()).ver, intent: "update" }, "note", "n2")),
        ]);
        if (how === "in effect itself") {
          await say("said three", "amount", "a3");
          await end("executed", (await drop("said one")).id);
        } else {
          await say("said other", "amount", "ax");
          const three = await w("said three", [
            op({ ...target, ver, intent: "correct" }, "amount", "a3"),
          ]);
          expect(three.pending).toHaveLength(1);
          await resolve(s.store, ctx(), {
            id: three.pending[0].id,
            item_ver: three.pending[0].item_ver,
            decision: "take_candidate",
            candidate: 0,
          } as never);
          await end("executed", (await drop("said one", "said other")).id);
        }
        await w(
          "said undo",
          [{ table: "budget", ...target, ver: (await row()).ver, revert: { undo: two.seq } }],
          A,
        );
        const item = async (): Promise<Any> => {
          const open = await rows("SELECT id FROM pending_items WHERE state = 'open'");
          expect(open).toHaveLength(1);
          return pending(s.store, ctx(), { id: open[0].id } as never);
        };
        // What the undo judged again now would take back, and what confirming it now would.
        const takesBack = async (id: string) =>
          (await s.store.write((tx) => revertEntriesOf(tx, id))) as Any;
        const before = await takesBack((await item()).id);
        expect(before.undo).toHaveLength(1);
        expect(before.confirm).toEqual(before.undo);

        await draft([budget([LOOSE, NOTE, text("more")], kind as Kind)]);
        const { id, item_ver } = await item();
        expect(await takesBack(id)).toEqual(before);
        await resolve(s.store, ctx(), { id, item_ver, decision: "confirm" } as never);
        expect((await row()).values).toMatchObject({ amount: "a3", note: null });
        await same();
      },
      T,
    );
    // The row went by the definition of then, which leaves no first creation registered. What gives
    // it back by the definition of now registers one: a cancellation, or another deletion.
    it.each(["a cancellation", "another deletion"] as const)(
      "registers the first creation of a row %s gives back once its field is optional",
      async (by) => {
        const registered = async () =>
          (
            await rows(
              `SELECT c.body FROM row_origins o JOIN log_events b ON b.seq = o.origin_seq
               JOIN log_events e ON e.op = b.op JOIN log_content c ON c.seq = e.seq AND c.path = 'text'`,
            )
          ).map((x) => /said \w+/.exec(x.body)?.[0]);
        const read = async () =>
          ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows as Any[];
        const MORE = text("more");
        await draft([budget([AMOUNT, NOTE, MORE], kind as Kind)]);
        const one = await w("said one", [
          { ...op({}, "amount", "a1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target } = one.ops[0];
        const at = (ver: string) => ({ ...target, ver, intent: "update" });
        const two = await w("said two", [op(at(one.ops[0].ver), "note", "n2")]);
        await w("said three", [op(at(two.ops[0].ver), "more", "m3")]);
        expect(await registered()).toEqual(["said one"]);

        const cancelled = by === "a cancellation" ? await drop("said three") : undefined;
        const first = await drop("said one");
        expect(await read()).toEqual([]);
        expect(await registered()).toEqual([]);
        await draft([budget([LOOSE, NOTE, MORE], kind as Kind)]);
        expect(await read()).toEqual([]);
        expect(await registered()).toEqual([]);

        const other = cancelled ?? (await drop("said three"));
        if (cancelled !== undefined) await end("cancelled", cancelled.id);
        const back = await read();
        expect(back).toHaveLength(1);
        expect(back[0].values).toMatchObject({ note: "n2" });
        expect(await registered()).toEqual(["said two"]);
        await same();

        await end("cancelled", first.id);
        expect(await registered()).toEqual(["said one"]);
        if (cancelled === undefined) await end("cancelled", other.id);
        expect(await registered()).toEqual(["said one"]);
        expect((await read())[0].values).toMatchObject({ amount: "a1", note: "n2", more: "m3" });
        await same();
      },
      T,
    );
    // The mark moves off a write that still stands where the definition of now makes an earlier one
    // the first creation: `undo`, asked once no deletion on the row is pending, goes by the same.
    it.each([
      ["executed", "executed"],
      ["cancelled", "executed"],
      ["cancelled", "cancelled"],
    ] as const)(
      "moves the first creation to an earlier write at an unrelated deletion, and undo agrees (that %s, the one before %s)",
      async (last, before) => {
        const opOf = async (words: string) => {
          const [x] = await rows(
            `SELECT e.op FROM log_content c JOIN log_events e ON e.seq = c.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%${words}%`],
          );
          return Number(x.op);
        };
        /** The operation registered as the first creation. */
        const registered = async () =>
          (
            await rows("SELECT e.op FROM row_origins o JOIN log_events e ON e.seq = o.origin_seq")
          ).map((x) => Number(x.op));
        await draft([budget([AMOUNT, NOTE], kind as Kind)]);
        const one = await w("said one", [
          { ...op({}, "amount", "a1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target } = one.ops[0];
        let ver = one.ops[0].ver;
        for (const [words, field, value] of [
          ["said two", "note", "n2"],
          ["said three", "amount", "a3"],
          ["said four", "note", "n4"],
        ] as const) {
          const r = await w(words, [op({ ...target, ver, intent: "update" }, field, value)]);
          ver = r.ops[0].ver;
        }
        const [first, second, third] = [
          await opOf("said one"),
          await opOf("said two"),
          await opOf("said three"),
        ];
        const current = async () =>
          ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows[0].ver;
        const undo = async (undone: number) =>
          w("said undo", [
            { table: "budget", ...target, ver: await current(), revert: { undo: undone } },
          ]);
        const creation = { code: "invalid_argument", detail: { reason: "undo_target" } };
        const earliest = await drop("said one");
        expect(await registered()).toEqual([third]);
        await draft([budget([LOOSE, NOTE], kind as Kind)]);
        expect(await registered()).toEqual([third]);
        const four = await drop("said four");
        expect(await registered()).toEqual([second]);
        await same();
        await end(last, four.id);
        expect(await registered()).toEqual([second]);
        await end(before, earliest.id);
        const creator = before === "cancelled" ? first : second;
        expect(await registered()).toEqual([creator]);
        await same();
        await expect(undo(creator)).rejects.toMatchObject(creation);
        // The one the mark moved off is a write like any other now.
        expect((await undo(third)).ops).toHaveLength(1);
        await same();
      },
      T,
    );
    // The deletion settled the row by the definition of now, whichever kind of target its result names.
    it(
      "stops a rebuild where the cells the deletion settled since are gone",
      async () => {
        await draft([budget([AMOUNT, NOTE], kind as Kind)]);
        const one = await w("said one", [
          { ...op({}, "amount", "a1"), intent: "insert", evidence_by_field: undefined },
        ]);
        const { target, ver } = one.ops[0];
        await w("said two", [op({ ...target, ver, intent: "update" }, "note", "n2")]);
        await draft([budget([LOOSE, NOTE], kind as Kind)]);
        await drop("said one");
        const lost = await s.store.write((tx) =>
          tx.query("DELETE FROM t_t1_v1__ver WHERE rec_to IS NULL RETURNING 1"),
        );
        expect(lost.rows).not.toEqual([]);
        await draft([budget([LOOSE, NOTE, MORE], kind as Kind)]).catch(() => {});
        expect((await rows("SELECT type FROM log_events ORDER BY seq")).at(-1)?.type).toBe(
          "schema.migration_failed",
        );
      },
      T,
    );
    it(
      "is not found while the field is required still",
      async () => {
        const { target, ver } = await taken();
        await expect(
          w("said three", [op({ ...target, ver, intent: "update" }, "note", "n3")]),
        ).rejects.toMatchObject({ code: "not_found", detail: { deletions: [expect.any(String)] } });
      },
      T,
    );
  },
);

// The key's fields stay required, so what the definition of now makes of a write that lost another
// field to a deletion is what changes: here one that gave the key on days of its own.
describe("an entity of a table with an entity key, its other required field made optional", () => {
  const FOOD = { category: "food" };
  const keyed = (amount: Op) => ({
    ...budget([text("category", { required: true }), amount, text("note")]),
    entity_key: ["category"],
  });
  const read = async () =>
    ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows as Any[];
  const say = async (words: string, op: Op, more: readonly string[] = []) => {
    const [e] = await read();
    return w(
      words,
      [
        {
          table: "budget",
          intent: "update",
          entity_key: FOOD,
          ...(e === undefined ? {} : { ver: e.ver }),
          ...op,
        },
      ],
      USER,
      [words, ...more].map((x) => ({ kind: "user_message", text: x })),
    );
  };
  /** What the write registered as the first creation cites first. */
  const registered = async () =>
    (
      await rows(
        `SELECT c.body FROM row_origins o JOIN log_events b ON b.seq = o.origin_seq
         JOIN log_events e ON e.op = b.op JOIN log_content c ON c.seq = e.seq AND c.path = 'text'
         ORDER BY e.seq`,
      )
    ).map((x) => /said \w+/.exec(x.body)?.[0]);
  /** The first gives key and amount from March; the second both in January, each by its own source. */
  const begun = async () => {
    await draft([keyed(AMOUNT)]);
    await say("said one", { valid_from: "2026-03-25", set: { amount: "a1" } });
    await say(
      "said key",
      {
        valid_from: "2026-01-01",
        valid_to: "2026-02-01",
        set: { ...FOOD, amount: "a2" },
        evidence_by_field: { category: [0], valid: [0], amount: [1] },
      },
      ["said amount"],
    );
  };

  it.each(HOW)(
    "registers the write that still gives the key once the one marked is taken (%s)",
    async (how) => {
      await begun();
      await say("said three", {
        valid_from: "2026-05-01",
        valid_to: "2026-06-01",
        set: { note: "n3" },
      });
      expect(await registered()).toEqual(["said one"]);
      const amount = await drop("said amount");
      expect(await registered()).toEqual(["said one"]);
      await draft([keyed(LOOSE)]);
      const one = await drop("said one");
      expect((await registered())[0]).toBe("said key");
      await same();
      await end(how, one.id);
      expect((await registered())[0]).toBe(how === "cancelled" ? "said one" : "said key");
      await end(how, amount.id);
      expect((await registered())[0]).toBe(how === "cancelled" ? "said one" : "said key");
      await same();
    },
    T,
  );

  it.each(["a cancellation", "another deletion"] as const)(
    "registers the write that gives the key where %s gives the entity back",
    async (by) => {
      await begun();
      await say("said note", { valid_from: "2026-03-25", set: { note: "n3" } });
      const cancelled = by === "a cancellation" ? await drop("said note") : undefined;
      const amount = await drop("said amount");
      const one = await drop("said one");
      // No write left gives key and amount both, as the definition of then asks.
      expect(await read()).toEqual([]);
      expect(await registered()).toEqual([]);
      await draft([keyed(LOOSE)]);
      expect(await registered()).toEqual([]);
      if (cancelled === undefined) await drop("said note");
      else await end("cancelled", cancelled.id);
      expect((await registered())[0]).toBe("said key");
      expect(await shown()).toHaveLength(1);
      await same();
      await end("cancelled", one.id);
      expect((await registered())[0]).toBe("said one");
      await end("cancelled", amount.id);
      expect((await registered())[0]).toBe("said one");
      await same();
    },
    T,
  );
});

describe("the cells of an entity settled since its field was made optional", () => {
  const NO_VALUE = "rec_to IS NULL AND field_id = 'f2' AND no_value";
  const undo = async (words: string) => {
    const [x] = await rows(
      "SELECT e.op FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE c.path = 'text' AND c.body LIKE $1",
      [`%${words}%`],
    );
    await say("said undo", { intent: undefined, ver: undefined, revert: { undo: Number(x.op) } });
    for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
      const i: Any = await pending(s.store, ctx(), { id } as never);
      await resolve(s.store, ctx(), { id, item_ver: i.item_ver, decision: "confirm" } as never);
    }
  };
  /** An amount, a note undone inside it (`amount`: that undone too), then the amount optional. */
  const undone = async (amount = false) => {
    await draft([budget([AMOUNT, NOTE])]);
    await start("said zero", "2027-02-02", { amount: "a0", note: "n0" });
    await say("said one", { valid_from: "2026-03-25", set: { amount: "secret1" } });
    await say("said two", {
      valid_from: "2026-05-03",
      valid_to: "2026-08-11",
      set: { note: "n2" },
    });
    await undo("said two");
    if (amount) await undo("said one");
    await draft([budget([LOOSE, NOTE])]);
  };
  const later = () =>
    say("said three", { valid_from: "2027-05-05", set: { amount: "secret3", note: "n3" } });
  const gone = async (how: "executed" | "cancelled", ...words: string[]) => {
    const d = await drop(...words);
    await finish(how, d.id, how === "executed" ? ["secret1"] : []);
  };
  const settledAgain = async () => {
    const at = now();
    await s.store.write(async (tx) => {
      const [slot] = (await tx.query("SELECT id FROM slots")).rows as Any[];
      const o = await appendOperation(tx, {
        actor: USER as never,
        now: at as never,
        events: [
          {
            type: "values.resettled",
            v: 5,
            slot: slot.id,
            blocks: {
              ctx: { now: at, today: at.slice(0, 10), ruleset_version: 1, policy_version: 1 },
              target: {},
              "rows/0": { table: "t1", entity, fields: ["f1", "f2"] },
            },
          } as never,
        ],
      });
      await applyEvents(tx, eventsOf(o));
    });
  };
  /** What settled the entity last, by the definition of now. */
  const LAST: Record<string, () => Promise<void>> = {
    "a write": async () => {
      await undone(true);
      await later();
    },
    "a deletion carried out, no write since": async () => {
      await undone();
      await gone("executed", "said one");
    },
    "a deletion still pending": async () => {
      await undone();
      await drop("said one");
    },
    "the cancellation of a deletion, no write since": async () => {
      await undone(true);
      await gone("cancelled", "said zero");
    },
    "a deletion that took the last write too": async () => {
      await undone();
      await later();
      await gone("executed", "said one", "said three");
    },
    "its values settled again": async () => {
      await undone(true);
      await settledAgain();
    },
    "a deletion that changed only its sources": async () => {
      await draft([budget([AMOUNT, NOTE])]);
      await start("said zero", "2027-02-02", { amount: "a0", note: "n0" });
      for (const [x, k] of [
        ["said over it", "1"],
        ["said over both", "2"],
      ])
        await say(x as string, {
          valid_from: "2027-02-02",
          set: { amount: `a${k}`, note: `n${k}` },
        });
      await say("said one", { valid_from: "2026-03-25", set: { amount: "secret1" } });
      await say("said two", {
        valid_from: "2026-05-03",
        valid_to: "2026-08-11",
        set: { note: "n2" },
      });
      await undo("said two");
      await undo("said one");
      await draft([budget([LOOSE, NOTE])]);
      const d = await drop("said over it");
      const [e] = await rows(
        "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.confirmed'",
      );
      const results = await rows(
        "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'",
        [e.seq],
      );
      expect(results.map((x) => JSON.parse(x.body).outcome)).toEqual(["sources_changed"]);
      await end("executed", d.id);
    },
  };
  const rebuilt = async () => {
    await draft([budget([LOOSE, NOTE, MORE])]).catch(() => {});
    return (await rows("SELECT type FROM log_events ORDER BY seq")).at(-1)?.type;
  };
  const DAMAGES: Record<string, string> = {
    gone: `DELETE FROM t_t1_v1__ver WHERE ${NO_VALUE}`,
    "begun late": `UPDATE t_t1_v1__ver SET valid_from = valid_from + 3 WHERE ${NO_VALUE}`,
    "ended early": `UPDATE t_t1_v1__ver SET valid_to = valid_to - 3 WHERE ${NO_VALUE}`,
    "saying nothing": `UPDATE t_t1_v1__ver SET src_event = NULL, src_field = NULL, src_k = NULL, no_value = NULL WHERE ${NO_VALUE}`,
  };

  describe.each(Object.keys(LAST))("by %s", (last) => {
    it(
      "whole, are carried over a rebuild, and the log replays to them",
      async () => {
        await (LAST[last] as () => Promise<void>)();
        expect(await rows(`SELECT 1 FROM t_t1_v1__ver WHERE ${NO_VALUE}`)).toHaveLength(1);
        expect(await rebuilt()).toBe("schema.switched");
        await same();
      },
      T,
    );
    it.each(Object.keys(DAMAGES))(
      "a cell without a value %s, stop the rebuild",
      async (damage) => {
        await (LAST[last] as () => Promise<void>)();
        const done = await s.store.write((tx) => tx.query(`${DAMAGES[damage]} RETURNING 1`));
        expect(done.rows).toHaveLength(1);
        expect(await rebuilt()).toBe("schema.migration_failed");
      },
      T,
    );
  });

  // A replay finds the events after the rebuild in the log already: they settled nothing before it.
  it.each(["executed", "cancelled"] as const)(
    "are carried over a rebuild, a deletion after it %s, and the log replays to them",
    async (how) => {
      await undone(how === "cancelled");
      expect(await rebuilt()).toBe("schema.switched");
      await gone(how, how === "executed" ? "said one" : "said zero");
      await same();
    },
    T,
  );

  // The same definitions are asked by a deletion that touches the row and lists nothing of it, here
  // of a note another covers.
  it.each(["whole", "damaged"])(
    "a deletion that changes nothing of an entity whose values were settled again, a cell of it %s",
    async (cell) => {
      await draft([budget([AMOUNT, NOTE])]);
      await start("said zero", "2027-02-02", { amount: "a0", note: "n0" });
      const day = { valid_from: "2027-03-03", valid_to: "2027-04-04" };
      await say("said under it", { ...day, set: { note: "n3" } });
      await say("said over it", { ...day, set: { note: "n4" } });
      const days = { valid_from: "2026-05-03", valid_to: "2026-08-11" };
      await say("said two", { ...days, set: { amount: "a2", note: "n2" } });
      await undo("said two");
      await draft([budget([LOOSE, NOTE])]);
      await settledAgain();
      if (cell === "whole") {
        await drop("said under it");
        await same();
        return;
      }
      const done = await s.store.write((tx) => tx.query(`${DAMAGES["gone"]} RETURNING 1`));
      expect(done.rows).toHaveLength(1);
      const events = () => rows("SELECT count(*)::int AS n FROM log_events");
      const before = await events();
      await expect(drop("said under it")).rejects.toThrow("the deletion does not list it");
      expect(await events()).toEqual(before);
    },
    T,
  );

  it.each(["said one", "said three"])(
    "a write rebuilt over, then taken by a deletion, %s first: carried over, and the log replays to them",
    async (first) => {
      await undone();
      await later();
      expect(await rebuilt()).toBe("schema.switched");
      await gone("executed", first, ...(first === "said one" ? ["said three"] : ["said one"]));
      await draft([budget([LOOSE, NOTE, MORE, text("last")])]);
      expect((await rows("SELECT type FROM log_events ORDER BY seq")).at(-1)?.type).toBe(
        "schema.switched",
      );
      await same();
    },
    T,
  );
});
