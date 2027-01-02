// What a deletion's preview and receipt say of the values it does not take away and that are read on
// fewer days after it (03-deletion «What the preview and the receipt must state», `now_shorter`),
// and which fields a row kept is left without (`cleared`). Every stretch lost of random histories is
// compared day by day in ./testing/preview-says.fixture.ts.

import { pending, resolve } from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import {
  AMOUNT,
  type Any,
  budget,
  confirm,
  ctx,
  draft,
  FILLED,
  preview,
  rows,
  s,
  sv,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";
import { notToldAlike } from "./testing/sent-again.fixture.ts";

useFilledConstants();

const NOTE = text("note");
type Days = readonly [from: string, to?: string];
let last: Any = null;
/**
 * One write to the one entity, having read it at `ver` and pointing at its words for each value;
 * `values` null: a revoke. Its `seq`.
 */
const said = async (
  words: string,
  values: Any,
  [from, to]: Days,
  ver: string = last?.ver,
): Promise<number> => {
  const target = last === null ? {} : { ...last.target, ver };
  const r = await w(words, [
    {
      table: "budget",
      ...target,
      intent: values === null ? "revoke" : last === null ? "insert" : "update",
      valid_from: from,
      ...(to !== undefined ? { valid_to: to } : {}),
      ...(values === null
        ? {}
        : {
            set: values,
            evidence_by_field: Object.fromEntries(Object.keys(values).map((f) => [f, [0]])),
          }),
    },
  ]);
  last = { ...r.ops[0], ver: r.ops[0].ver ?? last?.ver };
  const [e] = await rows<{ seq: unknown }>(
    "SELECT max(seq) AS seq FROM log_events WHERE type LIKE 'write.%'",
  );
  return Number(e?.seq);
};
const start = async (fields: readonly Any[] = [AMOUNT, NOTE]) => {
  last = null;
  await draft([budget(fields)]);
};
const days = (v: Any): string => `${v.valid_from ?? ""}..${v.valid_to ?? ""}`;
/** The list as `from_seq fields | before | after | lost why, …`. */
const listed = (p: Any): Any[] =>
  (p.now_shorter ?? []).map((x: Any) => ({
    by: x.from_seq ?? x.schema_const,
    fields: x.fields,
    before: x.before.map(days),
    after: x.after.map(days),
    lost: x.lost.map((l: Any) => `${days(l.valid)} ${l.reason}`),
  }));
/** Settles the one open conflict by going back to the value before it. */
const takePrevious = async (): Promise<void> => {
  const open = await rows("SELECT id FROM pending_items WHERE state = 'open'");
  expect(open).toHaveLength(1);
  const { id, item_ver }: Any = await pending(s.store, ctx(), { id: open[0].id } as never);
  await resolve(s.store, ctx(), { id, item_ver, decision: "take_previous" } as never);
};
/** Takes back the write `seq`; `waits`: it goes to a person, and is left there. */
const undone = async (seq: number, waits = false): Promise<void> => {
  const [e] = await rows("SELECT op FROM log_events WHERE seq = $1", [seq]);
  const r = await w("said undo", [
    {
      table: "budget",
      ...last.target,
      ver: last.ver,
      revert: { undo: Number(e.op) },
      ...(waits ? {} : { acknowledge: ["overwrite"] }),
    },
  ]);
  const open = await rows("SELECT id FROM pending_items WHERE state = 'open'");
  expect(open).toHaveLength(waits ? 1 : 0);
  last = { ...last, ver: r.ops[0].ver ?? last.ver };
};
const previewed = async (words: string): Promise<Any> => (await preview(words)).preview;

it(
  "a field left without a value anywhere is named, on a table without time too",
  async () => {
    await draft([budget([AMOUNT, NOTE], "none")]);
    const insert = { table: "budget", intent: "insert", set: { amount: "1" } };
    const [one] = (await w("said one", [insert])).ops;
    await w("said two", [
      { table: "budget", ...one.target, ver: one.ver, intent: "update", set: { note: "n" } },
    ]);
    const p = await previewed("said two");
    expect(p.rows).toMatchObject([
      { result: "kept_fields_cleared", cleared: ["note"], after: { values: { amount: "1" } } },
    ]);
    expect(p).not.toHaveProperty("now_shorter");
  },
  T,
);

it(
  "an end not given, worked out again earlier, where nothing required is left before it",
  async () => {
    await start();
    await said("said one", { amount: "1" }, ["2026-11-02"]);
    await said("said two", { amount: "2" }, ["2026-11-10"]);
    const note = await said("said three", { note: "n" }, ["2026-11-05"]);
    const p = await previewed("said one");
    expect(listed(p)).toEqual([
      {
        by: note,
        fields: { note: "n" },
        before: ["2026-11-05.."],
        after: [],
        lost: ["2026-11-05..2026-11-10 no_required_value", "2026-11-10.. end_recomputed"],
      },
    ]);
    expect(p.now_shorter_total).toBe(1);
    expect(p.rows).toMatchObject([{ result: "kept_fields_cleared", cleared: ["note"] }]);
  },
  T,
);

it(
  "nothing required: read up to where it ends now",
  async () => {
    await start();
    await said("said one", { amount: "1" }, ["2026-11-02"]);
    await said("said two", { amount: "2" }, ["2026-11-10"]);
    await draft([budget([text("amount"), NOTE])]);
    const note = await said("said three", { note: "n" }, ["2026-11-05"]);
    const p = await previewed("said one");
    expect(listed(p)).toEqual([
      {
        by: note,
        fields: { note: "n" },
        before: ["2026-11-05.."],
        after: ["2026-11-05..2026-11-10"],
        lost: ["2026-11-10.. end_recomputed"],
      },
    ]);
    expect(p.rows[0].cleared).toBeUndefined();
  },
  T,
);

it(
  "an end given: not read where nothing required is left; two fields of one write, one entry",
  async () => {
    await start([AMOUNT, NOTE, text("owner")]);
    await said("said one", { amount: "1" }, ["2026-11-02"]);
    await said("said two", { amount: "2" }, ["2026-11-10"]);
    const both = await said("said three", { note: "n", owner: "Alex" }, [
      "2026-11-05",
      "2026-11-20",
    ]);
    expect(listed(await previewed("said one"))).toEqual([
      {
        by: both,
        fields: { note: "n", owner: "Alex" },
        before: ["2026-11-05..2026-11-20"],
        after: ["2026-11-10..2026-11-20"],
        lost: ["2026-11-05..2026-11-10 no_required_value"],
      },
    ]);
  },
  T,
);

it(
  "another write runs on over it: in the receipt too, and left out of one sent again",
  async () => {
    await start();
    const one = await said("said one", { amount: "5000" }, ["2026-10-01"]);
    await said("said two", { amount: "4000" }, ["2026-11-10", "2026-11-20"]);
    await said("said three", { amount: "3000" }, ["2026-11-02"]);
    const outcome = await preview("said two");
    const want = [
      {
        by: one,
        fields: { amount: "5000" },
        before: ["2026-10-01..2026-11-02", "2026-11-20.."],
        after: ["2026-10-01..2026-11-02"],
        lost: ["2026-11-20.. covered"],
      },
    ];
    expect(listed(outcome.preview)).toEqual(want);
    const receipt = await confirm(outcome);
    expect(listed(receipt)).toEqual(want);
    expect(receipt.now_shorter_total).toBe(1);
    const again = await confirm(outcome);
    expect(again).toMatchObject({ replayed: true, omitted: expect.arrayContaining(["lists"]) });
    expect(notToldAlike(receipt, again)).toEqual([]);
    expect(again).not.toHaveProperty("now_shorter");
    expect(again).not.toHaveProperty("now_shorter_total");
  },
  T,
);

it(
  "a revoke runs on over it",
  async () => {
    await start();
    const one = await said("said one", { amount: "1", note: "n" }, ["2026-10-01"]);
    await said("said two", { amount: "2" }, ["2026-11-10", "2026-11-20"]);
    await said("said three", null, ["2026-11-02"]);
    const [x, ...more] = listed(await previewed("said two"));
    expect(more.map((y) => y.by).filter((by) => by !== one)).toEqual([]);
    expect([x, ...more].flatMap((y) => y.lost)).toContain("2026-11-20.. revoked");
  },
  T,
);

it(
  "the same value read from another write after: not listed",
  async () => {
    await start();
    await said("said one", { amount: "5000" }, ["2026-10-01"]);
    await said("said two", { amount: "4000" }, ["2026-11-10", "2026-11-20"]);
    await said("said three", { amount: "3000" }, ["2026-11-02"]);
    await said("said four", { amount: "3000" }, ["2026-11-20"]);
    const p = await previewed("said two");
    expect(p).not.toHaveProperty("now_shorter");
    expect(p).not.toHaveProperty("now_shorter_total");
  },
  T,
);

it(
  "put back by a decision that goes with the deletion: what covers the write that said it",
  async () => {
    await start();
    const one = await said("said one", { amount: "1" }, ["2026-10-01"]);
    const { ver } = last;
    await said("said two", { amount: "2" }, ["2026-11-03", "2026-11-09"]);
    await said("said three", { amount: "3" }, ["2026-11-03", "2026-11-07"], ver);
    await takePrevious();
    expect(listed(await previewed("said three"))).toEqual([
      {
        by: one,
        fields: { amount: "1" },
        before: [expect.stringMatching(/^2026-10-01/), expect.any(String)],
        after: ["2026-10-01..2026-11-03", "2026-11-09.."],
        lost: ["2026-11-03..2026-11-07 covered"],
      },
    ]);
  },
  T,
);

// The write deleted gave the value, and one that stays said it again. Its end was not given: with the
// first gone it stops where the entity has a value of another field already, nothing being required.
it(
  "a value another write said again, read on fewer days with the first gone",
  async () => {
    await start([text("amount"), NOTE]);
    await said("said one", { amount: "2" }, ["2026-10-01"]);
    await said("said two", { note: "n" }, ["2026-11-05"]);
    const again = await said("said three", { amount: "2" }, ["2026-11-01"]);
    expect(
      await rows("SELECT body FROM log_content WHERE seq = $1 AND path = 'fields/f1/0'", [again]),
    ).toEqual([{ body: expect.stringContaining('"corroborated"') }]);
    const p = await previewed("said one");
    expect(listed(p).filter((x) => x.by === again)).toEqual([
      {
        by: again,
        fields: { amount: "2" },
        before: ["2026-11-01.."],
        after: ["2026-11-01..2026-11-05"],
        lost: ["2026-11-05.. end_recomputed"],
      },
    ]);
  },
  T,
);

it.each(["undo", "take_previous"])(
  "put back by what stays (%s), and the write that said it ends earlier",
  async (how) => {
    await start();
    await said("said one", { amount: "1" }, ["2026-11-02"]);
    await said("said two", { amount: "2" }, ["2026-11-10"]);
    const note = await said("said three", { note: "n" }, ["2026-11-05"]);
    const { ver } = last;
    const other = await said("said four", { note: "m" }, ["2026-11-12", "2026-11-20"]);
    if (how === "undo") await undone(other);
    else {
      await said("said five", { note: "k" }, ["2026-11-12", "2026-11-20"], ver);
      await takePrevious();
    }
    expect(listed(await previewed("said one")).filter((x) => x.by === note)).toMatchObject([
      {
        after: [],
        lost: ["2026-11-05..2026-11-10 no_required_value", "2026-11-10.. end_recomputed"],
      },
    ]);
  },
  T,
);

it(
  "said again, and a later value on a part taken back: that day too",
  async () => {
    await start([text("amount"), NOTE]);
    await said("said one", { amount: "2" }, ["2026-10-01"]);
    await said("said two", { note: "n" }, ["2026-11-05"]);
    const again = await said("said three", { amount: "2" }, ["2026-11-01"]);
    await undone(await said("said four", { amount: "7" }, ["2026-11-08", "2026-11-09"]));
    expect(listed(await previewed("said one")).filter((x) => x.by === again)).toEqual([
      {
        by: again,
        fields: { amount: "2" },
        before: ["2026-11-01.."],
        after: ["2026-11-01..2026-11-05"],
        lost: ["2026-11-05.. end_recomputed"],
      },
    ]);
  },
  T,
);

it(
  "taken back by an undo that waited and takes effect with the deletion",
  async () => {
    await start();
    await said("said one", { amount: "1" }, ["2026-10-01"]);
    await said("said two", { amount: "5" }, ["2026-11-10"]);
    const note = await said("said three", { note: "b" }, ["2026-11-03"]);
    await undone(note, true);
    const own = listed(await previewed("said one")).filter((x) => x.by === note);
    expect(own).toHaveLength(1);
    expect(own[0].lost[0]).toBe("2026-11-03..2026-11-10 undone");
    expect(own[0].lost.join()).not.toContain("covered");
  },
  T,
);

it(
  "a constant that goes with the values it was filled beside",
  async () => {
    await start([AMOUNT, text("owner")]);
    await said("said one", { amount: "1" }, ["2026-10-01", "2026-11-01"]);
    await said("said two", { amount: "2" }, ["2026-12-01"]);
    await draft([budget([AMOUNT, FILLED])]);
    expect(listed(await previewed("said one"))).toEqual([
      {
        by: { sv },
        fields: { owner: "unset" },
        before: ["2026-10-01..2026-11-01", "2026-12-01.."],
        after: ["2026-12-01.."],
        lost: ["2026-10-01..2026-11-01 constant_deleted"],
      },
    ]);
  },
  T,
);

it.each([false, true])(
  "a constant covered is one entry, of its version; a part written back by an undo: %s",
  async (part) => {
    await start([AMOUNT, text("owner")]);
    await said("said one", { amount: "1" }, ["2026-10-01"]);
    await draft([budget([AMOUNT, FILLED])]);
    if (part)
      await undone(await said("said alex", { owner: "alex" }, ["2026-12-22", "2026-12-25"]));
    await said("said bob", { owner: "bob" }, ["2026-12-10", "2026-12-20"]);
    await said("said eve", { owner: "eve" }, ["2026-12-02"]);
    expect(listed(await previewed("said bob")).map((x) => [x.by, x.lost])).toEqual([
      [{ sv }, ["2026-12-20.. covered"]],
    ]);
  },
  T,
);

it(
  "a correction given neither end, its span earlier after",
  async () => {
    await start();
    await said("said one", { amount: "1" }, ["2026-10-01"]);
    await said("said two", { amount: "2" }, ["2026-11-10", "2026-11-20"]);
    await said("said five", { amount: "3" }, ["2026-11-25"]);
    await said("said three", { note: "n" }, ["2026-10-01"]);
    const r = await w("said four", [
      {
        table: "budget",
        ...last.target,
        ver: last.ver,
        intent: "correct",
        set: { note: "x" },
        evidence_by_field: { note: [0] },
      },
    ]);
    const [e] = await rows("SELECT max(seq) AS seq FROM log_events WHERE op = $1", [r.seq]);
    const own = listed(await previewed("said one")).filter((x) => x.by === Number(e.seq));
    expect(own).toHaveLength(1);
    expect(own[0].lost.at(-1)).toBe("2026-11-20.. end_recomputed");
  },
  T,
);

// The fourth write repeats the first between two others it did not see: in effect in the middle,
// a candidate at both ends. With the first gone all of it conflicts, and its item is decided already.
it(
  "a part that conflicts again after its item was decided: closed, nobody is asked",
  async () => {
    await start([text("amount"), NOTE]);
    await said("said one", { amount: "1" }, ["2026-10-01"]);
    const { ver } = last;
    await said("said two", { amount: "2" }, ["2026-11-01", "2026-11-03"]);
    await said("said three", { amount: "2" }, ["2026-11-07", "2026-11-09"]);
    const again = await said("said four", { amount: "1" }, ["2026-11-01", "2026-11-09"], ver);
    const open = await rows("SELECT id FROM pending_items WHERE state = 'open'");
    expect(open).toHaveLength(1);
    const { id, item_ver }: Any = await pending(s.store, ctx(), { id: open[0].id } as never);
    await resolve(s.store, ctx(), { id, item_ver, decision: "keep_effective" } as never);
    expect(listed(await previewed("said one")).filter((x) => x.by === again)).toEqual([
      {
        by: again,
        fields: { amount: "1" },
        before: ["2026-11-03..2026-11-07"],
        after: [],
        lost: ["2026-11-03..2026-11-07 closed_with_item"],
      },
    ]);
  },
  T,
);
