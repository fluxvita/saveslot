// Which switches' `tables/<t>` checksums a deletion lists (09-event-format §5.9, `positions`,
// "those that become invalid as a consequence"): those of the tables a replay from empty storage
// may build otherwise once the deletion's blocks are cleared, and none before them. Left out, the
// log could be neither imported nor, once the deletion is carried out, replayed; listed for
// nothing, an import would no longer hold the table to its checksum. Fictional data.

import { readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { appendImportEvent, importIntoStaging } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import { endsMayBeUnnamed } from "../../test-backend/src/interval-ends-off.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  AMOUNT,
  budget,
  draft,
  drop,
  FILLED,
  finish,
  goOn,
  HOW,
  now,
  rows,
  s,
  say,
  seenNow,
  start,
  T,
  TENANT,
  text,
  USER,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const [LOOSE, OWNER, MORE] = [text("amount"), text("owner", { required: true }), text("more")];
const PLACE = text("place", { required: true, backfill: { const: "none" } });
/** The switches that rebuilt the table and hold a checksum, in order. */
const rebuilt = async () =>
  (
    await rows(
      "SELECT seq FROM log_content WHERE path = 'tables/t1' AND body IS NOT NULL ORDER BY seq",
    )
  ).map((x) => Number(x.seq));
/** What the last deletion lists of `paths`. */
const listed = async (paths: RegExp) => {
  const [p] = await rows(
    "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions' ORDER BY c.seq DESC LIMIT 1",
  );
  return (JSON.parse(p.body) as { seq: number; path: string }[]).filter((x) => paths.test(x.path));
};
const table = async () =>
  (await rows("SELECT to_jsonb(x) - 'last_ver' AS r FROM t_t1_v5 x"))
    .map((x) => (typeof x.r === "string" ? x.r : JSON.stringify(x.r)))
    .sort();

// `four` of the sample is written over the constant of `owner`, and its interval on `place` does not
// say who gave its end: the constant filled into `place` later does not either, and goes with any
// deletion on the entity, and `four` is given again (filled-ends-sample-make.test.ts made the logs).
describe("a log of a release, the table rebuilt twice since", () => {
  const DIR = new URL("../../test-backend/fixtures/over-constant/", import.meta.url);
  const releases = readdirSync(DIR).map((f) => f.replace(".json.gz", ""));
  const load = async (release: string) => {
    const file = readFileSync(new URL(`${release}.json.gz`, DIR));
    const x = JSON.parse(gunzipSync(file).toString("utf8"))["written over a constant"];
    await s.reset();
    const { manifest } = await importIntoStaging({ staging: s.store, body: bodyOf(x.log) });
    await appendImportEvent(s.store, { user: USER, tenant: TENANT, manifest, now: now() } as never);
    await goOn();
  };

  it("of the last two releases that wrote such an interval", () => {
    expect(releases).toHaveLength(2);
  });

  it.each(releases.flatMap((r) => HOW.map((how) => [r, how] as const)))(
    "%s: the last write deleted, %s: imports and replays, the checksum of the switch before kept",
    async (release, how) => {
      endsMayBeUnnamed(
        "an interval of the release does not say who gave its end, nor does what rests on it",
      );
      await load(release);
      await draft([budget([LOOSE, OWNER, text("place")])]);
      await draft([budget([LOOSE, OWNER, text("place"), MORE])]);
      await draft([budget([LOOSE, OWNER, PLACE, MORE])]);
      await say(
        "said last",
        { valid_from: "2026-01-17", set: { amount: "secret9" } },
        await seenNow(),
      );
      const before = await table();
      const [first, ...since] = await rebuilt();
      expect(since).toHaveLength(2);
      const { id } = await drop("said last");
      // An interval of a write before both, and a constant of the second.
      const cleared = (await listed(/^(span|backfill)\//)).map((x) => x.seq);
      expect(cleared.some((x) => x > (first as number) && x < (since[0] as number))).toBe(true);
      expect(cleared).toContain(since[1]);
      expect((await listed(/^tables\//)).map((x) => x.seq)).toEqual(since);
      await finish(how, id, ["secret9", "2026-01-17"]);
      if (how === "cancelled") expect(await table()).toEqual(before);
      expect(await rebuilt()).toEqual(how === "cancelled" ? [first, ...since] : [first]);
    },
    T,
  );
});

describe("a log of this version", () => {
  it.each(HOW)(
    "a write after the switches, %s: every checksum is kept",
    async (how) => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("said one", "2026-03-04", { amount: "a1" });
      await draft([budget([AMOUNT, FILLED])]);
      await draft([budget([LOOSE, OWNER, MORE])]);
      await say("said two", { valid_from: "2026-05-06", set: { amount: "secret2" } });
      const all = await rebuilt();
      expect(all).toHaveLength(2);
      const { id } = await drop("said two");
      expect(await listed(/^tables\//)).toEqual([]);
      await finish(how, id, ["secret2", "2026-05-06"]);
      expect(await rebuilt()).toEqual(all);
    },
    T,
  );

  it(
    "a write between two switches: the checksum of the one after it only",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("said one", "2026-03-04", { amount: "a1" });
      await draft([budget([AMOUNT, FILLED])]);
      await say("said two", { valid_from: "2026-05-06", set: { amount: "secret2" } });
      await draft([budget([LOOSE, OWNER, MORE])]);
      const [, second] = await rebuilt();
      const { id } = await drop("said two");
      expect((await listed(/^tables\//)).map((x) => x.seq)).toEqual([second]);
      await finish("executed", id, ["secret2", "2026-05-06"]);
    },
    T,
  );
});

// What is asked for without a value or days of its own stands as recorded when its source is deleted
// (03-deletion «Definition of the result of a deletion», deviation 1), so each rebuild comes out as it
// was. A revoke that gives days is taken away with them.
describe.each(["none", "event", "state"] as const)("on a table of time %s", (kind) => {
  /** A row, an operation on it saying "said op", a switch that rebuilds the table. */
  const made = async (op: (first: number, ver: string) => object) => {
    await draft([budget([AMOUNT, text("owner")], kind)]);
    const when = kind === "event" ? { on: "2026-03-04" } : {};
    const days = kind === "state" ? { valid_from: "2026-03-04" } : {};
    const r = await w("said one", [
      { table: "budget", intent: "insert", ...days, set: { amount: "a1", ...when } },
    ]);
    const { entity, row } = r.ops[0].target;
    const target = { table: "budget", ...(kind === "state" ? { entity } : { row }) };
    const two = await w("said two", [
      { ...target, ver: r.ops[0].ver, intent: "update", set: { owner: "o2" } },
    ]);
    const [{ op: second }] = await rows(
      "SELECT e.op FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE c.path = 'text' AND c.body LIKE '%said two%'",
    );
    await w("said op", [{ ...target, ...op(Number(second), two.ops[0].ver) }]);
    await draft([budget([AMOUNT, text("owner"), MORE], kind)]);
    const all = await rebuilt();
    expect(all.length).toBeGreaterThan(0);
    return all;
  };

  it.each(
    HOW.flatMap((how) => [
      [
        how,
        "a revoke of the row",
        (_: number, ver: string) => ({ ver, intent: "revoke" }),
      ] as const,
      [
        how,
        "an undo",
        (undo: number, ver: string) => ({ ver, acknowledge: ["overwrite"], revert: { undo } }),
      ] as const,
    ]),
  )(
    "%s: the source of %s before a switch: every checksum is kept",
    async (how, _name, op) => {
      const all = await made(op);
      const { id } = await drop("said op");
      expect(await listed(/^(tables|fields|span)\//)).toEqual([]);
      await finish(how, id);
      expect(await rebuilt()).toEqual(all);
    },
    T,
  );

  if (kind === "state")
    it.each(HOW)(
      "%s: a revoke of some days before a switch: the checksum of that switch",
      async (how) => {
        const all = await made((_, ver) => ({
          ver,
          intent: "revoke",
          valid_from: "2026-05-06",
          valid_to: "2026-06-07",
        }));
        const { id } = await drop("said op");
        expect((await listed(/^span\//)).map((x) => x.path)).toContain("span/existence/0");
        expect((await listed(/^tables\//)).map((x) => x.seq)).toEqual(all);
        await finish(how, id, ["2026-05-06"]);
      },
      T,
    );
});
