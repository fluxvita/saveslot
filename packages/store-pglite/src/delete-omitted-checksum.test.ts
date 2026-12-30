// A switch's `tables/<t>` checksum a deletion of 0.7.0-rc.0 should have listed and did not
// (09-event-format §5.5): the log replays and imports all the same, and the replay says which table
// it did not compare. Any other table that does not agree still stops it. Fictional data.

import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  importIntoStaging,
  reconcileLog,
  type UncheckedRebuild,
} from "@fluxvita/saveslot-kernel";
import { clearedSinceSwitch } from "@fluxvita/saveslot-kernel/testing";
import { describe, expect, it } from "vitest";
import { endsMayBeUnnamed } from "../../test-backend/src/interval-ends-off.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  AMOUNT,
  budget,
  clockFrom,
  draft,
  drop,
  end,
  FILLED,
  HOW,
  holding,
  now,
  ra,
  rb,
  rows,
  s,
  say,
  start,
  T,
  TENANT,
  text,
  USER,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";

useFilledConstants();

describe("a deletion of 0.7.0-rc.0 that left the checksum out", () => {
  const SAMPLE = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL("../../test-backend/fixtures/omitted-checksum/0.7.0-rc.0.json.gz", import.meta.url),
      ),
    ).toString("utf8"),
  ) as Record<"confirmed" | "executed", string[]>;
  /** The sample taken in; the tables the import did not compare. */
  const load = async (which: keyof typeof SAMPLE) => {
    endsMayBeUnnamed("the release's own");
    clockFrom("2026-11-10T12:00:00.000Z"); // the pending one is due a day after its confirmation
    const heard: UncheckedRebuild[] = [];
    await s.reset();
    const { manifest } = await importIntoStaging({
      staging: s.store,
      body: bodyOf(SAMPLE[which]),
      onUnchecked: (x) => heard.push(x),
    });
    await appendImportEvent(s.store, { user: USER, tenant: TENANT, manifest, now: now() } as never);
    return heard;
  };
  const replayed = async () => {
    const heard: UncheckedRebuild[] = [];
    await replaysAsLive(s.store, ra, rb, { exportedAt: now(), onUnchecked: (x) => heard.push(x) });
    return heard;
  };
  /** The last switch that rebuilt the table: its checksum is there. */
  const last = async () => {
    const [x] = await rows(
      "SELECT max(seq) AS seq FROM log_content WHERE path = 'tables/t1' AND body IS NOT NULL",
    );
    return Number(x.seq);
  };
  const cells = async () => {
    const [x] = await rows(
      "SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled' WHERE v.state = 'current'",
    );
    const { physical } = JSON.parse(x.body).tables[0];
    return (await rows(`SELECT to_jsonb(x) - 'last_ver' AS r FROM "${physical.table}" x`))
      .map((y) => (typeof y.r === "string" ? y.r : JSON.stringify(y.r)))
      .sort();
  };

  it(
    "carried out there: imports, replays, and says so each time",
    async () => {
      const [heard] = await load("executed");
      const at = await last();
      expect(heard).toMatchObject({ switch: at, table: "t1" });
      expect((heard as UncheckedRebuild).cleared_by.every((x) => x > at)).toBe(true);
      const again = await replayed();
      expect(again.length).toBeGreaterThan(0);
      for (const x of again) expect(x).toMatchObject({ switch: at, table: "t1" });
    },
    T,
  );

  it(
    "carried out there, and nobody told of what is not compared: it stops as before",
    async () => {
      await load("executed");
      await ra.reset();
      await expect(reconcileLog({ live: s.store, scratch: ra.store })).rejects.toThrow(
        /table t1 rebuilt to/,
      );
      await ra.reset();
      await expect(
        importIntoStaging({ staging: ra.store, body: bodyOf(SAMPLE.executed) }),
      ).rejects.toThrow("apply stopped at this event");
    },
    T,
  );

  it.each(HOW)(
    "pending there, %s here",
    async (how) => {
      // The file holds the pending content, so everything agrees yet.
      expect(await load("confirmed")).toEqual([]);
      const at = await last();
      // Its own export holds placeholders instead.
      expect((await replayed()).map((x) => x.switch)).toContain(at);
      const before = await cells();
      const [{ id }] = await rows("SELECT id FROM deletions WHERE state = 'pending'");
      await end(how, id);
      const after = await replayed();
      if (how === "cancelled") {
        expect(after).toEqual([]);
        return;
      }
      expect(after.map((x) => x.switch)).toContain(at);
      expect(await cells()).toEqual(before);
      expect(await holding(["said-last"])).toEqual([]);
    },
    T,
  );
});

/** The checksum of the last switch, changed in the log's content. */
const spoil = async () => {
  const [x] = await rows(
    "SELECT max(seq) AS seq FROM log_content WHERE path = 'tables/t1' AND body IS NOT NULL",
  );
  await s.store.write((tx) =>
    tx.query(
      `UPDATE log_content SET body = jsonb_set(body::jsonb, '{rows}', '99')::text WHERE seq = $1 AND path = 'tables/t1'`,
      [x.seq],
    ),
  );
  return Number(x.seq);
};

/** The tombstone of the last deletion carried out. */
const tombstone = async () =>
  Number(
    (await rows("SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.executed'"))[0].seq,
  );

describe("what counts as cleared since the switch, besides a write on the table", () => {
  it(
    "a stretch the switch filled with a constant",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("said one", "2026-03-04", { amount: "a1" });
      await say("said two", { valid_from: "2026-05-06", set: { owner: "o2" } });
      await draft([budget([AMOUNT, FILLED])]);
      const [x] = await rows(
        "SELECT max(seq) AS seq FROM log_events WHERE type = 'schema.switched'",
      );
      const at = Number(x.seq);
      const d = await drop("said two");
      expect(d.fills).toBeGreaterThan(0);
      await end("executed", d.id);
      // As if the write's own blocks had been cleared before the switch: only the stretch is left.
      await s.store.write((tx) =>
        tx.query(
          `UPDATE log_content SET removed_by = $1 WHERE removed_by IS NOT NULL AND seq IN
             (SELECT seq FROM log_events WHERE type = 'write.base')`,
          [at],
        ),
      );
      const cleared = (table: string) =>
        s.store.read((tx) => clearedSinceSwitch(tx, at as never, table));
      expect(await cleared("t1")).toEqual([await tombstone()]);
      expect(await cleared("t2")).toEqual([]);
    },
    T,
  );

  // The item cleared is the other table's. Its block does not say so any longer, and the event that
  // gave it again has a row on each table: it counts for both (09-event-format §5.5).
  it(
    "an item an earlier deletion gave again, of an event with rows on both tables",
    async () => {
      const other = { ...budget([AMOUNT]), name: "other" };
      await draft([budget([AMOUNT]), other]);
      const made = await w("said one", [
        { table: "budget", intent: "insert", valid_from: "2026-03-04", set: { amount: "a1" } },
        { table: "other", intent: "insert", valid_from: "2026-03-04", set: { amount: "b1" } },
      ]);
      const on = made.ops.map((x: { target: { entity: string }; ver: string }, i: number) => ({
        table: i === 0 ? "budget" : "other",
        entity: x.target.entity,
        ver: x.ver,
        intent: "update",
      }));
      const three = await w(
        "said three",
        on.map((x: object) => ({ ...x, valid_from: "2026-07-08", set: { amount: "c3" } })),
      );
      // Each ends where "said three" begins, and is given again without it.
      for (const [i, words] of ["said two", "said else"].entries())
        await w(words, [
          {
            ...on[i],
            ver: three.ops[i].ver,
            valid_from: "2026-05-06",
            valid_to: "next_change",
            set: { amount: `d${i}` },
          },
        ]);
      await end("cancelled", (await drop("said three")).id);
      await draft([budget([AMOUNT, text("more")]), other]);
      const at = await spoil();
      await end("executed", (await drop("said else")).id);
      const [kept] = await rows(
        "SELECT body FROM log_content WHERE seq = $1 AND path = 'tables/t1'",
        [at],
      );
      expect(kept.body).not.toBeNull();
      const heard: UncheckedRebuild[] = [];
      await ra.reset();
      await reconcileLog({ live: s.store, scratch: ra.store, onUnchecked: (x) => heard.push(x) });
      expect(heard).toEqual([{ switch: at, table: "t1", cleared_by: [await tombstone()] }]);
    },
    T,
  );
});

describe("a table that does not agree for another reason stops the replay", () => {
  const stops = async (seq: number) => {
    await ra.reset();
    const heard: UncheckedRebuild[] = [];
    await expect(
      reconcileLog({ live: s.store, scratch: ra.store, onUnchecked: (x) => heard.push(x) }),
    ).rejects.toThrow(new RegExp(`stopped at seq ${seq}: table t1 rebuilt to`));
    expect(heard).toEqual([]);
  };
  const MORE = text("more");
  const OWNER = text("owner", { required: true });

  it(
    "no deletion at all",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("said one", "2026-03-04", { amount: "a1" });
      await draft([budget([AMOUNT, text("owner"), MORE])]);
      await stops(await spoil());
    },
    T,
  );

  it.each(HOW)(
    "a deletion of what was written after the switch, %s",
    async (how) => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("said one", "2026-03-04", { amount: "a1" });
      await draft([budget([AMOUNT, FILLED])]);
      await say("said two", { valid_from: "2026-05-06", set: { amount: "a2" } });
      await end(how, (await drop("said two")).id);
      await stops(await spoil());
    },
    T,
  );

  it.each(HOW)(
    "a deletion pending at the switch, %s after it",
    async (how) => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("said one", "2026-03-04", { amount: "a1" });
      await say("said two", { valid_from: "2026-05-06", set: { owner: "o2" } });
      const { id } = await drop("said two");
      await draft([budget([AMOUNT, text("owner"), MORE])]);
      const at = await spoil();
      await end(how, id);
      await stops(at);
    },
    T,
  );

  it(
    "a deletion carried out before the switch",
    async () => {
      await draft([budget([AMOUNT, text("owner")])]);
      await start("said one", "2026-03-04", { amount: "a1" });
      await say("said two", { valid_from: "2026-05-06", set: { owner: "o2" } });
      await end("executed", (await drop("said two")).id);
      await draft([budget([AMOUNT, text("owner"), MORE])]);
      await stops(await spoil());
    },
    T,
  );

  it(
    "a deletion of what was written on another table before the switch",
    async () => {
      const other = { ...budget([AMOUNT]), name: "other" };
      await draft([budget([AMOUNT, OWNER]), other]);
      await start("said one", "2026-03-04", { amount: "a1", owner: "o1" });
      await w("said else", [
        { table: "other", intent: "insert", valid_from: "2026-03-04", set: { amount: "b1" } },
      ]);
      await draft([budget([AMOUNT, OWNER, MORE]), other]);
      const at = await spoil();
      await end("executed", (await drop("said else")).id);
      await stops(at);
    },
    T,
  );
});
