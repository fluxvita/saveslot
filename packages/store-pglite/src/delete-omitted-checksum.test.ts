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

describe("a table that does not agree for another reason stops the replay", () => {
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
    "a deletion on another table",
    async () => {
      const other = { ...budget([AMOUNT]), name: "other" };
      await draft([budget([AMOUNT, OWNER]), other]);
      await start("said one", "2026-03-04", { amount: "a1", owner: "o1" });
      await draft([budget([AMOUNT, OWNER, MORE]), other]);
      const at = await spoil();
      await w("said else", [
        { table: "other", intent: "insert", valid_from: "2026-03-04", set: { amount: "b1" } },
      ]);
      await end("executed", (await drop("said else")).id);
      await stops(at);
    },
    T,
  );
});
