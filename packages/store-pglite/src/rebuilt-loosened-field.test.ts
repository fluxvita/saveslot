// One of several required fields made optional, and the table rebuilt after (09-event-format §5.4;
// 07-schema-evolution): where an undone write says that the entity has no value, it says so on the
// required fields. The cell of the field made optional goes at the rebuild, and those of the others
// stay. That is the change of definition's doing, in the store and in a replay in which a write over
// it is cleared already. Fictional data.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  appendImportEvent,
  history,
  importIntoStaging,
  pending,
  query,
  resolve,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  type Any,
  budget,
  clockFrom,
  ctx,
  draft,
  drop,
  end,
  entity,
  HOW,
  now,
  type Op,
  rows,
  s,
  same,
  say,
  T,
  TENANT,
  text,
  USER,
  useFilledConstants,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const FILE = new URL("../../test-backend/fixtures/rebuilt-loosened/", import.meta.url);
/** Names the directory to write what this version exports to: run on one without the correction. */
const OUT = process.env["SAVESLOT_REBUILT_LOOSENED_OUT"];

const load = (unit: string) => ({
  name: "load",
  type: "quantity",
  scale: 2,
  unit,
  description: "a load",
});
const required = (name: string) => text(name, { required: true });
const OVER = { valid_from: "2026-05-03", valid_to: "2026-08-11" };
const table = (loose: boolean, unit: string, ...more: Op[]) =>
  draft([
    budget([
      loose ? text("amount") : required("amount"),
      text("note"),
      required("rate"),
      load(unit),
      ...more,
    ]),
  ]);
const version = async () => Number((await rows("SELECT current_sv FROM slots"))[0].current_sv);
/** The table rebuilt with another unit; fails where the version did not change. */
const rebuilt = async (loose: boolean) => {
  const was = await version();
  await table(loose, "g");
  expect(await version()).toBe(was + 1);
};
const undone = async (words: string) => {
  const [x] = await rows(
    "SELECT e.op FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE c.path = 'text' AND c.body LIKE $1",
    [`%${words}%`],
  );
  await say("undone", { intent: undefined, ver: undefined, revert: { undo: Number(x.op) } });
  const [open] = await rows("SELECT id FROM pending_items WHERE state = 'open'");
  const item: Any = await pending(s.store, ctx(), { id: open.id } as never);
  await resolve(s.store, ctx(), {
    id: open.id,
    item_ver: item.item_ver,
    decision: "confirm",
  } as never);
};
/** A stretch with values, and one both required fields were undone on. */
const made = async (over: boolean) => {
  await table(false, "kg");
  await say("said one", {
    intent: "insert",
    valid_from: "2026-03-25",
    valid_to: "2026-04-25",
    set: { amount: "a1", note: "n1", rate: "r1", load: { value: "1.5", unit: "kg" } },
  });
  await say("said two", { ...OVER, set: { amount: "a2", rate: "r2" } });
  await undone("said two");
  if (!over) return;
  const seen: Any = await query(s.store, ctx(), {
    table: "budget",
    entity,
    valid_at: "2026-04-01",
  } as never);
  await say("said three", { ...OVER, set: { amount: "a3", rate: "r3" } }, seen.rows[0].ver);
};
/** The stretches as history gives them. */
const stretches = async (of = entity) => {
  const r: Any = await history(s.store, ctx(), {
    table: "budget",
    entity: of,
    mode: "as_of",
    as_of: Number((await rows("SELECT max(seq) AS seq FROM log_events"))[0].seq),
  } as never);
  return r.rows.map((x: Any) => [x.valid_from, x.valid_to, x.values]);
};

describe("one of two required fields made optional", () => {
  it.each([
    ["in a switch of its own", false],
    ["in the switch that rebuilds the table", true],
  ])(
    "%s: the table is rebuilt over an undone write",
    async (_, once) => {
      await made(false);
      if (!once) await table(true, "kg");
      await rebuilt(true);
      const [one, ...more] = await stretches();
      expect(one.slice(0, 2)).toEqual(["2026-03-25", "2026-04-25"]);
      expect(more).toEqual([]);
      await same();
      await say("said four", { ...OVER, set: { rate: "r4" } }, await latest());
      expect(await stretches()).toHaveLength(2);
      await same();
    },
    T,
  );

  it.each([
    ["in two switches", false],
    ["in one", true],
  ])(
    "made optional and a field added, %s, over an undone write before the only values",
    async (_, once) => {
      const add = text("more");
      await table(false, "kg");
      await say("said later", {
        intent: "insert",
        valid_from: "2027-02-02",
        set: { amount: "a1", rate: "r1" },
      });
      await say("said earlier", {
        valid_from: "2026-03-25",
        valid_to: "2026-08-11",
        set: { amount: "a2", rate: "r2" },
      });
      await undone("said earlier");
      const before = await stretches();
      const was = await version();
      if (!once) await table(true, "kg");
      await table(true, "kg", add);
      expect(await version()).toBe(was + (once ? 1 : 2));
      expect(
        await rows("SELECT seq FROM log_events WHERE type = 'schema.migration_failed'"),
      ).toEqual([]);
      expect((await stretches()).map((x: Any) => x.slice(0, 2))).toEqual(
        before.map((x: Any) => x.slice(0, 2)),
      );
      await same();
    },
    T,
  );

  it.each([false, true].flatMap((once) => HOW.map((how) => [once, how] as const)))(
    "a write over the undone one deleted after the rebuild (one switch for both: %s), then %s",
    async (once, how) => {
      await made(true);
      if (!once) await table(true, "kg");
      await rebuilt(true);
      const before = await stretches();
      const { id } = await drop("said three");
      if (OUT === undefined) await same();
      await end(how, id);
      if (OUT !== undefined && !once) await save(how);
      await same();
      expect(await stretches()).toEqual(how === "cancelled" ? before : before.slice(0, 1));
    },
    T,
  );

  it(
    "a cell without a value where neither definition gives one stops the rebuild",
    async () => {
      await made(false);
      await table(true, "kg");
      const moved = await s.store.write((tx) =>
        tx.query(
          `UPDATE t_t1_v1__ver SET valid_from = '2026-09-01', valid_to = '2026-10-01'
           WHERE field_id = 'f1' AND no_value AND rec_to IS NULL RETURNING field_id`,
        ),
      );
      expect(moved.rows).toHaveLength(1);
      const was = await version();
      await table(true, "g").catch(() => {});
      expect(await version()).toBe(was);
    },
    T,
  );

  it.each(HOW)(
    "exported by a version that could not import it, the write %s: imports, and reads the same",
    async (how) => {
      const x = JSON.parse(
        gunzipSync(readFileSync(new URL(`${how}.json.gz`, FILE))).toString("utf8"),
      ) as { log: string[]; now: string; entity: string; stretches: unknown };
      await s.reset();
      clockFrom(x.now);
      const st = await importIntoStaging({ staging: s.store, body: bodyOf(x.log) });
      await appendImportEvent(s.store, {
        user: USER,
        tenant: TENANT,
        manifest: st.manifest,
        placeholders: st.placeholders,
        now: now(),
      } as never);
      expect(await stretches(x.entity)).toEqual(x.stretches);
      await same();
    },
    T,
  );
});

/** The version of the entity as last written, for a write where it has no value now. */
const latest = async () =>
  (
    (await query(s.store, ctx(), {
      table: "budget",
      entity,
      valid_at: "2026-04-01",
    } as never)) as Any
  ).rows[0].ver;

async function save(name: string) {
  const log: string[] = [];
  await s.store.read((tx) =>
    writeExport(tx, { exportedAt: now() as never } as never, async (l) => {
      log.push(l.replace(/\n$/, ""));
    }),
  );
  mkdirSync(OUT as string, { recursive: true });
  writeFileSync(
    `${OUT}/${name}.json.gz`,
    gzipSync(JSON.stringify({ log, now: now(), entity, stretches: await stretches() })),
  );
}
