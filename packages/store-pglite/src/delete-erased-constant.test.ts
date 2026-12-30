// Carrying out a deletion removes a touched row's history over one stretch of record time
// (03-deletion «The version table when a deletion is executed»). A constant a schema switch filled
// that goes with the deletion was recorded at the switch, which may be before every write the
// deletion clears a block of: the stretch begins at the switch then. Fictional data.

import { readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { appendImportEvent, importIntoStaging } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import { endsMayBeUnnamed } from "../../test-backend/src/interval-ends-off.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  AMOUNT,
  type Any,
  budget,
  confirm,
  draft,
  drop,
  end,
  FILLED,
  fills,
  finish,
  goOn,
  now,
  type Op,
  preview,
  rows,
  s,
  say,
  seenNow,
  T,
  TENANT,
  text,
  USER,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const DIR = new URL("../../test-backend/fixtures/over-constant/", import.meta.url);
const [LOOSE, OWNER, MORE] = [text("amount"), text("owner", { required: true }), text("more")];
const PLACE = text("place", { required: true, backfill: { const: "none" } });
const PLACED = text("place", { required: true });
/** `amount`, made optional in these logs, made required again. */
const TIGHT = text("amount", { required: true, backfill: { const: "0" } });

/** What the last deletion lists: blocks of writes and of constants. */
const listed = async () => {
  const [p] = await rows(
    "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions' ORDER BY c.seq DESC LIMIT 1",
  );
  return (JSON.parse(p.body) as { seq: number; path: string }[]).filter((x) =>
    /^(fields|span|backfill)\//.test(x.path),
  );
};
/** The cells of rows' history recorded from `o` on and before `c`, over every version of the table. */
const cellsIn = async (o: number, c: number) => {
  const tables = await rows<{ t: string }>(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_name LIKE 't\\_%\\_\\_ver' ORDER BY 1",
  );
  const out: string[] = [];
  for (const { t } of tables)
    for (const _ of await rows(`SELECT 1 FROM "${t}" WHERE rec_from >= $1 AND rec_from < $2`, [
      o,
      c,
    ]))
      out.push(t);
  return out;
};
const opOf = (v: string) => Number(/^v(\d+)/.exec(v)?.[1]);
const erased = () =>
  rows<{ row_id: string; rec_from: unknown; rec_to: unknown }>(
    "SELECT row_id, rec_from, rec_to FROM erased_stretches ORDER BY row_id",
  );

// The interval of `four` on `place` in these logs does not say who gave its end; the constant filled
// after it does not either, and goes with any deletion on the entity. The cancellation of a first
// deletion gives `four` again, so the second lists nothing of a write before the constant.
describe.each(readdirSync(DIR).map((f) => f.replace(".json.gz", "")))("a log of %s", (release) => {
  /**
   * Up to the second deletion: the constant is filled at the switch returned, and the table built
   * again by one after it. `second`: another switch fills a constant before the last write, one that
   * `stays` or one that `goes` with it. `besides`: the slot's other table; `before`: written before
   * the switch.
   */
  const made = async (
    o: { second?: "stays" | "goes"; besides?: Op; before?: () => Promise<unknown> } = {},
  ) => {
    const put = (fields: readonly Op[]) =>
      draft([budget(fields), ...(o.besides === undefined ? [] : [o.besides])]);
    endsMayBeUnnamed("an interval of the release does not say who gave its end");
    const file = readFileSync(new URL(`${release}.json.gz`, DIR));
    const x = JSON.parse(gunzipSync(file).toString("utf8"))["written over a constant"];
    await s.reset();
    const { manifest } = await importIntoStaging({ staging: s.store, body: bodyOf(x.log) });
    await appendImportEvent(s.store, { user: USER, tenant: TENANT, manifest, now: now() } as never);
    await goOn();
    const [{ tail }] = await rows("SELECT max(seq) AS tail FROM log_events");
    await put([LOOSE, OWNER, text("place")]);
    await put([LOOSE, OWNER, text("place"), MORE]);
    await o.before?.();
    await put([LOOSE, OWNER, PLACE, MORE]);
    if (o.second === "stays") await put([TIGHT, OWNER, PLACED, MORE]);
    if (o.second === "goes") {
      // Left empty from a day on, which gives no end; filled again.
      await put([LOOSE, OWNER, text("place"), MORE]);
      const emptied = {
        valid_from: "2026-04-20",
        acknowledge: ["overwrite"],
        set: { place: null },
      };
      await say("said empty", emptied, await seenNow());
      await put([LOOSE, OWNER, PLACE, MORE]);
    }
    await say(
      "said last",
      { valid_from: "2026-01-17", set: { amount: "secret9" } },
      await seenNow(),
    );
    const [filled] = await rows(
      "SELECT e.seq, COALESCE(e.op, e.seq) AS op FROM log_events e JOIN log_content c ON c.seq = e.seq WHERE c.path LIKE 'backfill/%' AND e.seq > $1 ORDER BY e.seq LIMIT 1",
      [tail],
    );
    await end("cancelled", (await drop("said last")).id);
    await put([o.second === "stays" ? AMOUNT : LOOSE, OWNER, PLACED, MORE, text("again")]);
    return { seq: Number(filled.seq), op: Number(filled.op) };
  };

  it(
    "deleted again after a cancellation: the history goes from the switch that filled it",
    async () => {
      const filled = await made();
      const p = await preview("said last");
      expect(p.preview.history_erased.map((x: Any) => x.from)).toEqual([filled.op]);
      const receipt = await confirm(p, "dc_9");
      expect(receipt.history_erased.map((x: Any) => x.from)).toEqual([filled.op]);
      const { id } = receipt.deletion;
      const [{ c }] = await rows("SELECT max(confirmed_seq) AS c FROM deletions");
      // In the table the switch made, retired since, and in the one made from it.
      expect(new Set(await cellsIn(filled.op, Number(c))).size).toBeGreaterThan(1);
      const cleared = await listed();
      expect(cleared.some((x) => x.seq === filled.seq && x.path.startsWith("backfill/"))).toBe(
        true,
      );
      expect(cleared.filter((x) => x.seq < filled.seq)).toEqual([]);
      await finish("executed", id, ["secret9"]);
      expect((await erased()).map((x) => Number(x.rec_from))).toEqual([filled.op]);
      expect(await cellsIn(filled.op, Number(c))).toEqual([]);
    },
    T,
  );

  it(
    "another switch filled a field right after, and its constant stays: from the one listed",
    async () => {
      const filled = await made({ second: "stays" });
      const { id } = await drop("said last");
      const switches = (await listed()).filter((x) => x.path.startsWith("backfill/"));
      expect(switches.map((x) => x.seq)).toEqual([filled.seq]);
      expect((await fills()).some((x) => x.path.startsWith("backfill/t1/f1/"))).toBe(true);
      await finish("executed", id, ["secret9"]);
      expect((await erased()).map((x) => Number(x.rec_from))).toEqual([filled.op]);
    },
    T,
  );

  it(
    "the constants of two switches go: from the earlier",
    async () => {
      const filled = await made({ second: "goes" });
      const { id } = await drop("said last");
      const cleared = await listed();
      const switches = cleared.filter((x) => x.path.startsWith("backfill/")).map((x) => x.seq);
      expect(switches).toHaveLength(2);
      expect(Math.min(...switches)).toBe(filled.seq);
      expect(Math.max(...switches)).toBeGreaterThan(filled.seq);
      expect(cleared.filter((x) => x.seq < filled.seq)).toEqual([]);
      await finish("executed", id, ["secret9"]);
      expect((await erased()).map((x) => Number(x.rec_from))).toEqual([filled.op]);
    },
    T,
  );

  /** Another row, made by `words`; and a change to it. */
  const another = async (words: string) => {
    const set = { amount: "b1", owner: "o1", place: "p1" };
    const op = { table: "budget", intent: "insert", valid_from: "2026-02-03", set };
    return (await w(words, [op])).ops[0];
  };
  const change = async (words: string, was: Any) => {
    const { entity } = was.target;
    const op = {
      table: "budget",
      intent: "update",
      entity,
      ver: was.ver,
      valid_from: "2026-02-10",
    };
    return opOf((await w(words, [{ ...op, set: { amount: "b2" } }])).ops[0].ver);
  };
  /** Carries out the deletion of `words`; where each row's or entity's history goes from. */
  const goneFrom = async (...words: string[]) => {
    const { id } = await drop(...words);
    await finish("executed", id, ["secret9"]);
    return new Map((await erased()).map((x) => [x.row_id, Number(x.rec_from)]));
  };

  // What the constant's block says of its entity is gone in a replay: the switch counts for each row
  // of the table the deletion touches that was there to be filled, and for no other.
  it(
    "with a write on a row there at the switch, no constant on it: both from the switch",
    async () => {
      let was: Any;
      const filled = await made({
        before: async () => {
          was = await another("said other");
        },
      });
      expect(await change("said change", was)).toBeGreaterThan(filled.op);
      const from = await goneFrom("said last", "said change");
      expect(from.size).toBe(2);
      expect(from.get(was.target.entity)).toBe(filled.op);
      expect([...from.values()]).toEqual([filled.op, filled.op]);
    },
    T,
  );

  it(
    "with a write on a row made after the switch: that one from the write",
    async () => {
      const filled = await made();
      const was = await another("said other");
      const changed = await change("said change", was);
      const from = await goneFrom("said last", "said change");
      expect(from.size).toBe(2);
      expect(from.get(was.target.entity)).toBe(changed);
      expect([...from.values()].sort((a, b) => a - b)).toEqual([filled.op, changed]);
    },
    T,
  );

  it(
    "with a write on another table, on a row there at the switch: that one from the write",
    async () => {
      const notes = {
        name: "notes",
        kind: "base",
        description: "notes",
        time: { type: "none" },
        fields: [text("body", { required: true })],
      };
      let was: Any;
      const filled = await made({
        besides: notes,
        before: async () => {
          const op = { table: "notes", intent: "insert", set: { body: "x1" } };
          was = (await w("said note", [op])).ops[0];
        },
      });
      const { row } = was.target;
      const op = { table: "notes", intent: "correct", row, ver: was.ver, set: { body: "x2" } };
      const changed = opOf((await w("said change", [op])).ops[0].ver);
      const from = await goneFrom("said last", "said change");
      expect(from.size).toBe(2);
      expect(from.get(row)).toBe(changed);
      expect(changed).toBeGreaterThan(filled.op);
      expect([...from.values()].sort((a, b) => a - b)).toEqual([filled.op, changed]);
    },
    T,
  );
});

// Where the constant's switch is after the first write listed, or no constant is listed, the
// stretch begins at that write.
describe.each(["none", "event", "state"] as const)(
  "a constant that does not move it: %s",
  (kind) => {
    it.each([["said two"], ["said one", "said two"]])(
      "deleting %s %s",
      async (...words: string[]) => {
        await draft([budget([AMOUNT, text("owner")], kind)]);
        const on = kind === "event" ? { on: "2026-01-05" } : {};
        const at = (d: string) => (kind === "state" ? { valid_from: d } : {});
        const one = await w("said one", [
          { table: "budget", intent: "insert", ...at("2026-01-05"), set: { ...on, amount: "a1" } },
        ]);
        const target = one.ops[0].target;
        await draft([budget([AMOUNT, FILLED], kind)]);
        const two = await w("said two", [
          {
            table: "budget",
            intent: "update",
            ...(kind === "state" ? { entity: target.entity } : { row: target.row }),
            ver: one.ops[0].ver,
            ...at("2026-01-09"),
            set: { amount: "a2" },
          },
        ]);
        await draft([budget([AMOUNT, text("owner", { required: true }), text("again")], kind)]);
        const { id } = await drop(...words);
        const first = words.includes("said one") ? one : two;
        await finish("executed", id);
        expect((await erased()).map((x) => Number(x.rec_from))).toEqual([opOf(first.ops[0].ver)]);
      },
      T,
    );
  },
);
