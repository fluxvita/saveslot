// What a deletion's preview and receipt say of a row beside what it is after (03-deletion «What the
// preview and the receipt must state»): which value each stretch of a field goes back to and whose
// (`reverted_to`), and which rows lose a stretch of their history when the deletion is carried out
// (`history_erased`). Fictional data.

import { confirmDeletion, pending, previewDeletion, resolve } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CancelSuccessor, OTHER } from "./testing/cancel-successor.fixture.ts";
import { openReusable } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let h: CancelSuccessor;
beforeAll(async () => {
  h = new CancelSuccessor(
    await openReusable("saveslot-preview-says-"),
    await openReusable("saveslot-preview-says-scratch-"),
  );
}, T);
afterAll(async () => {
  h?.close();
  await h?.s.close();
  await h?.scratch.close();
}, T);

const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}`;
const on = (from: number, to: number) => ({ valid_from: day(from), valid_to: day(to) });
/** The interval as a result gives it. */
const span = (from: number, to: number) => ({ ...on(from, to), valid_to_inclusive: day(to - 1) });

/** Previews and confirms the deletion of what was said with `words`. */
async function remove(words: string): Promise<{ preview: Any; receipt: Any }> {
  const [source] = await h.rows(
    `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%${JSON.stringify(words)}%`],
  );
  const { preview, binding } = (await previewDeletion(h.s.store, {
    sources: [source?.source_id as string],
  })) as Any;
  const receipt = (await confirmDeletion(h.s.store, h.anchor, h.ctx(), {
    binding,
    handle: `dc_${words.replaceAll(" ", "")}`,
  } as never)) as Any;
  return { preview, receipt };
}

/** The writes on one entity: the first inserts it, the others update it with the version before. */
async function writes(...ops: readonly [string, Any][]): Promise<number[]> {
  const seqs: number[] = [];
  let row: Any = { intent: "insert" };
  let first: string | undefined;
  for (const [words, { seen, ...op }] of ops) {
    const r = await h.write({ ...row, ...op, ...(seen === 0 ? { ver: first } : {}) }, [words]);
    const { target, ver } = r.ops[0];
    first ??= ver;
    row = {
      intent: "update",
      ...(target.entity ? { entity: target.entity } : { row: target.row }),
      ver,
    };
    seqs.push(Number(r.seq));
  }
  return seqs;
}

/** The user confirms, with `words`, what waits: the one open item. */
async function confirm(words: string): Promise<void> {
  const open = await h.rows("SELECT id FROM pending_items WHERE state = 'open'");
  expect(open).toHaveLength(1);
  const id = open[0]?.id as string;
  const { item_ver } = (await pending(h.s.store, h.ctx(), { id })) as Any;
  await resolve(h.s.store, h.ctx(), {
    id,
    item_ver,
    decision: "confirm",
    evidence: [{ kind: "user_message", text: words }],
  } as never);
}

/** The write of each operation, as `from_seq` names it. */
const baseOf = async (op: number): Promise<number> =>
  Number(
    (await h.rows("SELECT seq FROM log_events WHERE type = 'write.base' AND op = $1", [op]))[0]
      ?.seq,
  );

describe("the value a field goes back to", () => {
  it(
    "a state table: each stretch its own value, and the write that gave it",
    async () => {
      await h.reset({ fields: ["amount"] });
      const [one, two] = await writes(
        ["one", { ...on(1, 10), set: { amount: "1" } }],
        ["two", { ...on(10, 20), set: { amount: "2" } }],
        // It covers a day the value changes on, which it says it means to.
        ["three", { ...on(5, 15), set: { amount: "3" }, acknowledge: ["overwrite"] }],
      );
      const back = {
        amount: [
          {
            value: "1",
            from_seq: await baseOf(one as number),
            valid: span(5, 10),
            reason: "later_write_removed",
          },
          {
            value: "2",
            from_seq: await baseOf(two as number),
            valid: span(10, 15),
            reason: "later_write_removed",
          },
        ],
      };
      const { preview, receipt } = await remove("three");
      expect(preview.rows.map((r: Any) => r.reverted_to)).toEqual([back]);
      expect(receipt.rows.map((r: Any) => r.reverted_to)).toEqual([back]);
    },
    T,
  );

  it(
    "a value an undo wrote back, its own words deleted: the one before it",
    async () => {
      await h.reset({ fields: ["amount"] });
      const [one, , three] = await writes(
        ["one", { ...on(1, 28), set: { amount: "1" } }],
        ["two", { ...on(10, 20), set: { amount: "2" } }],
        ["three", { ...on(10, 20), set: { amount: "3" } }],
      );
      const { entity } = (
        await h.rows("SELECT target_row AS entity FROM log_events WHERE seq = $1", [
          await baseOf(three as number),
        ])
      )[0] as Any;
      await h.write({ entity, revert: { undo: three } }, ["undo it"]);
      const { preview } = await remove("two");
      expect(preview.rows.map((r: Any) => r.reverted_to)).toEqual([
        {
          amount: [
            {
              value: "1",
              from_seq: await baseOf(one as number),
              valid: span(10, 20),
              reason: "revert_source_removed",
            },
          ],
        },
      ]);
    },
    T,
  );

  it(
    "the days a revoke no longer covers: the interval, and each field's value there",
    async () => {
      await h.reset({ fields: ["amount", "place"], required: ["amount", "place"] });
      const [one] = await writes(["one", { ...on(1, 28), set: { amount: "1", place: "Harbour" } }]);
      const { entity } = (
        await h.rows("SELECT target_row AS entity FROM log_events WHERE seq = $1", [
          await baseOf(one as number),
        ])
      )[0] as Any;
      await h.write({ intent: "revoke", entity, ...on(5, 15) }, ["not then"]);
      const { preview, receipt } = await remove("not then");
      const reason = "revoke_removed";
      const from_seq = await baseOf(one as number);
      expect(preview.rows.map((r: Any) => [r.gaps_closed, r.reverted_to])).toEqual([
        [
          [span(5, 15)],
          {
            amount: [{ value: "1", from_seq, valid: span(5, 15), reason }],
            place: [{ value: "Harbour", from_seq, valid: span(5, 15), reason }],
          },
        ],
      ]);
      expect(receipt.rows[0].gaps_closed).toEqual(preview.rows[0].gaps_closed);
    },
    T,
  );

  it(
    "a later write given no end, extending over the stretch of the one deleted",
    async () => {
      await h.reset({ fields: ["amount"] });
      const [, , three] = await writes(
        ["one", { valid_from: day(1), set: { amount: "1" } }],
        ["two", { valid_from: day(20), set: { amount: "2" } }],
        ["three", { valid_from: day(5), set: { amount: "3" } }],
      );
      const { preview } = await remove("two");
      expect(preview.rows.map((r: Any) => r.reverted_to)).toEqual([
        {
          amount: [
            {
              value: "3",
              from_seq: await baseOf(three as number),
              valid: { valid_from: day(20), valid_to: null },
              reason: "later_write_removed",
            },
          ],
        },
      ]);
    },
    T,
  );

  it(
    "a later write given no end, past the end of the one deleted too, where there was no value",
    async () => {
      await h.reset({ fields: ["amount"] });
      const [, three] = await writes(
        ["two", { ...on(20, 25), set: { amount: "2" } }],
        ["three", { valid_from: day(5), set: { amount: "3" } }],
      );
      const { preview } = await remove("two");
      expect(preview.rows.map((r: Any) => [r.gaps_closed, r.reverted_to])).toEqual([
        [
          [{ valid_from: day(25), valid_to: null }],
          {
            amount: [
              {
                value: "3",
                from_seq: await baseOf(three as number),
                valid: { valid_from: day(20), valid_to: null },
                reason: "later_write_removed",
              },
            ],
          },
        ],
      ]);
    },
    T,
  );

  it(
    "an event table: the row's, without an interval; the other field is not listed",
    async () => {
      await h.reset({ fields: ["amount", "place"], time: "event" });
      const [one] = await writes(
        ["one", { set: { date: day(3), amount: "45", place: "Harbour" } }],
        ["two", { set: { amount: "54" } }],
      );
      const { preview } = await remove("two");
      expect(preview.rows.map((r: Any) => [r.result, r.reverted_to])).toEqual([
        [
          "fields_reverted",
          {
            amount: [
              { value: "45", from_seq: await baseOf(one as number), reason: "later_write_removed" },
            ],
          },
        ],
      ]);
    },
    T,
  );

  it(
    "a value an undo wrote back that waited for the user, its own words deleted: the reason is the undo",
    async () => {
      await h.reset({ fields: ["amount"], others: true, userConfirms: true });
      const one = await h.write({ intent: "insert", ...on(1, 28), set: { amount: "1" } }, ["one"]);
      const entity = one.ops[0].target.entity as string;
      const two = await h.write(
        {
          intent: "update",
          entity,
          ver: one.ops[0].ver,
          ...on(10, 20),
          set: { amount: "2" },
        },
        ["two"],
      );
      const three = await h.write(
        {
          intent: "update",
          entity,
          ver: two.ops[0].ver,
          ...on(10, 20),
          set: { amount: "3" },
          acknowledge: ["overwrite"],
        },
        ["three"],
        undefined,
        OTHER,
      );
      // It takes away what another connection wrote: it waits.
      await h.write({ entity, revert: { undo: three.seq } }, ["undo it"]);
      await confirm("indeed");
      const { preview } = await remove("two");
      expect(preview.rows.map((r: Any) => r.reverted_to)).toEqual([
        {
          amount: [
            {
              value: "1",
              from_seq: await baseOf(one.seq),
              valid: span(10, 20),
              reason: "revert_source_removed",
            },
          ],
        },
      ]);
    },
    T,
  );

  it(
    "a write of which one field takes effect: the other, in effect all along, is listed",
    async () => {
      await h.reset({ fields: ["amount", "place"] });
      const [, , three] = await writes(
        ["one", { ...on(1, 28), set: { amount: "1", place: "A" } }],
        ["two", { ...on(1, 28), set: { amount: "2" } }],
        ["three", { ...on(1, 28), set: { amount: "3", place: "B" }, seen: 0 }],
        ["four", { ...on(5, 10), set: { place: "C" } }],
      );
      const sources = await h.rows(
        `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
         WHERE c.path = 'text' AND (c.body LIKE '%"two"%' OR c.body LIKE '%"four"%')`,
      );
      expect(sources).toHaveLength(2);
      const { preview } = (await previewDeletion(h.s.store, {
        sources: sources.map((x: Any) => x.source_id),
      })) as Any;
      // Listed with every field of the write, the one in effect before too.
      expect(preview.now_effective.map((x: Any) => x.fields)).toEqual([
        { amount: "3", place: "B" },
      ]);
      expect(preview.rows.map((r: Any) => r.reverted_to)).toEqual([
        {
          place: [
            {
              value: "B",
              from_seq: await baseOf(three as number),
              valid: span(5, 10),
              reason: "later_write_removed",
            },
          ],
        },
      ]);
    },
    T,
  );

  it(
    "more than 50 stretches: the earliest 50 of each list, and how many there are",
    async () => {
      const at = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
      await h.reset({ fields: ["amount"] });
      await writes(
        ...Array.from(
          { length: 52 },
          (_, i) =>
            [
              `said ${i}`,
              { valid_from: at(2 * i), valid_to: at(2 * i + 1), set: { amount: String(i + 1) } },
            ] as [string, Any],
        ),
        // Past the revoke: the entity is there before the deletion too.
        ["kept", { valid_from: at(200), valid_to: at(210), set: { amount: "99" } }],
      );
      const [{ entity }] = (await h.rows(
        "SELECT DISTINCT target_row AS entity FROM log_events WHERE type = 'write.base'",
      )) as Any;
      await h.write({ intent: "revoke", entity, valid_from: at(0), valid_to: at(150) }, ["gone"]);
      const { preview, receipt } = await remove("gone");
      for (const { rows } of [preview, receipt]) {
        const [row] = rows;
        expect(row.gaps_closed.map((x: Any) => x.valid_from)).toEqual(
          Array.from({ length: 50 }, (_, i) => at(2 * i)),
        );
        expect(row.reverted_to.amount.map((x: Any) => x.value)).toEqual(
          Array.from({ length: 50 }, (_, i) => String(i + 1)),
        );
        expect([row.gaps_closed_total, row.reverted_to_total]).toEqual([52, 52]);
      }
    },
    T,
  );

  it(
    "not a value that takes effect because of the deletion, nor a stretch left empty",
    async () => {
      await h.reset({ fields: ["amount"] });
      await writes(
        ["one", { ...on(1, 28), set: { amount: "1" } }],
        ["two", { ...on(5, 15), set: { amount: "2" } }],
        ["three", { ...on(5, 15), set: { amount: "3" }, seen: 0 }],
      );
      const { preview } = await remove("two");
      expect(preview.now_effective.map((x: Any) => x.fields)).toEqual([{ amount: "3" }]);
      expect(preview.rows.map((r: Any) => r.reverted_to)).toEqual([undefined]);

      await h.reset({ fields: ["amount"] });
      await writes(
        ["one", { ...on(1, 10), set: { amount: "1" } }],
        ["two", { ...on(10, 15), set: { amount: "2" } }],
      );
      expect((await remove("two")).preview.rows.map((r: Any) => r.reverted_to)).toEqual([
        undefined,
      ]);
    },
    T,
  );
});

describe("the rows that lose a stretch of their history", () => {
  /** What the executions recorded, by row. */
  const erased = async () =>
    (
      await h.rows("SELECT row_id, rec_from, rec_to FROM erased_stretches ORDER BY row_id, rec_to")
    ).map((x) => ({ row: x.row_id, from: Number(x.rec_from), to: Number(x.rec_to) }));
  const said = (receipt: Any) =>
    receipt.history_erased
      .map((x: Any) => ({ row: x.target.entity ?? x.target.row, from: x.from, to: x.to }))
      .sort((a: Any, b: Any) => (a.row < b.row ? -1 : 1));

  it(
    "each from its earliest write deleted to the confirmation, as the execution records them",
    async () => {
      await h.reset({ fields: ["amount", "place"] });
      const [, two] = await writes(
        ["one", { ...on(1, 28), set: { amount: "1", place: "Harbour" } }],
        ["two", { ...on(5, 15), set: { amount: "2" } }],
      );
      const { preview, receipt } = await remove("two");
      const target = receipt.rows[0].target;
      expect(preview.history_erased).toEqual([{ target, from: two }]);
      expect(preview.history_erased_total).toBe(1);
      expect(preview.history_erased_tables).toEqual([{ table: target.table, count: 1 }]);
      expect(receipt.history_erased).toEqual([{ target, from: two, to: Number(receipt.seq) }]);
      await h.carryOut(receipt.deletion.id);
      expect(await erased()).toEqual(said(receipt));
    },
    T,
  );

  it(
    "a row whose values stay is marked, and one deleted whole is there too",
    async () => {
      await h.reset({ fields: ["amount"] });
      // The same value said again later: what goes is a value nothing shows any more.
      await writes(
        ["one", { ...on(5, 15), set: { amount: "1" } }],
        ["two", { ...on(5, 15), set: { amount: "2" } }],
      );
      const stays = (await remove("one")).preview;
      expect(stays.rows.map((r: Any) => r.result)).toEqual(["sources_changed"]);
      expect(stays.history_erased.map((x: Any) => x.values_unchanged)).toEqual([true]);

      await h.reset({ fields: ["amount"] });
      await writes(["one", { ...on(5, 15), set: { amount: "1" } }]);
      const { preview, receipt } = await remove("one");
      expect(preview.rows.map((r: Any) => r.result)).toEqual(["deleted"]);
      expect(preview.history_erased.map((x: Any) => x.values_unchanged)).toEqual([undefined]);
      await h.carryOut(receipt.deletion.id);
      expect(await erased()).toEqual(said(receipt));
    },
    T,
  );

  it(
    "under an earlier deletion still pending: from where the execution takes it",
    async () => {
      await h.reset({ fields: ["amount"] });
      await writes(
        ["one", { ...on(1, 28), set: { amount: "1" } }],
        ["two", { ...on(5, 15), set: { amount: "2" } }],
        ["three", { ...on(10, 20), set: { amount: "3" } }],
      );
      const first = (await remove("two")).receipt;
      const second = (await remove("three")).receipt;
      await h.carryOut(second.deletion.id);
      expect(await erased()).toEqual(said(second));
      await h.carryOut(first.deletion.id);
      expect((await erased()).find((x) => x.to === Number(first.seq))).toEqual(said(first)[0]);
    },
    T,
  );
});
