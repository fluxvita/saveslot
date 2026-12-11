// Test fixture run as a separate process, so that it starts with the restricted SQL parser not
// loaded: reports the outcome as one JSON line on stdout.
//   node --conditions=source restore-derived.fixture.ts <root> setup
//     At <root>/live, a tenant with a base table `meals` that a derived table `daily` reads, and
//     two meals, each with its own words. A backup is taken (the log as it is, put back at
//     <root>/put). Then the first meal's words are deleted, and the deletion carried out; the
//     anchor (<root>/anchor.json) has the live log's end as its high water mark. Loads the parser
//     itself, explicitly: compiling the rule needs it.
//   node --conditions=source restore-derived.fixture.ts <root> restore
//     Restores the tenant at <root>/put as a host's restore does (the kernel's `restoreTenant`),
//     nothing else loading the parser first: the deletion is carried out again, and the derived
//     table refreshed. Reports whether the parser was loaded before, the outcome, the deletions
//     carried out again and the meals and daily totals left.

import { join } from "node:path";
import {
  applyEvents,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  isRsqlLoaded,
  loadRsql,
  previewDeletion,
  query,
  readEvents,
  readTail,
  restoreTenant,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { insertRows } from "./copy-log.fixture.ts";
import { testBackend } from "./test-backend.fixture.ts";

const [root = "", mode] = process.argv.slice(2);
if (root === "" || (mode !== "setup" && mode !== "restore")) {
  throw new Error("usage: restore-derived.fixture.ts <root> setup | <root> restore");
}

const TENANT = `tn_${"5".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const NOW = "2026-11-10T08:00:00.000Z";
const LATER = "2026-11-12T08:00:00.000Z";
const ctx = (now = NOW) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now,
    confirmation: null,
  });

const MEALS = {
  name: "meals",
  kind: "base",
  description: "one row per meal",
  time: { type: "event", field: "date" },
  fields: [
    { name: "date", type: "date", required: true, description: "the day" },
    { name: "kcal", type: "integer", required: true, description: "energy" },
  ],
};
const DAILY = {
  name: "daily",
  kind: "derived",
  description: "energy per day",
  rule: {
    sql: "SELECT date, sum(kcal) AS total FROM meals GROUP BY date",
    time_dependency: "bucketed",
  },
  fields: [
    { name: "date", description: "the day" },
    { name: "total", description: "energy that day" },
  ],
};

const anchorFile = join(root, "anchor.json");

async function setup(): Promise<unknown> {
  await loadRsql();
  const backend = testBackend();
  const live = await backend.open({ kind: "pglite", dir: join(root, "live") }, { create: true });
  const put = await backend.open({ kind: "pglite", dir: join(root, "put") }, { create: true });
  const anchor = openFileAnchorStore(anchorFile);
  try {
    await createTenant(live, ctx());
    await schemaDraft(live, ctx(), {
      document: { slot: "home", base_version: null, timezone: "UTC", tables: [MEALS, DAILY] },
    });
    for (const [words, kcal] of [
      ["breakfast was 300", 300],
      ["lunch was 500", 500],
    ] as const) {
      await write(live, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: words }],
        ops: [{ table: "meals", intent: "insert", set: { date: "2026-11-09", kcal } }],
      });
    }
    // The backup: the log as it is now, put back.
    const upto = (await live.read((tx) => readTail(tx)))?.seq ?? 0;
    const taken = await live.read(async (tx) => ({
      events: (await tx.query("SELECT * FROM log_events ORDER BY seq")).rows,
      content: (await tx.query("SELECT * FROM log_content ORDER BY seq, path")).rows,
    }));
    await put.write(async (tx) => {
      await insertRows(tx, "log_events", taken.events);
      await insertRows(tx, "log_content", taken.content);
      await applyEvents(tx, await readEvents(tx, 1, upto));
    });
    // The breakfast's words deleted and the deletion carried out, after the backup.
    const source = await live.read(
      async (tx) =>
        (
          await tx.query<{ source_id: string }>(
            `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE '%breakfast%'`,
          )
        ).rows[0]?.source_id as string,
    );
    const { binding } = await previewDeletion(live, { sources: [source] });
    const d = await confirmDeletion(live, anchor, ctx(), { binding, handle: "dc_breakfast" });
    await executeDeletion(live, anchor, { tenant: TENANT as never, id: d.deletion.id, now: LATER });
    await anchor.advanceHighWater(
      TENANT as never,
      ((await live.read((tx) => readTail(tx)))?.seq ?? 0) as never,
    );
    return { setup: "ok", deletion: d.deletion.id };
  } finally {
    await live.close();
    await put.close();
  }
}

async function restore(): Promise<unknown> {
  const before = isRsqlLoaded();
  const store = await testBackend().open({ kind: "pglite", dir: join(root, "put") }, {});
  try {
    let outcome: unknown;
    let executed: unknown;
    try {
      const r = await restoreTenant({
        store,
        anchor: openFileAnchorStore(anchorFile),
        tenant: TENANT as never,
        now: LATER as never,
      });
      outcome = "ok";
      executed = r.deletions.executed;
    } catch (e) {
      outcome = String((e as Error).message ?? e);
    }
    const rows = async (table: string, f: (r: Record<string, unknown>) => unknown) =>
      (await query(store, ctx(LATER), { table })).rows.map((r) =>
        f(r as unknown as Record<string, unknown>),
      );
    return {
      before,
      outcome,
      executed,
      meals:
        outcome === "ok"
          ? await rows("meals", (r) => (r["values"] as Record<string, unknown>)["kcal"])
          : null,
      daily:
        outcome === "ok"
          ? await rows("daily", (r) => (r["values"] as Record<string, unknown>)["total"])
          : null,
    };
  } finally {
    await store.close();
  }
}

process.stdout.write(`${JSON.stringify(await (mode === "setup" ? setup() : restore()))}\n`);
