// A migration started in the restored log, in a slot whose whole-slot confirmation the restore makes
// up (03-deletion «An entry for a whole-slot deletion»; 08-schema-migration «Failure and crash»): it
// ends as failed before the confirmation, so that a frozen slot never has a migration in progress,
// and the opening builds nothing past the confirmation's `upto`, which no tombstone would clear.
// The backup is one taken after the change was confirmed and before it was built. The change fills
// a derived table at the switch, whose `write.derived` holds values. Fictional names.

import {
  catalog,
  loadRsql,
  migrationStep,
  pending,
  query,
  resolve,
  resumeMigrations,
  schemaDraft,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AFTER_DUE,
  type Any,
  type Backup,
  DeletionHistory,
} from "./testing/deletion-history.fixture.ts";

const T = 180_000;
const h = new DeletionHistory();
beforeAll(async () => {
  await loadRsql();
  await h.open();
}, T);
afterAll(() => h.close(), T);
beforeEach(() => h.begin(), T);
afterEach(() => h.end());

const WORD = "marmalade";
const MIGRATION = `m_${"1".repeat(16)}`;
const OPENED = "2026-12-01T20:01:00.000Z";

/**
 * The change: a required field with a constant, which has the table rebuilt, and a derived table
 * grouped by the notes' text, so that its rows hold what was written.
 */
const draft = async (key?: string, slot = "diary"): Promise<Any> => {
  const { document } = (await catalog(h.store, h.ctx(), {
    level: "schema",
    slot,
  } as never)) as Any;
  return schemaDraft(h.store, h.ctx(), {
    ...(key !== undefined ? { idempotency_key: key } : {}),
    document: {
      slot,
      base_version: document.base_version,
      timezone: "UTC",
      tables: [
        ...document.tables.map((t: Any) => ({
          ...t,
          fields: [
            ...t.fields,
            {
              name: "mood",
              type: "text",
              required: true,
              description: "how it felt",
              backfill: { const: "calm" },
            },
          ],
        })),
        {
          name: "counts",
          kind: "derived",
          description: "notes by what they say",
          rule: {
            sql: `SELECT what, count(*) AS n FROM ${document.tables[0].name} GROUP BY what`,
            time_dependency: "none",
          },
          fields: [
            { name: "what", description: "what it was" },
            { name: "n", description: "how many" },
          ],
        },
      ],
    },
  } as never);
};
const versions = () =>
  h.rows(
    "SELECT v.sv, v.state FROM schema_versions v JOIN slots s ON s.id = v.slot_id WHERE s.name = 'diary' ORDER BY v.sv",
  );
const migrations = async () =>
  (await h.rows<{ state: string }>("SELECT state FROM migrations")).map((x) => x.state);
/** The opening's step for migrations. */
const opened = () => resumeMigrations(h.store, { now: OPENED });

/** The change submitted in `name` and confirmed, its migration `id` started and not built: the slot. */
async function started(name: string, id: string): Promise<string> {
  expect((await draft(undefined, name)).outcome).toBe("pending");
  const slot = await h.slotId(name);
  await h.store.write((tx) =>
    startMigrationForTests(tx, {
      slot,
      from: 1,
      to: 2,
      id,
      actor: `u_${"2".repeat(26)}`,
      now: h.now(),
    }),
  );
  return slot;
}
/** Whether a block of a `write.derived` event holds `word`. */
const derivedHolds = async (word: string) =>
  (
    await h.rows(
      `SELECT 1 FROM log_content c JOIN log_events e ON e.seq = c.seq
       WHERE e.type = 'write.derived' AND c.body LIKE $1 LIMIT 1`,
      [`%${word}%`],
    )
  ).length > 0;
/** The seq of the only confirmation after `from`, and the one deletion `id`'s entry has. */
const confirmedAt = async (id: string, from: number) => ({
  log: (
    await h.rows<{ seq: unknown }>(
      "SELECT seq FROM log_events WHERE type = 'deletion.confirmed' AND seq > $1",
      [from],
    )
  ).map((x) => Number(x.seq)),
  entry: (await h.register())[id]?.confirmedSeq as number,
});
/** The change confirmed and not built, a backup, then built live: the backup and the slot. */
async function history(): Promise<{ b: Backup; slot: string }> {
  await h.note("diary.notes", WORD, `${WORD} on toast`);
  const slot = await started("diary", MIGRATION);
  const b = await h.backup();
  expect(new Set((await opened()).map((x) => x.outcome))).toEqual(new Set(["switched"]));
  // What the switch wrote holds the user's words: the derived table's rows.
  expect(await derivedHolds(WORD)).toBe(true);
  return { b, slot };
}
/** The slot's events after `from`, by type. */
const after = async (slot: string, from: number) =>
  (
    await h.rows<{ type: string }>(
      "SELECT type FROM log_events WHERE slot = $1 AND seq > $2 ORDER BY seq",
      [slot, from],
    )
  ).map((x) => x.type);
/** The database's tables with a row that holds `word` anywhere. */
async function heldIn(word: string): Promise<string[]> {
  const tables = await h.rows<{ t: string }>(
    "SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
  );
  const held: string[] = [];
  for (const { t } of tables) {
    const r = await h.rows(`SELECT 1 FROM "${t}" x WHERE x::text LIKE $1 LIMIT 1`, [`%${word}%`]);
    if (r.length > 0) held.push(t);
  }
  return held;
}

describe("a migration started in the restored log, its slot's whole deletion made up", () => {
  it(
    "pending: failed before the confirmation; the opening writes nothing; once carried out nothing of the slot is left",
    async () => {
      const { b, slot } = await history();
      const w = (await h.whole("diary")).id;
      expect(await heldIn(WORD)).not.toEqual([]);
      await h.restore(b);
      expect(await after(slot, b.upto)).toEqual(["schema.migration_failed", "deletion.confirmed"]);
      // The entry's seq is worked out after the failure is in the log.
      const at = await confirmedAt(w, b.upto);
      expect(at.log).toEqual([at.entry]);
      expect(await migrations()).toEqual(["failed"]);
      expect(await versions()).toEqual([
        { sv: 1, state: "current" },
        { sv: 2, state: "failed" },
      ]);
      expect(await opened()).toEqual([]);
      await h.consistent();
      const r = await h.due(AFTER_DUE);
      expect(r.failed).toEqual([]);
      expect(r.executed.map((x) => x.id)).toEqual([w]);
      expect(await after(slot, b.upto)).toEqual([
        "schema.migration_failed",
        "deletion.confirmed",
        "deletion.executed",
      ]);
      expect(await heldIn(WORD)).toEqual([]);
      await h.consistent();
    },
    T,
  );

  it(
    "carried out before the restore: failed before the confirmation and the tombstone made up together",
    async () => {
      const { b, slot } = await history();
      const w = (await h.whole("diary", { immediate: true })).id;
      await h.restore(b);
      expect(await after(slot, b.upto)).toEqual([
        "schema.migration_failed",
        "deletion.confirmed",
        "deletion.executed",
      ]);
      const at = await confirmedAt(w, b.upto);
      expect(at.log).toEqual([at.entry]);
      expect(await h.logged()).toEqual({ [w]: "executed" });
      expect(await opened()).toEqual([]);
      expect(await heldIn(WORD)).toEqual([]);
      await h.consistent();
    },
    T,
  );

  it(
    "withdrawn after the restore: the earlier version serves, and the same change can be submitted and confirmed again",
    async () => {
      const { b } = await history();
      const w = (await h.whole("diary")).id;
      await h.restore(b);
      await h.withdrawWhole(w);
      expect(await opened()).toEqual([]);
      const read = (table: string) =>
        query(h.store, h.ctx(), { table } as never).then((r: Any) =>
          r.rows.map((x: Any) => x.values.what).sort(),
        );
      expect(await read("diary.notes")).toEqual([WORD, "tea"]);
      // A key of its own: sent again as it was, it would get the first submission's receipt.
      const d = await draft("once more");
      expect(d.outcome).toBe("pending");
      const item = (await pending(h.store, h.ctx(), { id: d.item.id } as never)) as Any;
      const done = (await resolve(h.store, h.ctx(), {
        id: d.item.id,
        decision: "confirm",
        item_ver: item.item_ver ?? d.item.item_ver,
      } as never)) as Any;
      expect(done.schema).toMatchObject({ switched: true });
      expect(await read("diary.counts")).toEqual([WORD, "tea"]);
      await h.consistent();
    },
    T,
  );

  it(
    "another slot's migration is left started, and the opening builds it",
    async () => {
      const other = `m_${"3".repeat(16)}`;
      await started("home", other);
      const { b } = await history();
      await h.whole("diary");
      await h.restore(b);
      expect(await h.rows("SELECT id, state FROM migrations ORDER BY id")).toEqual([
        { id: MIGRATION, state: "failed" },
        { id: other, state: "started" },
      ]);
      expect((await opened()).map((x) => [x.migration, x.outcome])).toEqual([[other, "switched"]]);
      await h.consistent();
    },
    T,
  );

  it(
    "no whole-slot deletion to make up: the migration is left started, and the opening builds it",
    async () => {
      const { b } = await history();
      await h.restore(b);
      expect(await migrations()).toEqual(["started"]);
      expect((await opened()).map((x) => x.outcome)).toEqual(["switched"]);
      await h.consistent();
    },
    T,
  );
});

describe("a migration started in a frozen slot, which no path leaves", () => {
  it.each([0, 3])(
    "the opening writes nothing, its builds counted so far %d",
    async (count) => {
      const { b, slot } = await history();
      await h.restore(b);
      await h.store.write(async (tx) => {
        await tx.query("UPDATE slots SET frozen_by = $2 WHERE id = $1", [
          slot,
          `pi_${"F".repeat(16)}`,
        ]);
        if (count > 0)
          await tx.query("INSERT INTO task_cursors (task, cursor) VALUES ($1, $2)", [
            `migration_retry:${MIGRATION}`,
            String(count),
          ]);
      });
      const end = (await h.backup()).upto;
      expect(await opened()).toEqual([]);
      expect((await h.backup()).upto).toBe(end);
      expect(await migrations()).toEqual(["started"]);
    },
    T,
  );

  /** The store, slot `slot` frozen right after its `n`th write transaction, committed or not. */
  const frozenAfter = (slot: string, n: number): TenantStore => {
    let k = 0;
    const freeze = () =>
      h.store.write((tx) =>
        tx.query("UPDATE slots SET frozen_by = $2 WHERE id = $1", [slot, `pi_${"F".repeat(16)}`]),
      );
    return new Proxy(h.store, {
      get(t, key) {
        if (key === "write")
          return async (f: Any) => {
            try {
              return await t.write(f);
            } finally {
              if (++k === n) await freeze();
            }
          };
        const v = Reflect.get(t, key) as Any;
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
  };

  it.each([
    ["counted, before it is built", 1, undefined],
    ["the build failed, before the failure is recorded", 2, "SELECT 1/0"],
  ] as const)(
    "frozen once %s: nothing is written",
    async (_, n, sql) => {
      const slot = await started("diary", MIGRATION);
      const end = (await h.backup()).upto;
      const r = await migrationStep(frozenAfter(slot, n), {
        id: MIGRATION,
        now: OPENED,
        testing: { at: (p: string) => (p === "switch" ? sql : undefined) },
      } as never);
      expect(r.outcome).toBe("none");
      expect((await h.backup()).upto).toBe(end);
      expect(await migrations()).toEqual(["started"]);
    },
    T,
  );
});
