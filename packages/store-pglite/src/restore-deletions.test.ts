// The restore flow's step 4 on a real store and a file anchor (03-deletion «In the restore procedure the register is authoritative and fills in the log»,
// «Absent at restore»; 02-architecture §8): the registry kept by the live tenant, and the tenant's
// database put back from a backup, made here by copying the live log up to the backup's end into
// a second store and applying it. Each row of the restore table this version does, re-entry, and
// a second restore. Fictional names.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  applyEvents,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  type DeletionEntry,
  executeDeletion,
  issueConnection,
  pending,
  previewDeletion,
  query,
  RestoreError,
  readEvents,
  readTail,
  reconcileDeletionRegistry,
  reconcileLog,
  resolve,
  restoreRowsOf,
  restoreTenant,
  revokeConnection,
  runDueDeletions,
  schemaDraft,
  type TenantStore,
  type Tx,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { queryInTx } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sourceIdsOf } from "../../kernel/src/ops/deleted-sources.ts";
import { placesWith } from "../../kernel/src/ops/listed-events.ts";
import { clearingsAmong } from "../../kernel/src/ops/restore-deletions.ts";
import { STORAGE_FORMAT_VERSION } from "../../kernel/src/store/format-v1.ts";
import { rowVer, versionOps } from "../../kernel/src/store/version-ops.ts";
import { TEST_BACKEND } from "../../test-backend/src/index.fixture.ts";
import {
  secondConnection,
  WRITE_LOCK_SQL,
} from "../../test-backend/src/second-connection.fixture.ts";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

/** The moments a restore took its rows as of, in the order it did. */
const judged = vi.hoisted(() => [] as string[]);
vi.mock("../../kernel/src/ops/restore-deletions.ts", async (original) => {
  const real = await original<typeof import("../../kernel/src/ops/restore-deletions.ts")>();
  type Step = "restoreRowsOf" | "heldBeforehand" | "trialDeletions" | "reapplyDeletions";
  const noted = <K extends Step>(k: K, asOf: (a: Parameters<(typeof real)[K]>) => string) => ({
    [k]: (...a: Parameters<(typeof real)[K]>) => {
      judged.push(asOf(a));
      return (real[k] as (...x: unknown[]) => unknown)(...a);
    },
  });
  return {
    ...real,
    ...noted("restoreRowsOf", (a) => a[3]),
    ...noted("heldBeforehand", (a) => a[0].asOf),
    ...noted("trialDeletions", (a) => a[0].asOf),
    ...noted("reapplyDeletions", (a) => a[0].asOf),
  };
});

const T = 60_000;
const TENANT = `tn_${"5".repeat(26)}` as never;
const USER = `u_${"6".repeat(26)}`;
const NOW = "2026-11-10T08:00:00.000Z";
/** When the restore runs: two days after the confirmations, past their due time. */
const LATER = "2026-11-12T09:00:00.000Z" as never;

let live: ReusableStore;
let put: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
const ctx = (now: string = NOW) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now,
    confirmation: null,
  });

beforeAll(async () => {
  live = await openReusable("saveslot-restore-deletions-live-");
  put = await openReusable("saveslot-restore-deletions-put-");
  scratch = await openReusable("saveslot-restore-deletions-scratch-");
}, T);
afterAll(async () => {
  await live?.close();
  await put?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await live.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-restore-deletions-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(live.store, ctx());
  await schemaDraft(live.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "lunches",
          kind: "base",
          description: "one row per lunch",
          time: { type: "none" },
          fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
        },
        {
          name: "people",
          kind: "base",
          description: "one row per person met",
          time: { type: "none" },
          duplicate_keys: [["name"]],
          fields: [{ name: "name", type: "text", required: true, description: "who" }],
        },
        {
          name: "visits",
          kind: "base",
          description: "who stays, and from when",
          time: { type: "state", granularity: "date" },
          fields: [{ name: "name", type: "text", required: true, description: "who" }],
        },
      ],
    },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A lunch written; its source's ID. */
async function said(text: string): Promise<string> {
  await write(live.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text }],
    ops: [{ table: "lunches", intent: "insert", set: { amount: text } }],
  });
  return live.store.read(
    async (tx) =>
      (
        await tx.query<{ source_id: string }>(
          `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${text}%`],
        )
      ).rows[0]?.source_id as string,
  );
}

/** A deletion of `sources` confirmed on the live tenant (or `on`): its registry entry (pending). */
async function confirmed(
  sources: readonly string[],
  on: TenantStore = live.store,
  now = NOW,
): Promise<DeletionEntry> {
  const { binding } = await previewDeletion(on, { sources: [...sources] });
  const r = await confirmDeletion(on, anchor, ctx(now), {
    binding,
    handle: `dc_${sources.join("_")}`,
  });
  const entry = (await anchor.read(TENANT)).deletions.find((e) => e.deletion === r.deletion.id);
  if (entry === undefined) throw new Error("the confirmation registered nothing");
  return entry;
}

async function withdrawn(
  entry: DeletionEntry,
  on: TenantStore = live.store,
): Promise<DeletionEntry> {
  await cancelDeletion(on, anchor, ctx(), {
    id: entry.deletion,
    request: { content: `cancel ${entry.deletion}` },
  });
  return (await anchor.read(TENANT)).deletions.find(
    (e) => e.deletion === entry.deletion,
  ) as DeletionEntry;
}

/** Where the live log ends now. */
const liveEnd = async () => (await live.store.read((tx) => readTail(tx)))?.seq ?? 0;

/** The live log as backups took it, by where each ends: a deletion carried out later clears blocks. */
const backups = new Map<
  number,
  { events: readonly Record<string, unknown>[]; content: readonly Record<string, unknown>[] }
>();
beforeEach(() => backups.clear());

/** A backup taken now, of the live tenant or `on`: where it ends. */
async function backup(on: TenantStore = live.store): Promise<number> {
  const upto = (await on.read((tx) => readTail(tx)))?.seq ?? 0;
  backups.set(
    upto,
    await on.read(async (tx) => ({
      events: (await tx.query("SELECT * FROM log_events WHERE seq <= $1 ORDER BY seq", [upto]))
        .rows,
      content: (
        await tx.query("SELECT * FROM log_content WHERE seq <= $1 ORDER BY seq, path", [upto])
      ).rows,
    })),
  );
  return upto;
}

/**
 * The tenant's database put back from the backup that ended at `upto`: the log as that backup took
 * it, applied, in the second store. The live tenant had gone on: the high water mark is its end, or
 * not even at the backup's (`crashed`: it was not advanced since).
 */
async function putBack(upto: number, crashed = false): Promise<TenantStore> {
  await put.reset();
  const taken = backups.get(upto);
  if (taken === undefined) throw new Error(`no backup ends at ${upto}`);
  await put.store.write(async (tx) => {
    await insertRows(tx, "log_events", taken.events);
    await insertRows(tx, "log_content", taken.content);
    await applyEvents(tx, await readEvents(tx, 1, upto));
  });
  if (!crashed) await anchor.advanceHighWater(TENANT, await liveEnd());
  return put.store;
}

const restore = (store: TenantStore, over: AnchorStore = anchor, now = LATER) =>
  restoreTenant({ store, anchor: over, tenant: TENANT, now });

/** The deletion events after `from` in `store`'s log, with what the test looks at. */
async function deletionEvents(store: TenantStore, from: number) {
  const tail = (await store.read((tx) => readTail(tx)))?.seq ?? 0;
  const events = await store.read((tx) => readEvents(tx, from + 1, tail));
  return events
    .filter((e) => String(e.header["type"]).startsWith("deletion."))
    .map((e) => ({
      seq: e.seq,
      type: e.header["type"],
      actor: e.header["actor"],
      trigger: e.header["trigger"],
      target: (() => {
        const b = e.blocks.get("target");
        return b?.state === "present" ? (b.value as Record<string, unknown>) : undefined;
      })(),
    }));
}

/** The positions of a confirmation worked out again: the same blocks, its own `summary` at `seq`. */
const workedOut = (entry: DeletionEntry, seq: number | undefined) => [
  ...entry.positions.filter((p) => p.path !== "summary"),
  { seq, path: "summary" },
];

const sourceState = (store: TenantStore, id: string) =>
  store.read(
    async (tx) =>
      (
        await tx.query<{ deletion_state: string }>(
          "SELECT deletion_state FROM sources WHERE source_id = $1",
          [id],
        )
      ).rows[0]?.deletion_state,
  );

/** The lunches `store` reads now (`query`): what a person sees of the deleted value. */
const lunches = async (store: TenantStore) =>
  (
    (await query(store, ctx(), { table: "lunches" })) as unknown as {
      rows: { values: { amount: string } }[];
    }
  ).rows.map((r) => r.values.amount);

/** The restored log, made up, replayed from empty gives the same tables (K12). */
async function replaysTheSame(store: TenantStore) {
  await scratch.reset();
  expect((await reconcileLog({ live: store, scratch: scratch.store })).mismatches).toEqual([]);
  // The timeless tables' `last_ver`, by which `query` pages them in SQL, is each row's `ver` on
  // the restored tenant and on the log replayed; and every page of `query` pushed down is the
  // whole read's there.
  await lastVerAgrees(store);
  await lastVerAgrees(scratch.store);
  for (const table of ["lunches", "people"]) await pagesAgree(store, table);
}

/** `last_ver` against `rowVer` on every row of the business tables that have it. */
async function lastVerAgrees(store: TenantStore) {
  const tables = await store.read(async (tx) =>
    (
      await tx.query<{ t: string }>(
        `SELECT table_name AS t FROM information_schema.columns
           WHERE table_schema = 'public' AND column_name = 'last_ver' AND table_name LIKE 't\\_%'
           ORDER BY 1`,
      )
    ).rows.map((x) => x.t),
  );
  expect(tables.length).toBeGreaterThan(0);
  for (const t of tables) {
    const r = await store.read((tx) =>
      tx.query<{ row_id: string; last_ver: string | null; ver: string | null }>(
        `SELECT b.row_id, b.last_ver::text AS last_ver,
           (SELECT ${rowVer("v", t, "b.row_id")} FROM "${t}__ver" v
             WHERE v.row_id = b.row_id AND ${versionOps("v", t).where})::text AS ver
         FROM "${t}" b ORDER BY b.row_id`,
      ),
    );
    for (const x of r.rows)
      expect({ t, row: x.row_id, last_ver: x.last_ver }).toEqual({
        t,
        row: x.row_id,
        last_ver: x.ver,
      });
  }
}

/** Every page of `query` on `table`, pushed down and whole, the same, a row at a time. */
async function pagesAgree(store: TenantStore, table: string) {
  let position: string | undefined;
  for (let i = 0; i < 50; i++) {
    const input = (full: boolean) => ({
      actor: USER as never,
      task: null,
      now: LATER,
      visibility: { kind: "all" } as const,
      params: {
        table,
        include_revoked: true,
        limit: 1,
        ...(position !== undefined ? { position } : {}),
      },
      read: "rd_0000000000000000" as never,
      ...(full ? { full: true as const } : {}),
    });
    const pushed = await store.read((tx) => queryInTx(tx, input(false)));
    const full = await store.read((tx) => queryInTx(tx, input(true)));
    expect({ table, page: i, ...pushed }).toEqual({ table, page: i, ...full });
    position = pushed.result.next_position;
    if (position === undefined) break;
  }
}

/** The next opening of the restored tenant reconciles quietly: nothing corrected, no restore. */
async function quietOpen(store: TenantStore) {
  const before = await anchor.read(TENANT);
  expect(await reconcileDeletionRegistry({ store, anchor, tenant: TENANT })).toEqual({
    kind: "agrees",
    corrected: [],
    connections: [],
  });
  expect(await anchor.read(TENANT)).toEqual(before);
}

describe("a confirmation the backup lacks", () => {
  it(
    "pending in the registry: worked out again as system, keeping its due time",
    async () => {
      const lunch = await said("lunch was 45");
      const b = await backup();
      const entry = await confirmed([lunch]);
      const store = await putBack(b);
      expect(await sourceState(store, lunch)).toBe("present");
      expect(await lunches(store)).toEqual(["lunch was 45"]);

      const r = await restore(store);
      // Deleted again: the value is read no more, and the made-up log replays to the same tables.
      expect(await lunches(store)).toEqual([]);
      await replaysTheSame(store);
      expect(r.deletions).toEqual({
        confirmed: [entry.deletion],
        executed: [],
        cancelled: [],
        marked: [],
        corrected: [],
        slots: [],
      });
      const [event, ...more] = await deletionEvents(store, r.restoredSeq);
      expect(more).toEqual([]);
      expect(event).toMatchObject({
        type: "deletion.confirmed",
        actor: "system",
        trigger: "restore",
        target: { deletion: entry.deletion, due_at: entry.dueAt, origin: "restored_pending" },
      });
      expect(await sourceState(store, lunch)).toBe("pending_deletion");
      expect((await anchor.read(TENANT)).deletions).toEqual([
        { ...entry, confirmedSeq: event?.seq, positions: workedOut(entry, event?.seq) },
      ]);
      await quietOpen(store);
    },
    T,
  );

  it(
    "intent in the registry: a new grace period from the restore, then pending",
    async () => {
      const lunch = await said("lunch was 45");
      const b = await backup();
      const entry = await confirmed([lunch]);
      // The confirmation's transaction never told the registry it committed.
      await anchor.putDeletion(TENANT, { ...entry, state: "intent" });
      const store = await putBack(b);

      const r = await restore(store);
      expect(r.deletions.confirmed).toEqual([entry.deletion]);
      const due = new Date(Date.parse(LATER) + 24 * 3600_000).toISOString();
      const [event] = await deletionEvents(store, r.restoredSeq);
      expect(event?.target).toMatchObject({ due_at: due, origin: "restored_unconfirmed" });
      expect((await anchor.read(TENANT)).deletions).toEqual([
        {
          ...entry,
          state: "pending",
          dueAt: due,
          confirmedSeq: event?.seq,
          positions: workedOut(entry, event?.seq),
        },
      ]);
      await quietOpen(store);
    },
    T,
  );

  it(
    "some of its sources in the backup: worked out again over those, no mark",
    async () => {
      const early = await said("lunch was 45");
      const b = await backup();
      const late = await said("lunch was 50");
      const entry = await confirmed([early, late]);
      const store = await putBack(b);

      const r = await restore(store);
      expect(r.deletions).toMatchObject({ confirmed: [entry.deletion], marked: [] });
      const [event] = await deletionEvents(store, r.restoredSeq);
      const earlySeq = await store.read(async (tx) =>
        Number(
          (
            await tx.query<{ seq: unknown }>("SELECT seq FROM sources WHERE source_id = $1", [
              early,
            ])
          ).rows[0]?.seq,
        ),
      );
      expect(event?.target).toMatchObject({ sources: [earlySeq] });
      const now = (await anchor.read(TENANT)).deletions[0];
      // The registry keeps every source: a later restore of an older backup works them out again.
      expect(now?.sources).toEqual(entry.sources);
      expect(now?.absentAtRestore).toBeUndefined();
      await quietOpen(store);
    },
    T,
  );
});

describe("nothing of the deletion in the backup (03-deletion «Absent at restore»)", () => {
  it.each(["pending", "intent", "cancelled"] as const)(
    "registry %s: no event; the entry takes the mark of this restore, and the next opening is quiet",
    async (state) => {
      const b = await backup();
      const lunch = await said("lunch was 45");
      let entry = await confirmed([lunch]);
      if (state === "cancelled") entry = await withdrawn(entry);
      else await anchor.putDeletion(TENANT, { ...entry, state });
      const store = await putBack(b);

      const r = await restore(store);
      expect(r.deletions).toEqual({
        confirmed: [],
        executed: [],
        cancelled: [],
        marked: [entry.deletion],
        corrected: [],
        slots: [],
      });
      expect(r.logEnd).toBe(r.restoredSeq);
      expect((await anchor.read(TENANT)).deletions).toEqual([
        {
          ...entry,
          state: state === "cancelled" ? "cancelled" : "executed",
          absentAtRestore: r.restoreCount,
        },
      ]);
      await quietOpen(store);
    },
    T,
  );

  it(
    "cancelled in the registry, its source in the backup, confirmed and withdrawn after it: marked, no event, the value stays",
    async () => {
      const lunch = await said("lunch was 45");
      const b = await backup();
      const entry = await withdrawn(await confirmed([lunch]));
      const store = await putBack(b);

      const r = await restore(store);
      expect(r.deletions).toEqual({
        confirmed: [],
        executed: [],
        cancelled: [],
        marked: [entry.deletion],
        corrected: [],
        slots: [],
      });
      // A withdrawal is not undone: nothing appended, the source and its value as the person left them.
      expect(await deletionEvents(store, r.restoredSeq)).toEqual([]);
      expect(await sourceState(store, lunch)).toBe("present");
      expect(await lunches(store)).toEqual(["lunch was 45"]);
      expect((await anchor.read(TENANT)).deletions).toEqual([
        { ...entry, absentAtRestore: r.restoreCount },
      ]);
      await quietOpen(store);
    },
    T,
  );

  it(
    "a second restore, of a backup from before the first: the mark records the second",
    async () => {
      const b = await backup();
      const lunch = await said("lunch was 45");
      const entry = await confirmed([lunch]);
      const first = await restore(await putBack(b));
      expect((await anchor.read(TENANT)).deletions[0]?.absentAtRestore).toBe(first.restoreCount);
      // The same backup put back again: its log has not the first restore's event.
      const store = await putBack(b);
      const second = await restore(store);
      expect(second.restoreCount).toBe(first.restoreCount + 1);
      expect((await anchor.read(TENANT)).deletions).toEqual([
        { ...entry, state: "executed", absentAtRestore: second.restoreCount },
      ]);
      await quietOpen(store);
    },
    T,
  );
});

describe("a confirmation this version refuses on the restored log", () => {
  it(
    "refuses the restore as a whole before anything is written: a flagged item kept after the backup",
    async () => {
      const met = (text: string) =>
        write(live.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text }],
          ops: [{ table: "people", intent: "insert", set: { name: "Ana" } }],
        }) as unknown as Promise<{ pending?: { id: string; type: string }[] }>;
      await met("met Ana at the gym");
      const second = await met("met Ana again at work");
      const item = second.pending?.[0];
      expect(item?.type).toBe("flagged");
      const b = await backup();
      // After the backup: the flagged row kept, then the second sentence deleted (the live tenant
      // takes it: the item is closed).
      const detail = (await pending(live.store, ctx(), { id: item?.id as string })) as {
        item_ver: string;
      };
      await resolve(live.store, ctx(), {
        id: item?.id as string,
        decision: "keep",
        item_ver: detail.item_ver,
      } as never);
      const source = await live.store.read(
        async (tx) =>
          (
            await tx.query<{ source_id: string }>(
              `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
               WHERE c.path = 'text' AND c.body LIKE '%again at work%'`,
            )
          ).rows[0]?.source_id as string,
      );
      const entry = await confirmed([source]);
      const store = await putBack(b);
      const end = (await store.read((tx) => readTail(tx)))?.seq;
      const before = await anchor.read(TENANT);

      // In the restored log the item is still open: confirming the deletion again would touch it,
      // a shape this version refuses. Found before the restore writes anything.
      const e = await restore(store).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(RestoreError);
      expect(e).toMatchObject({
        code: "deletion_again_not_implemented",
        deletions: [entry.deletion],
        kind: "pending_items_touched",
      });
      expect((await store.read((tx) => readTail(tx)))?.seq).toBe(end);
      // No marker set, no restore counted, the registry as it was: the tenant is as it was put back.
      expect(await anchor.read(TENANT)).toEqual(before);
      // Again: the same answer, still nothing written.
      await expect(restore(store)).rejects.toMatchObject({
        code: "deletion_again_not_implemented",
      });
      expect((await store.read((tx) => readTail(tx)))?.seq).toBe(end);
    },
    T,
  );
});

/** The tables of `store`, the log's among them, a row of which holds `text` in any column. */
const holding = (store: TenantStore, text: string) =>
  store.read(async (tx) => {
    const tables = await tx.query<{ t: string }>(
      "SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1",
    );
    const found: string[] = [];
    for (const { t } of tables.rows) {
      const r = await tx.query(`SELECT 1 FROM "${t}" x WHERE strpos(x::text, $1) > 0 LIMIT 1`, [
        text,
      ]);
      if (r.rows.length > 0) found.push(t);
    }
    return found;
  });

describe("a confirmation made again that meets a premise", () => {
  it(
    "a premise's day by the source, in a write of another timeline: the deletion is confirmed again, lists that day, and carried out leaves it nowhere",
    async () => {
      const source = await said("lunch at noon");
      const seen = (await write(live.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "another lunch" }],
        ops: [{ table: "lunches", intent: "insert", set: { amount: "12" } }],
      })) as unknown as { ops: { target: { row: string }; ver: string }[] };
      const at = { row: seen.ops[0]?.target.row, ver: seen.ops[0]?.ver };
      const visit = (await write(live.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "Ana came" }],
        ops: [
          { table: "visits", intent: "insert", valid_from: "2026-01-01", set: { name: "Ana" } },
        ],
      })) as unknown as { ops: { target: { entity: string }; ver: string }[] };
      const person = { entity: visit.ops[0]?.target.entity, ver: visit.ops[0]?.ver };
      const early = await backup();
      // Nothing changed, but a premise with a day: the older source is all this write rests on.
      await write(live.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "source_ref", id: source }],
        ops: [
          {
            table: "lunches",
            intent: "update",
            ...at,
            set: { amount: "12" },
            premises: [{ table: "visits", ...person, valid_at: "2026-07-17" }],
          },
        ],
      } as never);
      const late = await backup();
      // The tenant goes on from the earlier backup, which lacks that write: the source is deleted.
      const other = await putBack(early);
      await restore(other);
      const entry = await confirmed([source], other, "2026-11-12T10:00:00.000Z");

      const store = await putBack(late);
      const done = await restore(store, anchor, "2026-11-12T11:00:00.000Z" as never);
      expect(done.deletions.confirmed).toEqual([entry.deletion]);
      const day = await store.read(
        async (tx) =>
          (
            await tx.query<{ pending: boolean }>(
              `SELECT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path)
                 AS pending
               FROM log_content c WHERE c.path = 'ops/0/premise_valid/0' AND c.body IS NOT NULL`,
            )
          ).rows,
      );
      expect(day).toEqual([{ pending: true }]);
      // In the log and in the declaration's copy: the scan sees it, where it is still held.
      expect(await holding(store, "2026-07-17")).toEqual(["log_content", "premise_decls"]);
      expect(await holding(store, "lunch at noon")).toContain("log_content");
      await replaysTheSame(store);

      await executeDeletion(store, anchor, {
        tenant: TENANT,
        id: entry.deletion,
        now: "2026-11-14T09:00:00.000Z" as never,
      });
      for (const text of ["2026-07-17", "lunch at noon"])
        expect(await holding(store, text), text).toEqual([]);
      await replaysTheSame(store);
      for (const text of ["2026-07-17", "lunch at noon"])
        expect(await holding(scratch.store, text), text).toEqual([]);
    },
    T,
  );
});

describe("the trial appends what it works out (02-architecture §8)", () => {
  it(
    "each confirmation to make again is appended in the trial, on the ones before it, and all of it rolled back",
    async () => {
      // Two deletions after the backup: their confirmations are made again, in the registry's
      // order. The trial must append each one, so that the next is worked out on the log the
      // earlier leaves, as the run will: a refusal that depends on an earlier row is then found
      // before anything is written, not after the restore event.
      const twelve = await said("lunch was 12");
      const fifteen = await said("lunch was 15");
      const b = await backup();
      const first = await confirmed([twelve]);
      const then = await confirmed([fifteen]);
      const store = await putBack(b);
      // The types the trial's transaction inserts into the log: the one that opens the savepoint.
      const inTrial: string[] = [];
      const watched = new Proxy(store, {
        get(target, key, receiver) {
          if (key !== "write") return Reflect.get(target, key, receiver);
          return (
            f: (
              tx: TenantStore extends { write(f: (tx: infer T) => unknown): unknown } ? T : never,
            ) => Promise<unknown>,
          ) =>
            target.write((tx) => {
              let trial = false;
              const seen = new Proxy(tx, {
                get(t, k, r) {
                  if (k !== "query") return Reflect.get(t, k, r);
                  return (sql: string, params?: unknown[]) => {
                    if (sql.startsWith("SAVEPOINT restore_deletions_trial")) trial = true;
                    if (trial && sql.startsWith("INSERT INTO log_events"))
                      for (const v of params ?? [])
                        if (typeof v === "string" && v.startsWith("deletion.")) inTrial.push(v);
                    return t.query(sql, params as never);
                  };
                },
              });
              return f(seen as never);
            });
        },
      }) as TenantStore;
      await restore(watched);
      expect(inTrial).toEqual(["deletion.confirmed", "deletion.confirmed"]);
      // Rolled back: the run's own two confirmations are the only ones after the backup.
      expect((await deletionEvents(store, b)).map((e) => [e.type, e.target?.["deletion"]])).toEqual(
        [
          ["deletion.confirmed", first.deletion],
          ["deletion.confirmed", then.deletion],
        ],
      );
      await replaysTheSame(store);
    },
    T,
  );
});

describe("a withdrawal the backup lacks, and the registry behind the log", () => {
  it(
    "cancelled in the registry, pending in the backup: withdrawn again, what was withdrawn stays",
    async () => {
      const lunch = await said("lunch was 45");
      const entry = await confirmed([lunch]);
      const b = await backup();
      const cancelled = await withdrawn(entry);
      const store = await putBack(b);
      expect(await sourceState(store, lunch)).toBe("pending_deletion");
      expect(await lunches(store)).toEqual([]);

      const r = await restore(store);
      // Withdrawn again: the value is read again, and the made-up log replays to the same tables.
      expect(await lunches(store)).toEqual(["lunch was 45"]);
      await replaysTheSame(store);
      expect(r.deletions).toEqual({
        confirmed: [],
        executed: [],
        cancelled: [entry.deletion],
        marked: [],
        corrected: [],
        slots: [],
      });
      const [event, ...more] = await deletionEvents(store, r.restoredSeq);
      expect(more).toEqual([]);
      expect(event).toMatchObject({
        type: "deletion.cancelled",
        actor: "system",
        trigger: "restore",
        target: { deletion: entry.deletion, origin: "restore_cancel" },
      });
      expect(await sourceState(store, lunch)).toBe("present");
      expect((await anchor.read(TENANT)).deletions).toEqual([cancelled]);
      await quietOpen(store);
    },
    T,
  );

  it(
    "pending in the registry, withdrawn in the backup: the log's state is written",
    async () => {
      const lunch = await said("lunch was 45");
      const entry = await confirmed([lunch]);
      const cancelled = await withdrawn(entry);
      const b = await backup();
      // The registry did not hear of the withdrawal.
      await anchor.putDeletion(TENANT, entry);
      const store = await putBack(b);
      const r = await restore(store);
      expect(r.deletions).toMatchObject({ corrected: [entry.deletion] });
      expect(r.logEnd).toBe(r.restoredSeq);
      expect((await anchor.read(TENANT)).deletions).toEqual([cancelled]);
    },
    T,
  );

  it(
    "cancelled in the registry, executed in the backup: refused before anything changes",
    async () => {
      const lunch = await said("lunch was 45");
      const entry = await confirmed([lunch]);
      const b = await backup();
      await withdrawn(entry);
      const store = await putBack(b);
      // No operation executes a deletion yet: the log's deletion table says it is.
      await store.write((tx) =>
        tx.query("UPDATE deletions SET state = 'executed' WHERE id = $1", [entry.deletion]),
      );
      const before = await anchor.read(TENANT);
      const e = await restore(store).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(RestoreError);
      expect(e).toMatchObject({
        code: "registry_log_impossible",
        deletions: [entry.deletion],
        beforeWriting: true,
      });
      expect(await anchor.read(TENANT)).toEqual(before);
      expect((await store.read((tx) => readTail(tx)))?.seq).toBe(b);
    },
    T,
  );

  it(
    "an executed entry whose position still holds content: refused before anything changes",
    async () => {
      const lunch = await said("lunch was 45");
      const b = await backup();
      const store = await putBack(b);
      // An executed entry whose source the restored log has not, and one of whose positions holds
      // content there (a registry no timeline of this version leaves; held as 02 §8 checks it).
      const held = await store.read(
        async (tx) =>
          (
            await tx.query<{ seq: unknown }>("SELECT seq FROM sources WHERE source_id = $1", [
              lunch,
            ])
          ).rows[0]?.seq,
      );
      const id = `pi_${"7".repeat(16)}` as DeletionEntry["deletion"];
      await anchor.putDeletion(TENANT, {
        deletion: id,
        kind: "privacy",
        state: "executed",
        dueAt: NOW as never,
        confirmedSeq: (b + 1000) as never,
        sources: [(b + 999) as never],
        positions: [{ seq: Number(held), path: "text" }] as never,
      });
      const before = await anchor.read(TENANT);
      const e = await restore(store).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(RestoreError);
      expect(e).toMatchObject({
        code: "positions_not_cleared",
        deletions: [id],
        beforeWriting: true,
      });
      expect(await anchor.read(TENANT)).toEqual(before);
      expect((await store.read((tx) => readTail(tx)))?.seq).toBe(b);
    },
    T,
  );

  it(
    "a mark an earlier restore left, on an entry with nothing to do now: dropped",
    async () => {
      const lunch = await said("lunch was 45");
      const entry = await confirmed([lunch]);
      const b = await backup();
      await anchor.putDeletion(TENANT, { ...entry, absentAtRestore: 1 });
      const r = await restore(await putBack(b));
      expect(r.deletions).toEqual({
        confirmed: [],
        executed: [],
        cancelled: [],
        marked: [],
        corrected: [],
        slots: [],
      });
      expect((await anchor.read(TENANT)).deletions).toEqual([entry]);
    },
    T,
  );
});

describe("an executed deletion the backup has not executed", () => {
  /** Carries out the live tenant's pending deletion `entry`: its registry entry (executed). */
  async function executed(entry: DeletionEntry): Promise<DeletionEntry> {
    await executeDeletion(live.store, anchor, { tenant: TENANT, id: entry.deletion, now: LATER });
    return (await anchor.read(TENANT)).deletions.find(
      (e) => e.deletion === entry.deletion,
    ) as DeletionEntry;
  }

  it(
    "confirmed in the backup: the tombstone appended as system (restore_backfill), the confirmation as it is",
    async () => {
      const lunch = await said("lunch was 45");
      const pendingOne = await confirmed([lunch]);
      const b = await backup();
      const entry = await executed(pendingOne);
      const store = await putBack(b);
      expect(await lunches(store)).toEqual([]);
      expect(await sourceState(store, lunch)).toBe("pending_deletion");

      const r = await restore(store);
      expect(r.deletions).toEqual({
        confirmed: [],
        executed: [entry.deletion],
        cancelled: [],
        marked: [],
        corrected: [],
        slots: [],
      });
      const events = await deletionEvents(store, r.restoredSeq);
      expect(events).toEqual([
        {
          seq: r.restoredSeq + 1,
          type: "deletion.executed",
          actor: "system",
          trigger: "restore_backfill",
          target: { deletion: entry.deletion, reason: "restore_backfill" },
        },
      ]);
      expect(await sourceState(store, lunch)).toBe("removed");
      // The registry already had it so: the entry is as it was.
      expect((await anchor.read(TENANT)).deletions).toEqual([entry]);
      await replaysTheSame(store);
      await quietOpen(store);
    },
    T,
  );

  it(
    "not confirmed in the backup, its source there: worked out again (restored_executed, due at once) and erased",
    async () => {
      const lunch = await said("lunch was 45");
      const b = await backup();
      const entry = await executed(await confirmed([lunch]));
      const store = await putBack(b);
      expect(await lunches(store)).toEqual(["lunch was 45"]);

      const r = await restore(store);
      expect(r.deletions).toEqual({
        confirmed: [],
        executed: [entry.deletion],
        cancelled: [],
        marked: [],
        corrected: [],
        slots: [],
      });
      const events = await deletionEvents(store, r.restoredSeq);
      expect(events.map((e) => [e.type, e.actor, e.trigger])).toEqual([
        ["deletion.confirmed", "system", "restore"],
        ["deletion.executed", "system", "restore_backfill"],
      ]);
      expect(events[0]?.target).toMatchObject({
        deletion: entry.deletion,
        origin: "restored_executed",
        due_at: LATER,
      });
      expect(events[1]?.target).toEqual({ deletion: entry.deletion, reason: "restore_backfill" });
      expect(await lunches(store)).toEqual([]);
      expect(await sourceState(store, lunch)).toBe("removed");
      // Executed still, its due time kept, with the confirmation the restore appended and its
      // positions.
      expect((await anchor.read(TENANT)).deletions).toEqual([
        {
          ...entry,
          confirmedSeq: events[0]?.seq,
          positions: workedOut(entry, events[0]?.seq),
        },
      ]);
      await replaysTheSame(store);
      await quietOpen(store);
    },
    T,
  );

  it.each([
    ["an entry of this release", false],
    ["one of an earlier release", true],
  ])(
    "a position outside the confirmation still holding content after the tombstone: refused before anything changes (%s)",
    async (_, earlier) => {
      const lunch = await said("lunch was 45");
      const other = await said("lunch was 12");
      const pendingOne = await confirmed([lunch]);
      const b = await backup();
      const entry = await executed(pendingOne);
      const store = await putBack(b);
      // The entry lists one more position, outside the confirmation the backup has: the tombstone
      // step 4 appends does not clear it (a registry no timeline of this version leaves; held as
      // 02 §8 checks it, on the log the trial leaves).
      const held = await store.read(
        async (tx) =>
          (
            await tx.query<{ seq: unknown }>("SELECT seq FROM sources WHERE source_id = $1", [
              other,
            ])
          ).rows[0]?.seq,
      );
      const listing = await listingToo(entry, store, { seq: Number(held), path: "text" });
      await anchor.putDeletion(TENANT, earlier ? listOfUnknown(listing) : listing);
      const before = await anchor.read(TENANT);
      const e = await restore(store).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(RestoreError);
      expect(e).toMatchObject({
        code: "positions_not_cleared",
        deletions: [entry.deletion],
        beforeWriting: true,
      });
      expect(await anchor.read(TENANT)).toEqual(before);
      expect((await store.read((tx) => readTail(tx)))?.seq).toBe(b);
      expect(await lunches(store)).toEqual(["lunch was 12"]);
    },
    T,
  );

  it(
    "a mark an earlier restore left on the entry: dropped when it is carried out again",
    async () => {
      const lunch = await said("lunch was 45");
      const b = await backup();
      const entry = await executed(await confirmed([lunch]));
      await anchor.putDeletion(TENANT, { ...entry, absentAtRestore: 1 });
      const store = await putBack(b);
      const r = await restore(store);
      expect(r.deletions.executed).toEqual([entry.deletion]);
      const [after] = (await anchor.read(TENANT)).deletions;
      expect(after).toMatchObject({ state: "executed" });
      expect(after).not.toHaveProperty("absentAtRestore");
      await quietOpen(store);
    },
    T,
  );

  it(
    "stopped after the entry was written, before the erasure committed: the re-entry erases once, as a run not stopped",
    async () => {
      const lunch = await said("lunch was 45");
      const b = await backup();
      const entry = await executed(await confirmed([lunch]));
      // The run not stopped, for comparison.
      const straight = await putBack(b);
      const once = await restore(straight);
      const expected = await deletionEvents(straight, once.restoredSeq);
      const registry = (await anchor.read(TENANT)).deletions;

      // Again from the registry as it was, on the database put back again: the write of the entry
      // goes through, then the run stops, its transaction rolled back.
      await anchor.putDeletion(TENANT, entry);
      const store = await putBack(b);
      let calls = 0;
      const writtenThenCrash = new Proxy(anchor, {
        get(target, key) {
          const v = Reflect.get(target, key) as unknown;
          if (key === "putDeletion") {
            return async (...args: Parameters<AnchorStore["putDeletion"]>) => {
              await target.putDeletion(...args);
              if (++calls === 1) throw new Error("crash after the registry write");
            };
          }
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });
      await expect(restore(store, writtenThenCrash)).rejects.toThrow(
        "crash after the registry write",
      );
      expect(await lunches(store)).toEqual(["lunch was 45"]);
      const r = await restore(store);
      expect(r.resumed).toBe(true);
      const events = await deletionEvents(store, r.restoredSeq);
      expect(events.map((e) => [e.type, e.target])).toEqual(
        expected.map((e) => [e.type, e.target]),
      );
      expect(await lunches(store)).toEqual([]);
      expect((await anchor.read(TENANT)).deletions).toEqual(
        registry.map((e) => ({
          ...e,
          confirmedSeq: events[0]?.seq,
          positions: workedOut(entry, events[0]?.seq),
        })),
      );
      await replaysTheSame(store);
      await quietOpen(store);
    },
    T,
  );

  it(
    "a tombstone the log lacks: an erasure's second step only where the log's confirmation is one the restore made (restored_executed)",
    async () => {
      const lunch = await said("lunch was 45");
      const before = await backup();
      const pendingOne = await confirmed([lunch]);
      const after = await backup();
      const entry = await executed(pendingOne);
      const left = {
        deletion: entry.deletion,
        registry: "executed",
        log: "pending",
        step: { kind: "tombstone" },
      };
      // The backup has live's own confirmation (`origin` `request`): a tombstone, no second step.
      expect(await restoreRowsOf(await putBack(after), anchor, TENANT, LATER)).toEqual([left]);

      // The backup has none: the restore makes it again, and is stopped before the tombstone.
      const store = await putBack(before);
      const stops = new Proxy(store, {
        get(target, key) {
          const v = Reflect.get(target, key) as unknown;
          if (key === "write") {
            return async (...args: Parameters<TenantStore["write"]>) => {
              if ((await sourceState(target, lunch)) === "pending_deletion")
                throw new Error("stopped before the tombstone");
              return target.write(...args);
            };
          }
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });
      await expect(restore(stops)).rejects.toThrow("stopped before the tombstone");
      expect(
        (await deletionEvents(store, before)).map((e) => [e.type, e.target?.["origin"]]),
      ).toEqual([["deletion.confirmed", "restored_executed"]]);
      expect(await restoreRowsOf(store, anchor, TENANT, LATER)).toEqual([
        { ...left, part: "tombstone" },
      ]);

      const r = await restore(store);
      expect(r.resumed).toBe(true);
      expect((await deletionEvents(store, before)).map((e) => e.type)).toEqual([
        "deletion.confirmed",
        "deletion.executed",
      ]);
      expect(await sourceState(store, lunch)).toBe("removed");
      await replaysTheSame(store);
      await quietOpen(store);
    },
    T,
  );
});

describe("the order of the restore's steps (02-architecture §8)", () => {
  it(
    "a revocation and a confirmation the backup lacks: the revocation is put back before the deletion is confirmed again",
    async () => {
      const lunch = await said("lunch was 45");
      const watch = (await issueConnection(live.store, ctx(), { name: "watch", via: "token" }))
        .id as string;
      const b = await backup();
      await revokeConnection(live.store, anchor, ctx(), { id: watch as never });
      const entry = await confirmed([lunch]);
      const store = await putBack(b);

      const r = await restore(store);
      expect(r.reapplied.revoked).toEqual([{ id: watch, name: "watch" }]);
      expect(r.deletions.confirmed).toEqual([entry.deletion]);
      const tail = (await store.read((tx) => readTail(tx)))?.seq ?? 0;
      const types = (await store.read((tx) => readEvents(tx, r.restoredSeq, tail))).map(
        (e) => e.header["type"],
      );
      expect(types).toEqual(["tenant.restored", "principal.revoked", "deletion.confirmed"]);
      await replaysTheSame(store);
      await quietOpen(store);
    },
    T,
  );
});

describe("re-entry: stopped at each point, the result is that of a run not stopped", () => {
  /** The anchor, its `putDeletion` failing on the `nth` call (from 1) once. */
  function failingAt(nth: number): AnchorStore {
    let calls = 0;
    return new Proxy(anchor, {
      get(target, key) {
        const v = Reflect.get(target, key) as unknown;
        if (key === "putDeletion") {
          return async (...args: Parameters<AnchorStore["putDeletion"]>) => {
            if (++calls === nth) throw new Error(`crash at write ${nth}`);
            return target.putDeletion(...args);
          };
        }
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
  }

  it.each([
    ["before the registry is written", 1],
    ["after the event, before the entry is pending", 2],
  ] as const)(
    "a confirmation worked out again, stopped %s",
    async (_, nth) => {
      const lunch = await said("lunch was 45");
      const b = await backup();
      const entry = await confirmed([lunch]);
      await anchor.putDeletion(TENANT, { ...entry, state: "intent" });
      const store = await putBack(b);
      await expect(restore(store, failingAt(nth))).rejects.toThrow(`crash at write ${nth}`);
      expect((await anchor.read(TENANT)).restoreInProgress).toBeDefined();

      const r = await restore(store);
      expect(r.resumed).toBe(true);
      const events = await deletionEvents(store, r.restoredSeq);
      expect(events).toHaveLength(1);
      const due = new Date(Date.parse(LATER) + 24 * 3600_000).toISOString();
      expect((await anchor.read(TENANT)).deletions).toEqual([
        {
          ...entry,
          state: "pending",
          dueAt: due,
          confirmedSeq: events[0]?.seq,
          positions: workedOut(entry, events[0]?.seq),
        },
      ]);
      await quietOpen(store);
    },
    T,
  );

  it.each([
    [
      "taken up before that due time: the resumed run keeps it",
      "2026-11-12T15:00:00.000Z",
      "2026-11-13T09:00:00.000Z",
    ],
    [
      "taken up after it passed: a new grace period from the resumed run, never one already due",
      "2026-11-14T09:00:00.000Z",
      "2026-11-15T09:00:00.000Z",
    ],
  ] as const)(
    "an intent entry, stopped after the registry has its new due time and before the event commits, %s",
    async (_, resumedAt, dueAfter) => {
      const lunch = await said("lunch was 45");
      const b = await backup();
      const entry = await confirmed([lunch]);
      await anchor.putDeletion(TENANT, { ...entry, state: "intent" });
      const store = await putBack(b);
      // The registry write goes through; the crash comes after it, inside the tenant's transaction,
      // so the confirmation worked out again is not committed.
      let calls = 0;
      const writtenThenCrash = new Proxy(anchor, {
        get(target, key) {
          const v = Reflect.get(target, key) as unknown;
          if (key === "putDeletion") {
            return async (...args: Parameters<AnchorStore["putDeletion"]>) => {
              await target.putDeletion(...args);
              if (++calls === 1) throw new Error("crash after the registry write");
            };
          }
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });
      await expect(restore(store, writtenThenCrash)).rejects.toThrow(
        "crash after the registry write",
      );
      const due = new Date(Date.parse(LATER) + 24 * 3600_000).toISOString();
      const [written] = (await anchor.read(TENANT)).deletions;
      // The entry says which restore wrote it, with the due time it gave.
      expect(written).toMatchObject({ state: "intent", dueAt: due, confirmedAtRestore: 1 });
      expect(await deletionEvents(store, b)).toEqual([]);

      const r = await restore(store, anchor, resumedAt as never);
      expect(r.resumed).toBe(true);
      const events = await deletionEvents(store, r.restoredSeq);
      expect(events).toHaveLength(1);
      expect(events[0]?.target).toMatchObject({ due_at: dueAfter, origin: "restored_unconfirmed" });
      expect((await anchor.read(TENANT)).deletions).toEqual([
        {
          ...entry,
          state: "pending",
          dueAt: dueAfter,
          confirmedSeq: events[0]?.seq,
          positions: workedOut(entry, events[0]?.seq),
        },
      ]);
      await quietOpen(store);
    },
    T,
  );

  it(
    "an intent entry, stopped after the registry write, the store put back from the backup again before each re-entry: the due time does not move while it has not passed",
    async () => {
      const lunch = await said("lunch was 45");
      const b = await backup();
      const entry = await confirmed([lunch]);
      await anchor.putDeletion(TENANT, { ...entry, state: "intent" });
      let store = await putBack(b);
      const writtenThenCrash = () => {
        let calls = 0;
        return new Proxy(anchor, {
          get(target, key) {
            const v = Reflect.get(target, key) as unknown;
            if (key === "putDeletion") {
              return async (...args: Parameters<AnchorStore["putDeletion"]>) => {
                await target.putDeletion(...args);
                if (++calls === 1) throw new Error("crash after the registry write");
              };
            }
            return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
          },
        });
      };
      // A new grace period from the moment this restore writes the entry, kept by every re-entry
      // of it before that due time, whatever the restored log holds.
      const due = new Date(Date.parse(LATER) + 24 * 3600_000).toISOString();
      await expect(restore(store, writtenThenCrash())).rejects.toThrow(
        "crash after the registry write",
      );
      expect((await anchor.read(TENANT)).deletions[0]).toMatchObject({ dueAt: due });
      // Twice: the tenant's store put back from the backup once more, so the log no longer has this
      // restore's event, and the restore taken up hours later, stopping at the same point.
      for (const later of ["2026-11-12T12:00:00.000Z", "2026-11-12T18:00:00.000Z"]) {
        store = await putBack(b);
        expect(await deletionEvents(store, b)).toEqual([]);
        await expect(restore(store, writtenThenCrash(), later as never)).rejects.toThrow(
          "crash after the registry write",
        );
        expect((await anchor.read(TENANT)).deletions[0]).toMatchObject({
          state: "intent",
          dueAt: due,
        });
      }
      // Then once more, and carried through: the due time the registry had all along.
      store = await putBack(b);
      const r = await restore(store, anchor, "2026-11-13T06:00:00.000Z" as never);
      const events = await deletionEvents(store, r.restoredSeq);
      expect(events).toHaveLength(1);
      expect(events[0]?.target).toMatchObject({ due_at: due, origin: "restored_unconfirmed" });
      expect((await anchor.read(TENANT)).deletions).toEqual([
        {
          ...entry,
          state: "pending",
          dueAt: due,
          confirmedSeq: events[0]?.seq,
          positions: workedOut(entry, events[0]?.seq),
        },
      ]);
      expect((await anchor.read(TENANT)).restoreCount).toBe(1);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it.each([
    ["with no restore's count on it", undefined, false],
    ["with an earlier restore's count on it", 1, true],
  ] as const)(
    "an older intent entry %s, restored before its due time: due 24 hours after this restore writes it, not at its old due time",
    async (_, count, earlierRestore) => {
      // The user confirmed a deletion at NOW: the registry has it `intent`, due 24 hours later, and
      // the confirmation's transaction did not commit (the live log never had it).
      const lunch = await said("lunch was 45");
      const b = await backup();
      const entry = await confirmed([lunch]);
      if (earlierRestore) {
        // A restore before this one: the count is 1 now, this restore's will be 2.
        await anchor.beginRestore(TENANT, `rs_${"2".repeat(16)}` as never);
        await anchor.endRestore(TENANT, `rs_${"2".repeat(16)}` as never, await backup());
      }
      await anchor.putDeletion(TENANT, {
        ...entry,
        state: "intent",
        ...(count !== undefined ? { confirmedAtRestore: count } : {}),
      });
      const store = await putBack(b);
      // Restored two hours later, while the old due time (NOW + 24 hours) is still ahead.
      const at = "2026-11-10T10:00:00.000Z";
      const r = await restore(store, anchor, at as never);
      const events = await deletionEvents(store, r.restoredSeq);
      expect(events).toHaveLength(1);
      const due = "2026-11-11T10:00:00.000Z";
      expect(entry.dueAt).toBe("2026-11-11T08:00:00.000Z");
      expect(events[0]?.target).toMatchObject({ due_at: due, origin: "restored_unconfirmed" });
      expect((await anchor.read(TENANT)).deletions).toEqual([
        {
          ...entry,
          state: "pending",
          dueAt: due,
          confirmedSeq: events[0]?.seq,
          positions: workedOut(entry, events[0]?.seq),
        },
      ]);
      await quietOpen(store);
    },
    T,
  );

  it(
    "an entry this restore wrote, its sources gone from the store put back before re-entry: marked executed, without the restore's count",
    async () => {
      const b0 = await backup();
      const lunch = await said("lunch was 45");
      const b1 = await backup();
      const entry = await confirmed([lunch]);
      await anchor.putDeletion(TENANT, { ...entry, state: "intent" });
      let calls = 0;
      const writtenThenCrash = new Proxy(anchor, {
        get(target, key) {
          const v = Reflect.get(target, key) as unknown;
          if (key === "putDeletion") {
            return async (...args: Parameters<AnchorStore["putDeletion"]>) => {
              await target.putDeletion(...args);
              if (++calls === 1) throw new Error("crash after the registry write");
            };
          }
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });
      await expect(restore(await putBack(b1), writtenThenCrash)).rejects.toThrow(
        "crash after the registry write",
      );
      expect((await anchor.read(TENANT)).deletions[0]).toMatchObject({ confirmedAtRestore: 1 });
      // Put back from an earlier backup, before the sentence was recorded: nothing to delete.
      const store = await putBack(b0);
      await restore(store);
      const [after] = (await anchor.read(TENANT)).deletions;
      expect(after).toMatchObject({ state: "executed", absentAtRestore: 1 });
      expect(after).not.toHaveProperty("confirmedAtRestore");
      await quietOpen(store);
    },
    T,
  );

  it(
    "stopped once the restore began, before its event: taken up two days later, an intent entry is due 24 hours after the resumed run",
    async () => {
      const lunch = await said("lunch was 45");
      const b = await backup();
      const entry = await confirmed([lunch]);
      await anchor.putDeletion(TENANT, { ...entry, state: "intent" });
      const store = await putBack(b);
      // The crash: after step 1 (the marker set, the count raised), before `tenant.restored`.
      await anchor.beginRestore(TENANT, `rs_${"3".repeat(16)}` as never);
      const resumedAt = "2026-11-14T09:00:00.000Z";
      const r = await restore(store, anchor, resumedAt as never);
      expect(r.resumed).toBe(true);
      const events = await deletionEvents(store, r.restoredSeq);
      expect(events).toHaveLength(1);
      const due = new Date(Date.parse(resumedAt) + 24 * 3600_000).toISOString();
      expect(events[0]?.target).toMatchObject({ due_at: due, origin: "restored_unconfirmed" });
      expect((await anchor.read(TENANT)).deletions).toEqual([
        {
          ...entry,
          state: "pending",
          dueAt: due,
          confirmedSeq: events[0]?.seq,
          positions: workedOut(entry, events[0]?.seq),
        },
      ]);
      await quietOpen(store);
    },
    T,
  );

  it(
    "a mark, stopped before it is written",
    async () => {
      const b = await backup();
      const entry = await confirmed([await said("lunch was 45")]);
      const store = await putBack(b);
      await expect(restore(store, failingAt(1))).rejects.toThrow("crash at write 1");
      expect((await anchor.read(TENANT)).deletions).toEqual([entry]);
      const r = await restore(store);
      expect((await anchor.read(TENANT)).deletions).toEqual([
        { ...entry, state: "executed", absentAtRestore: r.restoreCount },
      ]);
      expect(r.logEnd).toBe(r.restoredSeq);
      await quietOpen(store);
    },
    T,
  );
});

// 03-deletion «A held deletion»: the register's `heldUntil` holds after a restore too.
describe("a held deletion, on a restore", () => {
  const HELD = "2026-11-18T08:00:00.000Z";
  it.each([
    ["before its confirmation", false],
    ["with its confirmation", true],
  ])(
    "to a backup %s: pending and held, carried out at heldUntil, the key gone",
    async (_, confirmedInBackup) => {
      const source = await said("lunch was 45");
      const before = await backup();
      const entry = await confirmed([source]);
      const b = confirmedInBackup ? await backup() : before;
      await anchor.putDeletion(TENANT, { ...entry, heldUntil: HELD as never });
      const store = await putBack(b);
      await restore(store);
      const of = async () =>
        (await anchor.read(TENANT)).deletions.find((e) => e.deletion === entry.deletion);
      expect(await of()).toMatchObject({ state: "pending", dueAt: entry.dueAt, heldUntil: HELD });
      await quietOpen(store);
      const due = (now: string) => runDueDeletions(store, anchor, { tenant: TENANT, now });
      expect(Date.parse(LATER)).toBeGreaterThan(Date.parse(entry.dueAt));
      expect(await due("2026-11-18T07:59:59.999Z")).toEqual({ executed: [], failed: [] });
      expect((await due(HELD)).executed.map((x) => x.id)).toEqual([entry.deletion]);
      const after = await of();
      expect(after?.state).toBe("executed");
      expect(after).not.toHaveProperty("heldUntil");
    },
    T,
  );
});

// A deletion a restore marked "absent at restore" was only written `executed`: nothing was carried
// out. Put back later on a log that has its source data, before it is due, it is `pending` again
// (03-deletion «Absent at restore»).
describe("a deletion marked absent at restore, not due yet, on a later restore", () => {
  /** Before the deletions' due time, 2026-11-11T08:00. */
  const SOON = "2026-11-10T09:00:00.000Z" as never;
  const due = (store: TenantStore, now: string) =>
    runDueDeletions(store, anchor, { tenant: TENANT, now });
  const entryOf = async (d: DeletionEntry) =>
    (await anchor.read(TENANT)).deletions.find((e) => e.deletion === d.deletion);

  /** A pending deletion marked by a restore to a backup before its source data; backups after it. */
  async function marked() {
    await said("first");
    const before = await backup();
    const source = await said("lunch was 45");
    const unconfirmed = await backup();
    const entry = await confirmed([source]);
    const pendingInLog = await backup();
    const r = await restore(await putBack(before), anchor, SOON);
    expect(r.deletions.marked).toEqual([entry.deletion]);
    expect(await entryOf(entry)).toEqual({
      ...entry,
      state: "executed",
      absentAtRestore: r.restoreCount,
    });
    return { entry, source, unconfirmed, pendingInLog };
  }

  /** Pending again: nothing before it is due, carried out once it is. */
  async function waitsForItsTime(store: TenantStore, entry: DeletionEntry, source: string) {
    const now = await entryOf(entry);
    expect(now).toMatchObject({ state: "pending", dueAt: entry.dueAt });
    expect(now).not.toHaveProperty("absentAtRestore");
    expect(await lunches(store)).toEqual(["first"]);
    await quietOpen(store);
    await replaysTheSame(store);
    expect((await due(store, SOON)).executed).toEqual([]);
    expect(await sourceState(store, source)).toBe("pending_deletion");
    expect((await due(store, LATER)).executed.map((x) => x.id)).toEqual([entry.deletion]);
    expect(await entryOf(entry)).toMatchObject({ state: "executed", dueAt: entry.dueAt });
  }

  it(
    "the log has its confirmation: pending again, no tombstone before it is due",
    async () => {
      const { entry, source, pendingInLog } = await marked();
      const store = await putBack(pendingInLog);
      const r = await restore(store, anchor, SOON);
      expect(r.deletions).toMatchObject({ executed: [], confirmed: [], marked: [] });
      expect(await deletionEvents(store, r.restoredSeq)).toEqual([]);
      await waitsForItsTime(store, entry, source);
    },
    T,
  );

  it(
    "the log has its source data alone: confirmed again, due when it was",
    async () => {
      const { entry, source, unconfirmed } = await marked();
      const store = await putBack(unconfirmed);
      const r = await restore(store, anchor, SOON);
      expect(r.deletions).toMatchObject({ executed: [], confirmed: [entry.deletion] });
      expect(await deletionEvents(store, r.restoredSeq)).toMatchObject([
        {
          type: "deletion.confirmed",
          target: { deletion: entry.deletion, due_at: entry.dueAt, origin: "restored_pending" },
        },
      ]);
      await waitsForItsTime(store, entry, source);
    },
    T,
  );

  it.each(["pendingInLog", "unconfirmed"] as const)(
    "past its due time (%s): carried out at once, as before",
    async (which) => {
      const m = await marked();
      const store = await putBack(m[which]);
      const r = await restore(store, anchor, LATER);
      expect(r.deletions).toMatchObject({ executed: [m.entry.deletion], confirmed: [] });
      expect(await sourceState(store, m.source)).toBe("removed");
      expect(await entryOf(m.entry)).toMatchObject({ state: "executed", dueAt: m.entry.dueAt });
      await quietOpen(store);
    },
    T,
  );

  it.each(["pendingInLog", "unconfirmed"] as const)(
    "stopped after its step (%s), run again on the same database: the same outcome",
    async (which) => {
      const m = await marked();
      const store = await putBack(m[which]);
      const stops = new Proxy(anchor, {
        get: (t, k) => {
          if (k === "endRestore")
            return async () => {
              throw new Error("stopped before the end");
            };
          const v = Reflect.get(t, k);
          return typeof v === "function" ? v.bind(t) : v;
        },
      });
      await expect(restore(store, stops, SOON)).rejects.toThrow("stopped before the end");
      const before = await entryOf(m.entry);
      const end = (await store.read((tx) => readTail(tx)))?.seq ?? 0;
      const r = await restore(store, anchor, SOON);
      expect(r.resumed).toBe(true);
      expect(r.deletions).toMatchObject({ executed: [], confirmed: [], marked: [] });
      expect(await deletionEvents(store, end)).toEqual([]);
      expect(await entryOf(m.entry)).toEqual(before);
      await waitsForItsTime(store, m.entry, m.source);
    },
    T,
  );

  it(
    "withdrawn after the later restore: the content is back, the register and the log agree",
    async () => {
      const { entry, source, pendingInLog } = await marked();
      const store = await putBack(pendingInLog);
      await restore(store, anchor, SOON);
      await cancelDeletion(store, anchor, ctx(), {
        id: entry.deletion,
        request: { content: `cancel ${entry.deletion}` },
      });
      expect((await lunches(store)).sort()).toEqual(["first", "lunch was 45"]);
      expect(await sourceState(store, source)).toBe("present");
      expect(await entryOf(entry)).toMatchObject({ state: "cancelled" });
      await quietOpen(store);
      expect((await due(store, LATER)).executed).toEqual([]);
      await replaysTheSame(store);
    },
    T,
  );

  /** The restore stopped at its first write of a register entry: its event is in the log. */
  const stopsAtFirstEntry = () =>
    new Proxy(anchor, {
      get: (t, k) => {
        if (k === "putDeletion")
          return async () => {
            throw new Error("stopped at the first entry");
          };
        const v = Reflect.get(t, k);
        return typeof v === "function" ? v.bind(t) : v;
      },
    });

  it.each([
    ["before it is due", SOON, false],
    ["past its due time", LATER, false],
    ["begun before it is due, stopped and taken up past it", SOON, true],
  ] as const)(
    "withdrawn in the log, the register behind it (%s): the log's withdrawal stands",
    async (_, at, stopped) => {
      await said("first");
      const before = await backup();
      const source = await said("lunch was 45");
      const entry = await confirmed([source]);
      await withdrawn(entry);
      const withdrawal = await backup();
      // The register's write of the withdrawal failed, which a normal opening would correct.
      await anchor.putDeletion(TENANT, entry);
      await restore(await putBack(before), anchor, SOON);
      expect(await entryOf(entry)).toMatchObject({ state: "executed", absentAtRestore: 1 });

      const store = await putBack(withdrawal);
      if (stopped) {
        await expect(restore(store, stopsAtFirstEntry(), at)).rejects.toThrow("first entry");
        expect((await anchor.read(TENANT)).restoreInProgress).toBeDefined();
      }
      const r = await restore(store, anchor, stopped ? LATER : at);
      expect(r.resumed).toBe(stopped);
      expect(r.deletions).toMatchObject({ executed: [], corrected: [entry.deletion] });
      const now = await entryOf(entry);
      expect(now).toMatchObject({ state: "cancelled" });
      expect(now).not.toHaveProperty("absentAtRestore");
      expect((await lunches(store)).sort()).toEqual(["first", "lunch was 45"]);
      expect((await due(store, LATER)).executed).toEqual([]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it(
    "the clock behind the log's end: the checks before writing judge by the time the event gets",
    async () => {
      await said("first");
      const before = await backup();
      const source = await said("lunch was 45");
      const entry = await confirmed([source]);
      // Written past the due time, by a clock ahead of the one the restores run on.
      await write(
        live.store,
        { ...ctx(), now: LATER },
        {
          sv: 1,
          evidence: [{ kind: "user_message", text: "ahead" }],
          ops: [{ table: "lunches", intent: "insert", set: { amount: "ahead" } }],
        },
      );
      const ahead = await backup();
      await restore(await putBack(before), anchor, SOON);
      expect(await entryOf(entry)).toMatchObject({ state: "executed", absentAtRestore: 1 });
      const store = await putBack(ahead);
      judged.length = 0;
      const r = await restore(store, anchor, SOON);
      expect(judged).toEqual([LATER, LATER, LATER, LATER]);
      expect(r.deletions).toMatchObject({ executed: [entry.deletion], confirmed: [] });
      expect((await lunches(store)).sort()).toEqual(["ahead", "first"]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  it(
    "withdrawn, the register behind it, carried out on a backup before the withdrawal, marked, then the log with the withdrawal: it stands",
    async () => {
      await said("first");
      const before = await backup();
      const source = await said("lunch was 45");
      const entry = await confirmed([source]);
      const pendingInLog = await backup();
      await withdrawn(entry);
      const withdrawal = await backup();
      await anchor.putDeletion(TENANT, entry);
      const lost = await putBack(pendingInLog);
      await restore(lost, anchor, SOON);
      expect((await due(lost, LATER)).executed.map((x) => x.id)).toEqual([entry.deletion]);
      await restore(await putBack(before), anchor, LATER);
      expect(await entryOf(entry)).toMatchObject({ state: "executed", absentAtRestore: 2 });

      const store = await putBack(withdrawal);
      const r = await restore(store);
      expect(r.deletions).toMatchObject({ executed: [], corrected: [entry.deletion] });
      expect(await entryOf(entry)).toMatchObject({ state: "cancelled" });
      expect((await lunches(store)).sort()).toEqual(["first", "lunch was 45"]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );

  /**
   * Two marked deletions on one row, the source that wrote it and the one that corrected it; the
   * second due ten hours after the first. `both`: a backup with the row and neither deletion.
   */
  async function twoOnARow() {
    await said("first");
    const before = await backup();
    const inserted = await said("lunch was 45");
    const { row, ver } = (
      (await query(live.store, ctx(), { table: "lunches" })) as unknown as {
        rows: { row: string; ver: string; values: { amount: string } }[];
      }
    ).rows.find((x) => x.values.amount === "lunch was 45") as { row: string; ver: string };
    await write(live.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "no, it was 54" }],
      ops: [{ table: "lunches", intent: "update", row, ver, set: { amount: "54" } }],
    } as never);
    const corrected = await live.store.read(
      async (tx) =>
        (
          await tx.query<{ source_id: string }>(
            "SELECT source_id FROM sources WHERE kind = 'user_message' ORDER BY seq DESC LIMIT 1",
          )
        ).rows[0]?.source_id as string,
    );
    expect(corrected).not.toBe(inserted);
    const both = await backup();
    const one = await confirmed([inserted]);
    const two = await confirmed([corrected]);
    await restore(await putBack(before), anchor, SOON);
    // The second confirmed later than the first: due ten hours after it.
    const later = "2026-11-11T18:00:00.000Z";
    await anchor.putDeletion(TENANT, {
      ...((await entryOf(two)) as DeletionEntry),
      dueAt: later as never,
    });
    return { one, two, later, both };
  }
  /** Between the two's due times. */
  const BETWEEN = "2026-11-11T09:00:00.000Z" as never;

  it(
    "two on one row, stopped before either is due and taken up after the first is: taken as when it began",
    async () => {
      const { one, two, later, both } = await twoOnARow();
      const store = await putBack(both);
      await expect(restore(store, stopsAtFirstEntry(), SOON)).rejects.toThrow("first entry");
      const r = await restore(store, anchor, BETWEEN);
      expect(r.resumed).toBe(true);
      expect(r.deletions).toMatchObject({
        executed: [],
        confirmed: [one.deletion, two.deletion],
      });
      expect(await lunches(store)).toEqual(["first"]);
      // Overdue by now, the first is the due scan's, as any pending one; the second waits.
      expect((await due(store, BETWEEN)).executed.map((x) => x.id)).toEqual([one.deletion]);
      expect(await entryOf(two)).toMatchObject({ state: "pending", dueAt: later });
      await quietOpen(store);
      expect((await due(store, LATER)).executed.map((x) => x.id)).toEqual([two.deletion]);
      await replaysTheSame(store);
    },
    T,
  );

  it.each([
    ["in one run", false],
    ["stopped after its first entry, taken up when both are due", true],
  ] as const)(
    "two on one row, one due when the restore begins and one not (%s): one carried out, one pending",
    async (_, stopped) => {
      const { one, two, later, both } = await twoOnARow();
      const store = await putBack(both);
      if (stopped) {
        await expect(restore(store, stopsAtFirstEntry(), BETWEEN)).rejects.toThrow("first entry");
      }
      const r = await restore(store, anchor, stopped ? LATER : BETWEEN);
      expect(r.resumed).toBe(stopped);
      expect(r.deletions).toMatchObject({ executed: [one.deletion], confirmed: [two.deletion] });
      expect(await lunches(store)).toEqual(["first"]);
      expect(await entryOf(one)).toMatchObject({ state: "executed", dueAt: one.dueAt });
      expect(await entryOf(two)).toMatchObject({ state: "pending", dueAt: later });
      await quietOpen(store);
      await replaysTheSame(store);
      expect((await due(store, BETWEEN)).executed).toEqual([]);
      expect((await due(store, LATER)).executed.map((x) => x.id)).toEqual([two.deletion]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    T,
  );
});

/** `e` as a release before 0.7.0 left it: not known which timeline its list is of. */
const listOfUnknown = (e: DeletionEntry): DeletionEntry => {
  const { places: _, ...rest } = e;
  return rest;
};

/** `e` with one more place in its list, in the event `store`'s log has at that `seq`. */
const listingToo = async (
  e: DeletionEntry,
  store: TenantStore,
  at: { readonly seq: number; readonly path: string },
): Promise<DeletionEntry> => {
  const hash = await store.read(
    async (tx) =>
      (
        await tx.query<{ hash: string }>(
          "SELECT encode(header_hash, 'hex') AS hash FROM log_events WHERE seq = $1",
          [at.seq],
        )
      ).rows[0]?.hash as string,
  );
  const places = (e.places ?? []).filter((x) => x.seq !== at.seq);
  return {
    ...e,
    positions: [...e.positions, at] as never,
    places: [...places, { seq: at.seq as never, hash, paths: [at.path] }].sort(
      (a, b) => a.seq - b.seq,
    ),
  };
};

describe("a register entry whose confirmation is of another timeline than the restored log's", () => {
  const LONG = 120_000;
  const entryOf = async (id: string) =>
    (await anchor.read(TENANT)).deletions.find((e) => e.deletion === id) as DeletionEntry;
  const tailOf = async (store: TenantStore) => (await store.read((tx) => readTail(tx)))?.seq ?? 0;
  const execute = (on: TenantStore, e: DeletionEntry) =>
    executeDeletion(on, anchor, { tenant: TENANT, id: e.deletion, now: LATER });

  /** `e` as a release before 0.6.0 left it: no source IDs, its confirmation where `at` was then. */
  const asEarlier = (e: DeletionEntry, at: DeletionEntry["confirmedSeq"]): DeletionEntry => {
    const { sourceIds: _, places: __, ...rest } = e;
    return {
      ...rest,
      confirmedSeq: at,
      positions: e.positions.map((p) => (p.seq === e.confirmedSeq ? { ...p, seq: at } : p)),
    };
  };

  /**
   * Two lunches; the first deleted, its confirmation in backup `with`; backup `before` restored, which
   * confirms it again further on; there it is carried out, and the second deleted. No crash.
   */
  async function confirmedTwice() {
    const [first, second] = [await said("lunch was 45"), await said("lunch was 12")];
    const before = await backup();
    const own = await confirmed([first]);
    const withIt = await backup();
    const on = await putBack(before);
    await restore(on, anchor, NOW as never);
    await execute(on, own);
    const stale = await entryOf(own.deletion);
    expect(stale.confirmedSeq).toBeGreaterThan(own.confirmedSeq);
    const other = await confirmed([second], on, LATER);
    await anchor.advanceHighWater(TENANT, (await tailOf(on)) as never);
    return { first, second, own, stale, other, withIt };
  }

  const refused = async (store: TenantStore, id: string) => {
    const before = await anchor.read(TENANT);
    const end = await tailOf(store);
    const e = await restore(store).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(RestoreError);
    expect(e).toMatchObject({
      code: "positions_not_cleared",
      deletions: [id],
      beforeWriting: true,
    });
    expect(await anchor.read(TENANT)).toEqual(before);
    expect(await tailOf(store)).toBe(end);
  };
  /** A block of `store` that is cleared, or was never there, holding content: a bad backup. */
  const fill = (store: TenantStore, at: { seq: number; path: string }) =>
    store.write(async (tx) => {
      const r = await tx.query<{ seq: unknown }>(
        "UPDATE log_content SET body = $3, checksum_text = 'x', removed_by = NULL WHERE seq = $1 AND path = $2 RETURNING seq",
        [at.seq, at.path, JSON.stringify("lunch was 45")],
      );
      expect(r.rows).toHaveLength(1);
    });

  it(
    "carried out since, the next confirmation to make again falling where the register has its own: restored",
    async () => {
      const c = await confirmedTwice();
      const store = await putBack(c.withIt);
      const r = await restore(store);
      expect(r.deletions).toMatchObject({
        executed: [c.own.deletion],
        confirmed: [c.other.deletion],
      });
      expect(await sourceState(store, c.first)).toBe("removed");
      expect(await sourceState(store, c.second)).toBe("pending_deletion");
      // The register has the confirmation of the log restored; its due time stays.
      expect(await entryOf(c.own.deletion)).toEqual({
        ...c.stale,
        confirmedSeq: c.own.confirmedSeq,
        positions: c.own.positions,
      });
      expect((await entryOf(c.other.deletion)).dueAt).toBe(c.other.dueAt);
      await replaysTheSame(store);
      await quietOpen(store);
    },
    LONG,
  );

  it(
    "stopped once the register has the log's confirmation, taken up again: as a run not stopped",
    async () => {
      const c = await confirmedTwice();
      const kept = readFileSync(join(dir, "anchor.json"));
      const whole = await putBack(c.withIt);
      await restore(whole);
      const want = {
        events: (await deletionEvents(whole, c.withIt)).map((e) => [e.seq, e.type, e.target]),
        entries: (await anchor.read(TENANT)).deletions,
      };
      let stops = 0;
      for (let at = 1; ; at++) {
        writeFileSync(join(dir, "anchor.json"), kept);
        anchor = openFileAnchorStore(join(dir, "anchor.json"));
        const store = await putBack(c.withIt);
        let writes = 0;
        const stopping = new Proxy(anchor, {
          get(target, key) {
            const v = Reflect.get(target, key) as unknown;
            if (key === "putDeletion")
              return async (...x: Parameters<AnchorStore["putDeletion"]>) => {
                await target.putDeletion(...x);
                if (++writes === at) throw new Error("stopped after a register write");
              };
            return typeof v === "function" ? (v as (...y: unknown[]) => unknown).bind(target) : v;
          },
        });
        const e = await restore(store, stopping).then(
          () => undefined,
          (x: unknown) => x as Error,
        );
        if (e === undefined) break;
        expect(e.message).toBe("stopped after a register write");
        stops++;
        expect((await restore(store)).resumed).toBe(true);
        expect({
          events: (await deletionEvents(store, c.withIt)).map((x) => [x.seq, x.type, x.target]),
          entries: (await anchor.read(TENANT)).deletions,
        }).toEqual(want);
      }
      expect(stops).toBe(2);
    },
    LONG,
  );

  it.each([
    ["the restore before it corrected the entry", false],
    ["an entry an earlier version left as it was", true],
  ])(
    "two restores after a crash, the first carried out, the second withdrawn (%s): every later restore passes",
    async (_, left) => {
      const [first, second] = [await said("lunch was 45"), await said("lunch was 12")];
      const before = await backup();
      const d1 = await confirmed([first]);
      const d2 = await confirmed([second]);
      const withBoth = await backup();
      await restore(await putBack(before, true), anchor, NOW as never);
      const stale = asEarlier(await entryOf(d1.deletion), d2.confirmedSeq);
      await anchor.putDeletion(TENANT, stale);
      const on = await putBack(withBoth);
      await restore(on, anchor, NOW as never);
      expect(await entryOf(d1.deletion)).toEqual(d1);
      await withdrawn(d2, on);
      await execute(on, d1);
      if (left) await anchor.putDeletion(TENANT, { ...stale, state: "executed" });
      const now = await backup(on);
      for (let i = 0; i < 2; i++) {
        const store = await putBack(now);
        await restore(store);
        expect(await sourceState(store, first)).toBe("removed");
        expect(await sourceState(store, second)).toBe("present");
        expect(await entryOf(d1.deletion)).toEqual({ ...d1, state: "executed" });
        await quietOpen(store);
      }
    },
    LONG,
  );

  it.each([
    ["the deleted text", "text"],
    ["the confirmation's own summary, which only the log's place shows", "summary"],
  ])(
    "carried out in the log too, %s still holding content there: refused before anything changes",
    async (_, path) => {
      const first = await said("lunch was 45");
      const before = await backup();
      const own = await confirmed([first]);
      const withIt = await backup();
      await restore(await putBack(before), anchor, NOW as never);
      const stale = await entryOf(own.deletion);
      const on = await putBack(withIt);
      await restore(on, anchor, NOW as never);
      await execute(on, own);
      const now = await backup(on);
      // The register as an earlier version left it: the other timeline's confirmation.
      await anchor.putDeletion(TENANT, { ...stale, state: "executed" });
      const store = await putBack(now);
      const at = own.positions.find((p) => p.path === path);
      await fill(store, at as never);
      await refused(store, own.deletion);
    },
    LONG,
  );

  it.each([
    ["an entry of this release", false],
    ["one of an earlier release", true],
  ])(
    "a place before both confirmations that only the register lists, holding content: refused (%s)",
    async (_, earlier) => {
      const c = await confirmedTwice();
      const store = await putBack(c.withIt);
      const at = Number(
        (
          await store.read((tx) =>
            tx.query<{ seq: unknown }>("SELECT seq FROM sources WHERE source_id = $1", [c.second]),
          )
        ).rows[0]?.seq,
      );
      const listing = await listingToo(c.stale, store, { seq: at, path: "text" });
      await anchor.putDeletion(TENANT, earlier ? listOfUnknown(listing) : listing);
      await refused(store, c.own.deletion);
    },
    LONG,
  );

  it.each([
    ["more in the register, there in the log", (d1: number[], d2: number[]) => [...d1, ...d2]],
    ["not the log's in the register", () => [100_000]],
  ])(
    "the log's deletion of that ID over other source data (%s): the register's places are checked, all of them",
    async (_, listed) => {
      const [first, second] = [await said("lunch was 45"), await said("lunch was 12")];
      const before = await backup();
      const d1 = await confirmed([first]);
      const d2 = await confirmed([second]);
      const withBoth = await backup();
      await restore(await putBack(before, true), anchor, NOW as never);
      const stale = asEarlier(await entryOf(d1.deletion), d2.confirmedSeq);
      const on = await putBack(withBoth);
      await restore(on, anchor, NOW as never);
      await withdrawn(d2, on);
      await execute(on, d1);
      const now = await backup(on);
      // Where the register has its confirmation, the log has the second's, its summary there.
      await anchor.putDeletion(TENANT, {
        ...stale,
        state: "executed",
        sources: listed([...stale.sources], [...d2.sources]) as never,
      });
      await refused(await putBack(now), d1.deletion);
    },
    LONG,
  );

  it(
    "the event at the log's seq for it is another deletion's: the entry stays as it is",
    async () => {
      const first = await said("lunch was 45");
      const withdrawnOne = await withdrawn(await confirmed([first]));
      const own = await confirmed([first]);
      await execute(live.store, own);
      const store = await putBack(await backup());
      // As a whole slot's tombstone lists a deletion the log has no confirmation of.
      await store.write((tx) =>
        tx.query("UPDATE deletions SET confirmed_seq = $2 WHERE id = $1", [
          own.deletion,
          withdrawnOne.confirmedSeq,
        ]),
      );
      const before = (await anchor.read(TENANT)).deletions;
      await restore(store);
      expect((await anchor.read(TENANT)).deletions).toEqual(before);
    },
    LONG,
  );

  it(
    "only some of its source data in the log, confirmed again over those: the log's confirmation is the same deletion",
    async () => {
      const early = await said("lunch was 45");
      const middle = await backup();
      const late = await said("lunch was 50");
      const own = await confirmed([early, late]);
      const withIt = await backup();
      const on = await putBack(middle);
      await restore(on, anchor, NOW as never);
      const partly = await entryOf(own.deletion);
      const partial = await backup(on);
      const high = await tailOf(on);
      await restore(await putBack(withIt), anchor, NOW as never);
      expect((await entryOf(own.deletion)).positions).toEqual(own.positions);
      await anchor.advanceHighWater(TENANT, high as never);
      const again = await putBack(partial);
      await restore(again, anchor, NOW as never);
      expect(await entryOf(own.deletion)).toEqual(partly);
      await quietOpen(again);
    },
    LONG,
  );
});

describe("deletions that share an operation's rows and no position on one", () => {
  const LONG = 120_000;
  /** The row a lunch was written to, and its `ver`. */
  const rowOfLunch = async (text: string) => {
    const r = (await query(live.store, ctx(), { table: "lunches" })) as unknown as {
      rows: { row: string; ver: string; values: { amount: string } }[];
    };
    const row = r.rows.find((x) => x.values.amount === text);
    if (row === undefined) throw new Error("no such lunch");
    return row;
  };
  /** One sentence that revokes the rows of `texts`; its source's ID. */
  const revokes = async (sentence: string, texts: readonly string[]) => {
    const rows = await Promise.all(texts.map(rowOfLunch));
    await write(live.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: sentence }],
      ops: rows.map((r) => ({ table: "lunches", intent: "revoke", row: r.row, ver: r.ver })),
    } as never);
    return sourceOf(sentence);
  };
  const sourceOf = (text: string) =>
    live.store.read(
      async (tx) =>
        (
          await tx.query<{ source_id: string }>(
            `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%${text}%`],
          )
        ).rows[0]?.source_id as string,
    );
  /** `sources` deleted in this order: confirmed all, then carried out all. */
  const deleteAll = async (sources: readonly string[]) => {
    const made: DeletionEntry[] = [];
    for (const s of sources) made.push(await confirmed([s]));
    for (const d of made)
      await executeDeletion(live.store, anchor, { tenant: TENANT, id: d.deletion, now: LATER });
  };
  const gone = async (store: TenantStore, texts: readonly string[]) => {
    for (const x of texts)
      expect(
        (
          await store.read((tx) =>
            tx.query("SELECT 1 FROM log_content WHERE strpos(body, $1) > 0 LIMIT 1", [x]),
          )
        ).rows,
      ).toEqual([]);
  };

  it.each(["the revoking sentence first", "the writing sentence first"])(
    "%s: a backup from before both is restored",
    async (which) => {
      const wrote = await said("lunch was 45");
      const revoked = await revokes("never mind that one", ["lunch was 45"]);
      const at = await backup();
      await deleteAll(which.startsWith("the revoking") ? [revoked, wrote] : [wrote, revoked]);
      const store = await putBack(at);
      const r = await restore(store);
      expect([...r.deletions.executed].sort()).toEqual(
        (await anchor.read(TENANT)).deletions.map((e) => e.deletion as string).sort(),
      );
      await gone(store, ["lunch was 45", "never mind"]);
      expect(await lunches(store)).toEqual([]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    LONG,
  );

  it.each([
    ["a correction", "correct", ["undone", "taken"]],
    ["a correction", "correct", ["taken", "undone"]],
    ["a correction", "correct", ["undone", "wrote"]],
    ["a revocation", "revoke", ["undone", "taken"]],
    ["a revocation", "revoke", ["taken", "undone"]],
    ["a revocation", "revoke", ["undone", "wrote"]],
  ] as const)(
    "%s undone (%s), the sentences deleted in the order %j: a backup from before both is restored",
    async (_, intent, order) => {
      const wrote = await said("lunch was 45");
      const row = await rowOfLunch("lunch was 45");
      const one = async (text: string, op: Record<string, unknown>) =>
        (await write(live.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text }],
          ops: [{ table: "lunches", row: row.row, ...op }],
        } as never)) as unknown as { seq: number; ops: { ver: string }[] };
      const second = await one("second thought", {
        intent,
        ver: row.ver,
        ...(intent === "correct" ? { set: { amount: "lunch was 50" } } : {}),
      });
      await one("undo that", { ver: second.ops[0]?.ver, revert: { undo: second.seq } });
      const by = {
        wrote,
        taken: await sourceOf("second thought"),
        undone: await sourceOf("undo that"),
      };
      const at = await backup();
      await deleteAll(order.map((x) => by[x]));
      const store = await putBack(at);
      await restore(store);
      await gone(
        store,
        order.map(
          (x) => ({ wrote: "lunch was 45", taken: "second thought", undone: "undo that" })[x],
        ),
      );
      await quietOpen(store);
      await replaysTheSame(store);
    },
    LONG,
  );

  it(
    "a sentence that revoked ten rows, its deletion pending, on each row one deletion withdrawn before another was carried out: restored by the groups of each row alone, the rows together being past the bound",
    async () => {
      // One more try for each row: past the bound (8) in one group.
      const ROWS = 10;
      const texts = Array.from({ length: ROWS }, (_, i) => `lunch was ${10 + i}`);
      const pairs: [string, string][] = [];
      for (const [i, text] of texts.entries()) {
        const wrote = await said(text);
        const row = await rowOfLunch(text);
        await write(live.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text: `rather ${30 + i}` }],
          ops: [
            {
              table: "lunches",
              intent: "correct",
              row: row.row,
              ver: row.ver,
              set: { amount: `rather ${30 + i}` },
            },
          ],
        } as never);
        pairs.push([wrote, await sourceOf(`rather ${30 + i}`)]);
      }
      const revoked = await revokes(
        "never mind any of them",
        texts.map((_, i) => `rather ${30 + i}`),
      );
      await confirmed([revoked]);
      const made: [DeletionEntry, DeletionEntry][] = [];
      for (const [a, b] of pairs) made.push([await confirmed([a]), await confirmed([b])]);
      const at = await backup();
      for (const [, b] of made) await withdrawn(b);
      for (const [a] of made)
        await executeDeletion(live.store, anchor, { tenant: TENANT, id: a.deletion, now: LATER });
      const store = await putBack(at);
      const r = await restore(store, anchor, NOW as never);
      expect(r.deletions.cancelled).toHaveLength(ROWS);
      expect(r.deletions.executed).toHaveLength(ROWS);
      await gone(store, texts);
      await quietOpen(store);
    },
    LONG,
  );

  it(
    "two sentences of one request, each for a row of its own, both deleted: a backup from before both is restored",
    async () => {
      const texts = ["lunch was 45", "dinner was 80"];
      await write(live.store, ctx(), {
        sv: 1,
        ops: texts.map((text) => ({
          table: "lunches",
          intent: "insert",
          set: { amount: text },
          evidence: [{ kind: "user_message", text }],
        })),
      } as never);
      const sources = await Promise.all(texts.map(sourceOf));
      expect(new Set(sources).size).toBe(2);
      const at = await backup();
      await deleteAll(sources);
      const store = await putBack(at);
      await restore(store);
      await gone(store, texts);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    LONG,
  );

  // Every write the restore makes to the tenant's database: before its first step, among them, its last.
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9])(
    "a sentence that revoked two rows, deleted before the two that wrote them, the restore stopped before its write %i and run again: done",
    async (nth) => {
      const texts = ["lunch was 45", "lunch was 12"];
      const wrote = [await said("lunch was 45"), await said("lunch was 12")];
      const revoked = await revokes("never mind both", texts);
      const at = await backup();
      await deleteAll([revoked, ...wrote]);
      const store = await putBack(at);
      let writes = 0;
      const stopping = new Proxy(store, {
        get(target, key) {
          if (key === "write")
            return async (...a: Parameters<TenantStore["write"]>) => {
              if (++writes === nth) throw new Error("stopped");
              return target.write(...a);
            };
          const v = Reflect.get(target, key) as unknown;
          return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      });
      await expect(restore(stopping)).rejects.toThrow("stopped");
      await restore(store);
      await gone(store, [...texts, "never mind"]);
      expect((await anchor.read(TENANT)).restoreInProgress).toBeUndefined();
      expect(await lunches(store)).toEqual([]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    LONG,
  );

  it(
    "a sentence that revoked two rows, deleted before the two that wrote them: restored",
    async () => {
      const wrote = [await said("lunch was 45"), await said("lunch was 12")];
      const revoked = await revokes("never mind both", ["lunch was 45", "lunch was 12"]);
      const at = await backup();
      await deleteAll([revoked, ...wrote]);
      const store = await putBack(at);
      await restore(store);
      await gone(store, ["lunch was 45", "lunch was 12", "never mind"]);
      await quietOpen(store);
    },
    LONG,
  );
});

describe("a seq given twice: the high water mark behind the log when a backup is put back", () => {
  const LONG = 120_000;
  const HOUR = 3_600_000;
  const at = (hours: number) => new Date(Date.parse(NOW) + hours * HOUR).toISOString() as never;
  /** A restore, then the due scan an opening runs. */
  const restoreAndOpen = async (store: TenantStore, now: typeof LATER = LATER) => {
    await restore(store, anchor, now);
    await quietOpen(store);
    await runDueDeletions(store, anchor, { tenant: TENANT, now });
  };
  const entryOf = async (id: string) =>
    (await anchor.read(TENANT)).deletions.find((e) => e.deletion === id) as DeletionEntry;
  const tailOf = async (store: TenantStore) => (await store.read((tx) => readTail(tx)))?.seq ?? 0;
  const seqOf = async (store: TenantStore, id: string) =>
    Number(
      (
        await store.read((tx) =>
          tx.query<{ seq: unknown }>("SELECT seq FROM sources WHERE source_id = $1", [id]),
        )
      ).rows[0]?.seq,
    );
  /** One write on `on` with these sentences as its evidence; their source IDs. */
  const saidOn = async (on: TenantStore, texts: readonly string[]) => {
    await write(on, ctx(), {
      sv: 1,
      evidence: texts.map((text) => ({ kind: "user_message" as const, text })),
      ops: [{ table: "lunches", intent: "insert", set: { amount: texts[0] as string } }],
    });
    return on.read(async (tx) => {
      const r = await tx.query<{ source_id: string; body: string }>(
        `SELECT s.source_id, c.body FROM sources s JOIN log_content c ON c.seq = s.seq
         WHERE c.path = 'text' AND c.body IS NOT NULL`,
      );
      return texts.map((text) => r.rows.find((x) => x.body.includes(text))?.source_id as string);
    });
  };
  /** Whether any block of `store`'s log still holds `text`: what the deletion is about. */
  const holds = async (store: TenantStore, text: string) =>
    (
      await store.read((tx) =>
        tx.query("SELECT 1 FROM log_content WHERE strpos(body, $1) > 0 LIMIT 1", [text]),
      )
    ).rows.length > 0;
  const withoutIds = (e: DeletionEntry): DeletionEntry => {
    const { sourceIds: _, places: __, ...rest } = e;
    return rest;
  };

  /**
   * A backup, a write of two sentences and a newer backup; after a crash the older one is restored,
   * and there a sentence with the `seq` of the newer backup's second is said, backed up and deleted.
   */
  async function olderThenNewer() {
    await said("lunch was 45");
    const older = await backup();
    const kept = await saidOn(live.store, ["lunch was 12", "with soup"]);
    const newer = await backup();
    const on = await putBack(older, true);
    await restore(on, anchor, NOW as never);
    const [other] = (await saidOn(on, ["lunch was 99"])) as [string];
    await saidOn(on, ["lunch was 80"]);
    const withOther = await backup(on);
    expect(withOther).not.toBe(newer);
    const d = await confirmed([other], on);
    expect(d.sources).toEqual([await seqOf(live.store, kept[1] as string)]);
    expect(d.sourceIds).toEqual([{ seq: d.sources[0], id: other }]);
    return { on, kept, newer, withOther, other, d };
  }

  it.each([
    ["not due yet", NOW as never, "pending_deletion", true],
    ["due", LATER, "removed", false],
  ])(
    "an older backup, then the newer one, the deletion %s: what the newer one has stays, and the deleted sentence is deleted where it is",
    async (_, now, state, text) => {
      const c = await olderThenNewer();
      const newer = await putBack(c.newer, true);
      await restoreAndOpen(newer, now);
      for (const k of c.kept) expect(await sourceState(newer, k)).toBe("present");
      expect([await holds(newer, "lunch was 12"), await holds(newer, "with soup")]).toEqual([
        true,
        true,
      ]);
      expect((await lunches(newer)).sort()).toEqual(["lunch was 12", "lunch was 45"]);
      // The register still names the sentence deleted, and not the one with its `seq`.
      const e = await entryOf(c.d.deletion);
      expect([e.sources, e.sourceIds]).toEqual([c.d.sources, c.d.sourceIds]);

      const again = await putBack(c.withOther, true);
      await restoreAndOpen(again, now);
      expect(await sourceState(again, c.other)).toBe(state);
      expect(await holds(again, "lunch was 99")).toBe(text);
      expect((await lunches(again)).sort()).toEqual(["lunch was 45", "lunch was 80"]);
      await replaysTheSame(again);
    },
    LONG,
  );

  it(
    "of two sentences deleted the log has one, and another's under the seq of the other: the one is deleted, the entry keeps both",
    async () => {
      const first = await said("lunch was 45");
      const older = await backup();
      const kept = await saidOn(live.store, ["lunch was 12", "with soup"]);
      const newer = await backup();
      const on = await putBack(older, true);
      await restore(on, anchor, NOW as never);
      const [other] = (await saidOn(on, ["lunch was 99"])) as [string];
      await saidOn(on, ["lunch was 80"]);
      const withOther = await backup(on);
      expect(withOther).not.toBe(newer);
      const d = await confirmed([first, other], on);
      const store = await putBack(newer, true);
      await restoreAndOpen(store);
      expect([await sourceState(store, first), await holds(store, "lunch was 45")]).toEqual([
        "removed",
        false,
      ]);
      for (const k of kept) expect(await sourceState(store, k)).toBe("present");
      expect(await lunches(store)).toEqual(["lunch was 12"]);
      const e = await entryOf(d.deletion);
      expect([e.state, e.sources, e.sourceIds]).toEqual(["executed", d.sources, d.sourceIds]);
      const both = await putBack(withOther, true);
      await restoreAndOpen(both);
      expect([await holds(both, "lunch was 45"), await holds(both, "lunch was 99")]).toEqual([
        false,
        false,
      ]);
    },
    LONG,
  );

  describe("a backup with a part of the deletion's source data and its confirmation of that part", () => {
    /**
     * As above: `first` and `other` deleted on one timeline, carried out on `newer`, which has `first`
     * and another sentence under the `seq` of `other`; a backup taken there after that. Then the other
     * timeline's backup restored: the register has its positions.
     */
    async function partly() {
      const first = await said("lunch was 45");
      const older = await backup();
      const kept = await saidOn(live.store, ["lunch was 12", "with soup"]);
      const newer = await backup();
      const on = await putBack(older, true);
      await restore(on, anchor, NOW as never);
      const [other] = (await saidOn(on, ["lunch was 99"])) as [string];
      await saidOn(on, ["lunch was 80"]);
      const withOther = await backup(on);
      const d = await confirmed([first, other], on);
      const told: unknown[] = [];
      const run = (store: TenantStore) =>
        restoreTenant({
          store,
          anchor,
          tenant: TENANT,
          now: LATER,
          onPositionsPassedOver: (x) => told.push(...x),
        });
      const store = await putBack(newer, true);
      await run(store);
      const pending = await backup(store);
      await quietOpen(store);
      await runDueDeletions(store, anchor, { tenant: TENANT, now: LATER });
      const made = await backup(store);
      expect(made).toBeGreaterThan(pending);
      await restoreAndOpen(await putBack(withOther, true));
      const at = await seqOf(live.store, first);
      return { first, kept, d, newer, pending, made, told, run, at };
    }
    /** A block of the restored log rewritten: a bad backup. */
    const rewrite = (store: TenantStore, seq: number, path: string, body: unknown) =>
      store.write(async (tx) => {
        const r = await tx.query(
          `UPDATE log_content SET body = $3, checksum = NULL, checksum_text = 'x', removed_by = NULL
            WHERE seq = $1 AND path = $2 RETURNING seq`,
          [seq, path, JSON.stringify(body)],
        );
        expect(r.rows).toHaveLength(1);
      });
    /** The confirmation the log has of `id`: its `seq` and its blocks. */
    const confirmationIn = (store: TenantStore, id: string) =>
      store.read(async (tx) => {
        const r = await tx.query<{ seq: unknown; path: string; body: string }>(
          `SELECT c.seq, c.path, c.body FROM log_content c JOIN deletions d ON d.confirmed_seq = c.seq
            WHERE d.id = $1 AND c.path IN ('target', 'positions')`,
          [id],
        );
        const of = (path: string) =>
          JSON.parse(r.rows.find((x) => x.path === path)?.body as string) as never;
        return {
          seq: Number(r.rows[0]?.seq),
          target: of("target") as { sources: number[] },
          positions: of("positions") as { seq: number; path: string }[],
        };
      });
    const refused = async (c: Awaited<ReturnType<typeof partly>>, store: TenantStore) => {
      const before = await anchor.read(TENANT);
      const told = c.told.length;
      const e = await c.run(store).catch((x: unknown) => x);
      expect(e).toMatchObject({
        code: "positions_not_cleared",
        deletions: [c.d.deletion],
        beforeWriting: true,
      });
      expect(await anchor.read(TENANT)).toEqual(before);
      // Refused: nothing was passed over in a restore made.
      expect(c.told).toHaveLength(told);
    };

    it.each([
      ["carried out there", "made", false, false],
      ["confirmed there, not carried out", "pending", false, false],
      ["not confirmed there", "newer", false, false],
      ["carried out there, an entry of an earlier release", "made", true, true],
      ["confirmed there, not carried out, an entry of an earlier release", "pending", true, true],
      // Its positions are worked out again from the log: nothing of the register's to pass over.
      ["not confirmed there, an entry of an earlier release", "newer", true, false],
    ] as const)(
      "is restored, %s: the register's places for the rest are another's there; one whose timeline is not known is passed over and told of",
      async (_, which, earlier, tells) => {
        const c = await partly();
        if (earlier) await anchor.putDeletion(TENANT, listOfUnknown(await entryOf(c.d.deletion)));
        const told = c.told.length;
        const back = await putBack(c[which], true);
        await c.run(back);
        await quietOpen(back);
        expect(await holds(back, "lunch was 45")).toBe(false);
        for (const k of c.kept) expect(await sourceState(back, k)).toBe("present");
        expect(await holds(back, "with soup")).toBe(true);
        expect(await lunches(back)).toEqual(["lunch was 12"]);
        expect(c.told.slice(told)).toEqual(
          tells ? [{ deletion: c.d.deletion, positions: expect.any(Number) }] : [],
        );
        expect(JSON.stringify(c.told)).not.toContain("lunch");
        await replaysTheSame(back);
      },
      LONG,
    );

    it(
      "is refused where a place its own confirmation lists holds content",
      async () => {
        const c = await partly();
        const back = await putBack(c.made, true);
        await rewrite(back, c.at, "text", "lunch was 45");
        await refused(c, back);
      },
      LONG,
    );

    it(
      "is refused where a place of the source data it has, which only the register lists, holds content",
      async () => {
        const c = await partly();
        const back = await putBack(c.made, true);
        const own = await confirmationIn(back, c.d.deletion);
        const left = own.positions.filter((p) => p.seq !== c.at);
        expect(left.length).toBeLessThan(own.positions.length);
        await rewrite(back, own.seq, "positions", left);
        await rewrite(back, c.at, "text", "lunch was 45");
        await refused(c, back);
      },
      LONG,
    );

    it(
      "is refused where a place in the write of the earliest source data, which only the register lists, holds content",
      async () => {
        const c = await partly();
        const back = await putBack(c.made, true);
        const own = await confirmationIn(back, c.d.deletion);
        const value = own.positions.find((p) => p.seq > c.at && p.path.startsWith("fields/"));
        if (value === undefined) throw new Error("no value of the write listed");
        await rewrite(
          back,
          own.seq,
          "positions",
          own.positions.filter((p) => p !== value),
        );
        await rewrite(back, value.seq, value.path, { value: "lunch was 45" });
        await refused(c, back);
      },
      LONG,
    );

    it(
      "is refused, all the register's places looked at, where its confirmation went by the seq alone and lists another's sentence, for an entry of an earlier release",
      async () => {
        const c = await partly();
        const back = await putBack(c.made, true);
        const own = await confirmationIn(back, c.d.deletion);
        expect(own.target.sources).toEqual([c.at]);
        await rewrite(back, own.seq, "target", { ...own.target, sources: [...c.d.sources] });
        await anchor.putDeletion(TENANT, listOfUnknown(await entryOf(c.d.deletion)));
        await refused(c, back);
      },
      LONG,
    );
  });

  it(
    "a deletion made again over a part of its source data, another's under the seq of the rest: either timeline's backup is restored",
    async () => {
      const early = await said("lunch was 45");
      const older = await backup();
      const late = await said("lunch was 50");
      const d = await confirmed([early, late]);
      const whole = await backup();
      const on = await putBack(older, true);
      await restore(on, anchor, NOW as never);
      await executeDeletion(on, anchor, { tenant: TENANT, id: d.deletion, now: LATER });
      const other = await saidOn(on, ["lunch was 99"]);
      const partial = await backup(on);
      // The other timeline's `seq`s as a release before 0.6.0 gave them: the rest's to this sentence.
      const seq = await seqOf(on, other[0] as string);
      const stored = await entryOf(d.deletion);
      const moved = (e: DeletionEntry): DeletionEntry => ({
        ...e,
        sources: [d.sources[0], seq] as never,
        sourceIds: [d.sourceIds?.[0], { seq, id: late }] as never,
      });
      await anchor.putDeletion(TENANT, moved(stored));
      const again = await putBack(partial, true);
      await restoreAndOpen(again);
      expect(await sourceState(again, other[0] as string)).toBe("present");
      expect(await holds(again, "lunch was 99")).toBe(true);
      expect((await entryOf(d.deletion)).sourceIds).toEqual(moved(stored).sourceIds);
      // And the first timeline's, by the entry as it was confirmed there.
      await anchor.putDeletion(TENANT, {
        ...stored,
        sources: d.sources,
        sourceIds: d.sourceIds as never,
      });
      const first = await putBack(whole, true);
      await restoreAndOpen(first);
      expect([await holds(first, "lunch was 45"), await holds(first, "lunch was 50")]).toEqual([
        false,
        false,
      ]);
    },
    LONG,
  );

  it.each([
    ["at once", 0, false],
    ["stopped after each register write and taken up again", 0, true],
    ["and a backup taken after it, restored", 1, false],
  ])(
    "two deletions, one of nothing the backup has, the backup restored twice after a crash: restored (%s)",
    async (_, later, stopped) => {
      const first = await said("lunch was 45");
      const before = await backup();
      const second = await said("lunch was 12");
      const gone = await confirmed([second]);
      const own = await confirmed([first]);
      await restore(await putBack(before, true), anchor, NOW as never);
      const again = async (of: number, crashed: boolean) => {
        for (let n = stopped ? 1 : 99; ; n++) {
          const kept = readFileSync(join(dir, "anchor.json"));
          const store = await putBack(of, crashed);
          let writes = 0;
          const stopping = new Proxy(anchor, {
            get(target, key) {
              const v = Reflect.get(target, key) as unknown;
              if (key === "putDeletion")
                return async (...x: Parameters<AnchorStore["putDeletion"]>) => {
                  await target.putDeletion(...x);
                  if (++writes === n) throw new Error("stopped after a register write");
                };
              return typeof v === "function" ? (v as (...y: unknown[]) => unknown).bind(target) : v;
            },
          });
          const e = await restore(store, stopping, NOW as never).then(
            () => undefined,
            (x: unknown) => x as Error,
          );
          if (e === undefined) return store;
          if (e.message !== "stopped after a register write") throw e;
          await restore(store, anchor, NOW as never);
          writeFileSync(join(dir, "anchor.json"), kept);
          anchor = openFileAnchorStore(join(dir, "anchor.json"));
        }
      };
      let store = await again(before, true);
      for (let i = 0; i < later; i++) store = await again(await backup(store), false);
      expect(await sourceState(store, first)).toBe("pending_deletion");
      expect((await entryOf(own.deletion)).state).toBe("pending");
      expect((await entryOf(gone.deletion)).absentAtRestore).toBeDefined();
      await quietOpen(store);
    },
    LONG,
  );

  it(
    "the restore numbers on from the largest seq the register names, also when stopped after writing smaller ones there and taken up on another backup",
    async () => {
      const first = await said("lunch was 45");
      const own = await confirmed([first]);
      const withIt = await backup();
      const e = await entryOf(own.deletion);
      // Another timeline's confirmation, further on.
      const far = (await tailOf(live.store)) + 50;
      await anchor.putDeletion(TENANT, { ...e, confirmedSeq: far as never });
      const stopping = new Proxy(anchor, {
        get(target, key) {
          const v = Reflect.get(target, key) as unknown;
          if (key === "endRestore") return () => Promise.reject(new Error("stopped"));
          return typeof v === "function" ? (v as (...y: unknown[]) => unknown).bind(target) : v;
        },
      });
      const store = await putBack(withIt, true);
      await expect(restore(store, stopping, NOW as never)).rejects.toThrow("stopped");
      expect((await entryOf(own.deletion)).confirmedSeq).toBe(own.confirmedSeq);
      const r = await restore(await putBack(withIt, true), anchor, NOW as never);
      expect(r.restoredSeq).toBeGreaterThan(far);
    },
    LONG,
  );

  it(
    "stopped before its last step and taken up on a newer backup, the one deletion carried out there and the other not confirmed: restored, and again",
    async () => {
      const first = await said("lunch was 45");
      const second = await said("lunch was 12");
      const older = await backup();
      const done = await confirmed([first]);
      await executeDeletion(live.store, anchor, { tenant: TENANT, id: done.deletion, now: LATER });
      const newer = await backup();
      const waiting = await confirmed([second]);
      const stopping = new Proxy(anchor, {
        get(target, key) {
          const v = Reflect.get(target, key) as unknown;
          if (key === "endRestore") return () => Promise.reject(new Error("stopped"));
          return typeof v === "function" ? (v as (...y: unknown[]) => unknown).bind(target) : v;
        },
      });
      await expect(restore(await putBack(older, true), stopping, NOW as never)).rejects.toThrow(
        "stopped",
      );
      // The register now has the places the stopped run gave.
      const last = Math.max(
        ...(await anchor.read(TENANT)).deletions.map((e) => Number(e.confirmedSeq)),
      );
      expect(last).toBeGreaterThan(newer);
      const store = await putBack(newer);
      const r = await restore(store, anchor, NOW as never);
      expect(r).toMatchObject({ resumed: true, deletions: { confirmed: [waiting.deletion] } });
      expect(r.restoredSeq).toBeGreaterThan(last);
      for (const on of [store, await putBack(await backup(store))]) {
        if (on !== store) await restore(on, anchor, NOW as never);
        await quietOpen(on);
        expect(await holds(on, "lunch was 45")).toBe(false);
        expect(await sourceState(on, second)).toBe("pending_deletion");
        expect((await entryOf(done.deletion)).state).toBe("executed");
        expect((await entryOf(waiting.deletion)).state).toBe("pending");
      }
    },
    LONG,
  );

  it(
    "the trial run numbers as the restore will: a place the register names is not taken by a confirmation it makes again",
    async () => {
      const first = await said("lunch was 45");
      const second = await said("lunch was 12");
      const own = await confirmed([first]);
      const withIt = await backup();
      const other = await confirmed([second]);
      // An entry the log's confirmation does not agree with: all its places are checked, one of them
      // where the second confirmation would fall right after the backup's end and the tombstone.
      const { sourceIds: _, places: __, ...old } = await entryOf(own.deletion);
      const after = { seq: withIt + 2, path: "summary" };
      await anchor.putDeletion(TENANT, {
        ...old,
        state: "executed",
        sources: [100_000 as never],
        positions: [...old.positions, after] as never,
      });
      const store = await putBack(withIt, true);
      const r = await restore(store, anchor, NOW as never);
      expect(r.deletions).toMatchObject({ executed: [own.deletion], confirmed: [other.deletion] });
      expect(await holds(store, "lunch was 45")).toBe(false);
      expect(await sourceState(store, second)).toBe("pending_deletion");
    },
    LONG,
  );

  describe("an entry without source IDs, as a release before 0.6.0 left it", () => {
    it.each([
      ["carried out", "executed", 0, 24 + 49],
      ["pending and overdue", "pending", 0, 24 + 49],
      ["pending, due later than 24 hours from now", "pending", 200, 200],
    ] as const)(
      "%s, the log without the deletion: pending with a grace period, hidden, not erased; withdrawn it is back, left it is carried out",
      async (_, state, due, wantDue) => {
        const c = await olderThenNewer();
        const now = at(49);
        const old = { ...withoutIds(c.d), state, ...(due > 0 ? { dueAt: at(due) } : {}) };
        for (const end of ["withdrawn", "left"]) {
          await anchor.putDeletion(TENANT, old);
          const store = await putBack(c.newer, true);
          await restore(store, anchor, now);
          const [soup] = c.kept.slice(1) as [string];
          expect(await sourceState(store, soup)).toBe("pending_deletion");
          expect(await holds(store, "with soup")).toBe(true);
          const e = await entryOf(c.d.deletion);
          expect(e).toMatchObject({ state: "pending", dueAt: at(wantDue), sources: c.d.sources });
          // What a `seq` alone found is no proof: not taken for the entry's, on opening either.
          expect(Object.keys(e)).not.toContain("confirmedAtRestore");
          await quietOpen(store);
          expect((await entryOf(c.d.deletion)).sourceIds).toBeUndefined();
          if (end === "withdrawn") {
            await cancelDeletion(store, anchor, ctx(now), {
              id: c.d.deletion,
              request: { content: "cancel" },
            });
            expect(await sourceState(store, soup)).toBe("present");
            expect(await holds(store, "with soup")).toBe(true);
            // The deletion is cancelled as a whole: what it was of is back with a backup that has it.
            const other = await putBack(c.withOther, true);
            await restoreAndOpen(other, now);
            expect(await sourceState(other, c.other)).toBe("present");
            expect(await holds(other, "lunch was 99")).toBe(true);
          } else {
            const run = { tenant: TENANT, now: at(wantDue - 1) };
            expect((await runDueDeletions(store, anchor, run)).executed).toEqual([]);
            const after = { tenant: TENANT, now: at(wantDue + 1) };
            expect((await runDueDeletions(store, anchor, after)).executed).toHaveLength(1);
            expect(await holds(store, "with soup")).toBe(false);
          }
        }
      },
      LONG,
    );

    it(
      "stopped between the register and the log and taken up later: the due time first given stays",
      async () => {
        const c = await olderThenNewer();
        await anchor.putDeletion(TENANT, { ...withoutIds(c.d), state: "executed" });
        const store = await putBack(c.newer, true);
        let stop = true;
        const stopping = new Proxy(anchor, {
          get(target, key) {
            const v = Reflect.get(target, key) as unknown;
            if (key === "putDeletion")
              return async (...x: Parameters<AnchorStore["putDeletion"]>) => {
                await target.putDeletion(...x);
                if (stop) throw new Error("stopped");
              };
            return typeof v === "function" ? (v as (...y: unknown[]) => unknown).bind(target) : v;
          },
        });
        await expect(restore(store, stopping, at(49))).rejects.toThrow("stopped");
        stop = false;
        await restore(store, anchor, at(52));
        expect(await entryOf(c.d.deletion)).toMatchObject({ state: "pending", dueAt: at(73) });
      },
      LONG,
    );

    it(
      "gets them from the confirmation the user made, on opening and by a restore: then nothing of another's is touched",
      async () => {
        const c = await olderThenNewer();
        const withIt = await backup(c.on);
        await anchor.putDeletion(TENANT, withoutIds(c.d));
        await reconcileDeletionRegistry({ store: c.on, anchor, tenant: TENANT });
        expect(await entryOf(c.d.deletion)).toEqual(c.d);
        await anchor.putDeletion(TENANT, withoutIds(c.d));
        await restore(await putBack(withIt, true), anchor, NOW as never);
        expect(await entryOf(c.d.deletion)).toEqual(c.d);
        const newer = await putBack(c.newer, true);
        await restoreAndOpen(newer);
        for (const k of c.kept) expect(await sourceState(newer, k)).toBe("present");
      },
      LONG,
    );
  });

  describe("a good backup, the register's list of places being another timeline's: restored; refused where an earlier release left it not known whose the list is, with a way on", () => {
    const LONGER = 300_000;
    /** A person met, on `on`; what opened an item (a possible duplicate) names it. */
    const met = async (on: TenantStore, name: string, text: string) =>
      (await write(on, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text }],
        ops: [{ table: "people", intent: "insert", set: { name } }],
      })) as unknown as { pending?: { id: string }[] };
    const keep = async (on: TenantStore, r: { pending?: { id: string }[] }) => {
      const id = r.pending?.[0]?.id as string;
      const { item_ver } = (await pending(on, ctx(), { id })) as { item_ver: string };
      await resolve(on, ctx(), { id, decision: "keep", item_ver } as never);
    };
    const sourceSaying = (on: TenantStore, text: string) =>
      on.read(
        async (tx) =>
          (
            await tx.query<{ source_id: string }>(
              `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
               WHERE c.path = 'text' AND c.body LIKE $1`,
              [`%${text}%`],
            )
          ).rows[0]?.source_id as string,
      );

    const FAR = "2026-11-20T09:00:00.000Z" as never;
    const refusedAt = async (upto: number, now: typeof LATER) => {
      await expect(restore(await putBack(upto, true), anchor, now)).rejects.toMatchObject({
        code: "positions_not_cleared",
        beforeWriting: true,
      });
    };

    // Any other backup helps an entry of an earlier release: restoring it gives the entry a list whose
    // timeline is known.
    it.each([
      ["an entry of this release: at once", false, []],
      ["one of an earlier release, after the oldest with the source data", true, ["older"]],
      ["one of an earlier release, after one of the refused backup's timeline", true, ["first"]],
      ["one of an earlier release, after the last before the deletion", true, ["before"]],
      ["one of an earlier release, after one with the deletion in it", true, ["there"]],
    ] as const)(
      "all of the deletion's source data in the backup: restored, %s",
      async (_, earlier, via) => {
        await met(live.store, "Ana", "met Ana at the gym");
        await met(live.store, "Di", "met Di at the pool");
        await met(live.store, "Bo", "met Bo at the cafe");
        const bo = await met(live.store, "Bo", "met Bo again at the bar");
        const older = await backup();
        await keep(live.store, bo);
        await met(live.store, "Di", "met Di again at the park");
        const first = await backup();
        // The other timeline: the deleted row's later duplicate, under the seqs of "met Di again".
        const on = await putBack(older, true);
        await restore(on, anchor, NOW as never);
        await keep(on, await met(on, "Ana", "met Ana again at the shop"));
        const before = await backup(on);
        await confirmed([await sourceSaying(on, "met Ana at the gym")], on);
        await runDueDeletions(on, anchor, { tenant: TENANT, now: LATER });
        const there = await backup(on);
        const s = await putBack(first, true);
        await restore(s);
        const carriedOut = await backup(s);
        const taken = { older, first, before, there };
        expect(new Set([...Object.values(taken), carriedOut]).size).toBe(5);
        await restore(await putBack(there, true));
        if (earlier) {
          const [e] = (await anchor.read(TENANT)).deletions as [DeletionEntry];
          await anchor.putDeletion(TENANT, listOfUnknown(e));
          await refusedAt(carriedOut, LATER);
        }
        for (const one of via) await restore(await putBack(taken[one], true));
        const store = await putBack(carriedOut, true);
        await restore(store);
        expect(await holds(store, "met Ana at the gym")).toBe(false);
        expect(await holds(store, "met Di again at the park")).toBe(true);
        await replaysTheSame(store);
      },
      LONGER,
    );

    /**
     * Two sentences deleted on the first timeline; the entry, as a release before 0.6.0 left it
     * without IDs, made again by the `seq` alone over another timeline's write of two sentences: its
     * list is that one's, with the head of that write, where the first timeline has another operation.
     */
    async function listByTheSeqAlone() {
      await met(live.store, "Bo", "met Bo at the cafe");
      const bo = await met(live.store, "Bo", "met Bo again at the bar");
      await met(live.store, "Di", "met Di at the pool");
      const di = await met(live.store, "Di", "met Di again at the park");
      const older = await backup();
      await keep(live.store, bo);
      await keep(live.store, di);
      const a = await said("lunch was 45");
      const withFirst = await backup();
      const b = await said("lunch was 50");
      const withBoth = await backup();
      const on = await putBack(older, true);
      await restore(on, anchor, NOW as never);
      await saidOn(on, ["a note", "lunch was 99"]);
      await saidOn(on, ["later on"]);
      await saidOn(on, ["later still"]);
      const other = await backup(on);
      const d = await confirmed([a, b]);
      await runDueDeletions(live.store, anchor, { tenant: TENANT, now: LATER });
      const confirmedThere = await backup();
      const own = await entryOf(d.deletion);
      let s = await putBack(withFirst, true);
      await restore(s);
      const part = await backup(s);
      expect(new Set([older, withFirst, withBoth, other, confirmedThere, part]).size).toBe(6);
      s = await putBack(confirmedThere, true);
      await restore(s);
      await anchor.putDeletion(TENANT, withoutIds(await entryOf(d.deletion)));
      s = await putBack(other, true);
      await restore(s);
      await runDueDeletions(s, anchor, { tenant: TENANT, now: FAR });
      const wrong = await entryOf(d.deletion);
      expect(wrong).toMatchObject({ state: "executed" });
      expect(wrong.sourceIds).toBeUndefined();
      expect(Math.min(...wrong.positions.map((p) => p.seq))).toBeLessThan(
        Math.min(...own.positions.map((p) => p.seq)),
      );
      return { withBoth, confirmedThere, part, own, wrong };
    }
    it.each([
      ["without IDs, the backup with the user's confirmation", "confirmedThere"],
      [
        "with its IDs beside another timeline's places, a backup with a part of the source data",
        "part",
      ],
    ] as const)(
      "an entry of a release before 0.6.0, %s: restored; where a release before 0.7.0 made its list, after the oldest one with all the source data",
      async (_, which) => {
        const c = await listByTheSeqAlone();
        const wrong =
          which === "part" ? { ...c.wrong, sourceIds: c.own.sourceIds as never } : c.wrong;
        await anchor.putDeletion(TENANT, wrong);
        const now = await putBack(c[which], true);
        await restore(now, anchor, FAR);
        expect(await holds(now, "lunch was 45")).toBe(false);
        await replaysTheSame(now);
        await anchor.putDeletion(TENANT, listOfUnknown(wrong));
        await refusedAt(c[which], FAR);
        await restore(await putBack(c.withBoth, true), anchor, FAR);
        const store = await putBack(c[which], true);
        await restore(store, anchor, FAR);
        expect(await holds(store, "lunch was 45")).toBe(false);
        expect(await entryOf(c.own.deletion)).toMatchObject({ state: "executed" });
        await replaysTheSame(store);
      },
      LONGER,
    );
  });

  it(
    "a good backup refused over two deletions, no backup with what both deleted and neither of them: done for each in turn from the earliest, the refusal names what is left",
    async () => {
      const deleted = async (text: string) => {
        const source = await said(text);
        const before = await backup();
        const d = await confirmed([source]);
        await runDueDeletions(live.store, anchor, { tenant: TENANT, now: LATER });
        return { before, id: d.deletion as string };
      };
      const kept = await said("lunch was 12");
      const both = [await deleted("lunch was 45"), await deleted("lunch was 50")];
      await said("lunch was 80");
      const done = await backup();
      // In each entry a place of another timeline's list, which is the kept sentence's here.
      const place = { seq: await seqOf(live.store, kept), path: "text" };
      for (const { id } of both) {
        const e = await entryOf(id);
        await anchor.putDeletion(TENANT, {
          ...listOfUnknown(e),
          confirmedSeq: 100 as never,
          positions: [...e.positions, place] as never,
        });
      }
      const refusedOver = (upto: number) =>
        putBack(upto)
          .then((store) => restore(store))
          .then(
            () => [],
            (x: RestoreError) => {
              expect(x.code).toBe("positions_not_cleared");
              return [...x.deletions].sort();
            },
          );
      const [first, second] = both as [(typeof both)[number], (typeof both)[number]];
      expect(await refusedOver(done)).toEqual([first.id, second.id].sort());
      // The second one's has the first deletion in it, refused there as well.
      expect(await refusedOver(second.before)).toEqual([first.id]);
      await restore(await putBack(first.before));
      expect(await refusedOver(done)).toEqual([second.id]);
      await restore(await putBack(second.before));
      const store = await putBack(done);
      await restore(store);
      for (const text of ["lunch was 45", "lunch was 50"])
        expect(await holds(store, text)).toBe(false);
      expect(await holds(store, "lunch was 12")).toBe(true);
    },
    LONG,
  );

  it(
    "each step of a deletion advances the high water mark to the log's end; a failure is told and changes nothing else",
    async () => {
      const high = async () => (await anchor.read(TENANT)).highWater;
      const source = await said("lunch was 45");
      const d = await confirmed([source]);
      expect(await high()).toBe(await tailOf(live.store));
      await withdrawn(d);
      expect(await high()).toBe(await tailOf(live.store));
      const again = await confirmed([source]);
      const failing = new Proxy(anchor, {
        get(target, key) {
          const v = Reflect.get(target, key) as unknown;
          if (key === "advanceHighWater") return () => Promise.reject(new Error("not reached"));
          return typeof v === "function" ? (v as (...y: unknown[]) => unknown).bind(target) : v;
        },
      });
      const before = await high();
      const r = await runDueDeletions(live.store, failing, { tenant: TENANT, now: LATER });
      expect(r.executed.map((x) => x.id)).toEqual([again.deletion]);
      expect(r.highWaterError).toMatchObject({ message: "not reached" });
      expect([await high(), (await entryOf(again.deletion)).state]).toEqual([before, "executed"]);
    },
    LONG,
  );

  it(
    "at a storage format before 8 the register gets no source IDs, which the release before cannot read",
    async () => {
      const source = await said("lunch was 45");
      const seq = (await seqOf(live.store, source)) as never;
      expect(await live.store.read((tx) => sourceIdsOf(tx, [seq]))).toEqual({
        sourceIds: [{ seq, id: source }],
      });
      // In one transaction, put back before it commits: a store refuses to begin one at another format.
      const format = (tx: Tx, n: string) =>
        tx.query("UPDATE meta SET value = $1 WHERE key = 'storage_format'", [n]);
      const at7 = await live.store.write(async (tx) => {
        await format(tx, "7");
        const got = await sourceIdsOf(tx, [seq]);
        await format(tx, String(STORAGE_FORMAT_VERSION));
        return got;
      });
      expect(at7).toEqual({});
    },
    LONG,
  );

  describe("the events a register entry's places are in", () => {
    /** The register, with each entry it is given to put. */
    const noting = () => {
      const puts: DeletionEntry[] = [];
      const over = new Proxy(anchor, {
        get(target, key) {
          const v = Reflect.get(target, key) as unknown;
          if (key === "putDeletion")
            return (...x: Parameters<AnchorStore["putDeletion"]>) => {
              puts.push(x[1]);
              return target.putDeletion(...x);
            };
          return typeof v === "function" ? (v as (...y: unknown[]) => unknown).bind(target) : v;
        },
      });
      return { puts, over };
    };
    const open = (over: AnchorStore, store: TenantStore = live.store) =>
      reconcileDeletionRegistry({ store, anchor: over, tenant: TENANT });

    it(
      "are given as it is confirmed: each of the list but the confirmation, with its header's hash",
      async () => {
        const d = await confirmed([await said("lunch was 45")]);
        const hashes = await live.store.read((tx) =>
          tx.query<{ seq: unknown; hash: string }>(
            "SELECT seq, encode(header_hash, 'hex') AS hash FROM log_events ORDER BY seq",
          ),
        );
        const seqs = new Set(d.positions.map((p) => p.seq).filter((x) => x !== d.confirmedSeq));
        expect(seqs.size).toBeGreaterThan(0);
        expect(d.places).toEqual(
          hashes.rows
            .filter((x) => seqs.has(Number(x.seq) as never))
            .map((x) => ({
              seq: Number(x.seq),
              hash: x.hash,
              paths: d.positions
                .filter((p) => p.seq === Number(x.seq))
                .map((p) => p.path)
                .sort(),
            })),
        );
      },
      LONG,
    );

    it.each(["pending", "executed", "cancelled"] as const)(
      "an entry of an earlier release gets them on opening, once: %s",
      async (state) => {
        const d = await confirmed([await said("lunch was 45")]);
        if (state === "executed")
          await executeDeletion(live.store, anchor, { tenant: TENANT, id: d.deletion, now: LATER });
        if (state === "cancelled") await withdrawn(d);
        await anchor.putDeletion(TENANT, listOfUnknown(await entryOf(d.deletion)));
        const { puts, over } = noting();
        await Promise.all([open(over), open(over)]);
        expect(await entryOf(d.deletion)).toEqual({ ...d, state });
        expect(puts).toHaveLength(1);
      },
      LONG,
    );

    it.runIf(TEST_BACKEND === "postgres")(
      "two processes opening at once: written by the first, found there by the second",
      async () => {
        const d = await confirmed([await said("lunch was 45")]);
        await anchor.putDeletion(TENANT, listOfUnknown(d));
        const { puts, over } = noting();
        const second = await secondConnection(live.dir);
        let waiting: Promise<unknown> | undefined;
        try {
          await second.write(async (tx) => {
            await tx.query(WRITE_LOCK_SQL);
            let done = false;
            waiting = open(over).then(() => {
              done = true;
            });
            await new Promise((r) => setTimeout(r, 300));
            // It waits for the lock before it reads the register.
            expect([done, puts.length]).toEqual([false, 0]);
            await open(over, { write: (fn: (t: Tx) => unknown) => fn(tx) } as never);
            expect(puts).toHaveLength(1);
          });
          await waiting;
        } finally {
          await second.close();
        }
        expect(puts).toHaveLength(1);
        expect(await entryOf(d.deletion)).toEqual(d);
      },
      LONG,
    );

    it.each([
      ["at another seq", (e: DeletionEntry) => ({ confirmedSeq: (e.confirmedSeq + 1) as never })],
      [
        "with another list",
        (e: DeletionEntry) => ({
          positions: [...e.positions, { seq: e.confirmedSeq, path: "zz" }] as never,
        }),
      ],
    ])(
      "an entry of an earlier release whose confirmation is not the log's stays without: %s",
      async (_, patch) => {
        const d = await confirmed([await said("lunch was 45")]);
        const other = { ...listOfUnknown(d), ...patch(d) };
        await anchor.putDeletion(TENANT, other);
        const { puts, over } = noting();
        await open(over);
        expect(puts).toEqual([]);
        expect(await entryOf(d.deletion)).toEqual(other);
      },
      LONG,
    );

    it(
      "of two timelines restored in turn: both stay, the entry no longer after the first of each",
      async () => {
        const first = await said("lunch was 45");
        const older = await backup();
        const kept = await said("lunch was 12");
        const also = await said("lunch was 50");
        const d = await confirmed([first, also]);
        const one = await backup();
        const on = await putBack(older, true);
        await restore(on, anchor, NOW as never);
        await saidOn(on, ["lunch was 80", "with soup"]);
        const two = await backup(on);
        expect(two).not.toBe(one);
        const sizes: number[] = [];
        for (const upto of [one, two, one, two, one, two]) {
          const store = await putBack(upto, true);
          await restoreAndOpen(store);
          expect(await holds(store, "lunch was 45")).toBe(false);
          expect(await holds(store, upto === one ? "lunch was 12" : "with soup")).toBe(true);
          if (upto === one) expect(await sourceState(store, kept)).toBe("present");
          const { places } = await entryOf(d.deletion);
          expect(places).toEqual(expect.arrayContaining([...(d.places ?? [])]));
          sizes.push(places?.length as number);
        }
        expect(new Set(sizes.slice(1)).size).toBe(1);
        // The second one's with its own confirmation, after the first's: taken from the log, beside them.
        const withOwn = await backup(put.store);
        await restoreAndOpen(await putBack(one, true));
        const all = await entryOf(d.deletion);
        await restoreAndOpen(await putBack(withOwn, true));
        const last = await entryOf(d.deletion);
        expect(last.confirmedSeq).not.toBe(all.confirmedSeq);
        expect(last.places).toEqual(all.places);
      },
      LONG,
    );

    it(
      "after two timelines' restores, a place of the backup's own still holding content: refused",
      async () => {
        const first = await said("lunch was 45");
        const older = await backup();
        const d = await confirmed([first]);
        await executeDeletion(live.store, anchor, { tenant: TENANT, id: d.deletion, now: LATER });
        const done = await backup();
        const on = await putBack(older, true);
        await restore(on);
        await saidOn(on, ["lunch was 80"]);
        const other = await backup(on);
        await restore(await putBack(done, true));
        await restore(await putBack(other, true));
        const store = await putBack(done, true);
        const seq = await seqOf(store, first);
        // The content there, and the confirmation that lists it not: only the register tells.
        await store.write(async (tx) => {
          await tx.query(
            "UPDATE log_content SET body = $2, checksum_text = 'x', removed_by = NULL WHERE seq = $1 AND path = 'text'",
            [seq, JSON.stringify("lunch was 45")],
          );
          await tx.query(
            `UPDATE log_content SET body = $2, checksum = NULL, checksum_text = 'x'
              WHERE seq = $1 AND path = 'positions'`,
            [d.confirmedSeq, JSON.stringify(d.positions.filter((p) => p.seq !== seq))],
          );
        });
        await expect(restore(store)).rejects.toMatchObject({
          code: "positions_not_cleared",
          deletions: [d.deletion],
          beforeWriting: true,
        });
      },
      LONG,
    );

    it(
      "a place two timelines share, listed by the first's entry only: refused; after the last backup before the deletion restored, not the oldest, as the refusal says",
      async () => {
        const first = await said("lunch was 45");
        const older = await backup();
        const kept = await said("lunch was 12");
        const mid = await backup();
        const d = await confirmed([first]);
        await executeDeletion(live.store, anchor, { tenant: TENANT, id: d.deletion, now: LATER });
        const own = await entryOf(d.deletion);
        const on = await putBack(mid, true);
        await restore(on);
        await saidOn(on, ["lunch was 80"]);
        const b = await backup(on);
        const place = { seq: await seqOf(on, kept), path: "text" };
        await anchor.putDeletion(TENANT, await listingToo(own, on, place));
        const refusedThere = async () =>
          expect(restore(await putBack(b, true))).rejects.toMatchObject({
            code: "positions_not_cleared",
            beforeWriting: true,
          });
        await refusedThere();
        await restoreAndOpen(await putBack(older, true));
        await refusedThere();
        const told: unknown[] = [];
        await restoreTenant({
          store: await putBack(mid, true),
          anchor,
          tenant: TENANT,
          now: LATER,
          onPositionsLeftOut: (x) => told.push(x),
        });
        expect(told).toEqual([{ deletion: d.deletion, positions: 1 }]);
        const store = await putBack(b, true);
        await restoreAndOpen(store);
        expect(await holds(store, "lunch was 45")).toBe(false);
        expect(await sourceState(store, kept)).toBe("present");
        await replaysTheSame(store);
      },
      LONG,
    );

    it(
      "are not written at a storage format before 9, which the release before cannot read",
      async () => {
        const seq = (await seqOf(live.store, await said("lunch was 45"))) as never;
        const list = [{ seq, path: "text" }];
        const got = await live.store.write(async (tx) => {
          const now = await placesWith(tx, list, seq + 1);
          // Put back before it commits: a store refuses to begin a transaction at another format.
          const format = (n: string) =>
            tx.query("UPDATE meta SET value = $1 WHERE key = 'storage_format'", [n]);
          await format("8");
          const at8 = await placesWith(tx, list, seq + 1);
          await format(String(STORAGE_FORMAT_VERSION));
          return { now, at8 };
        });
        expect(got).toEqual({
          now: {
            places: [{ seq, hash: expect.stringMatching(/^[0-9a-f]{64}$/), paths: ["text"] }],
          },
          at8: {},
        });
      },
      LONG,
    );
  });
});

describe("the groups by which an order is searched, where the register's lists are of several timelines", () => {
  const LONG = 300_000;
  const sourceOf = (on: TenantStore, text: string) =>
    on.read(
      async (tx) =>
        (
          await tx.query<{ source_id: string }>(
            `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%${text}%`],
          )
        ).rows[0]?.source_id as string,
    );
  /** The lunch of `amount`, as an op names it. */
  const rowAt = async (amount: string) => {
    const r = (await query(live.store, ctx(), { table: "lunches" })) as unknown as {
      rows: { row: string; ver: string; values: { amount: string } }[];
    };
    const row = r.rows.find((x) => x.values.amount === amount);
    return { table: "lunches", row: row?.row, ver: row?.ver };
  };
  /** The lunch `from` corrected on the live tenant; its sentence's source. */
  const corrected = async (from: string, to: string) => {
    await write(live.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: to }],
      ops: [{ ...(await rowAt(from)), intent: "correct", set: { amount: to } }],
    } as never);
    return sourceOf(live.store, to);
  };
  /** One sentence that writes a lunch for each of `texts`; its source. */
  const saidAtOnce = async (on: TenantStore, sentence: string, texts: readonly string[]) => {
    await write(on, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: sentence }],
      ops: texts.map((amount) => ({ table: "lunches", intent: "insert", set: { amount } })),
    } as never);
    return sourceOf(on, sentence);
  };
  const upTo = async (on: TenantStore) =>
    anchor.advanceHighWater(TENANT, ((await on.read((tx) => readTail(tx)))?.seq ?? 0) as never);
  const range = (n: number) => Array.from({ length: n }, (_, i) => i);

  it(
    "rows ordered each by itself stay apart, where one write a deletion lists on another timeline wrote them all",
    async () => {
      const before = await said("breakfast was 1");
      const older = await backup();
      // Nine rows need a try each: more than the bound, were they one group.
      const texts = range(9).map((i) => `lunch was ${10 + i}`);
      const wrote = await saidAtOnce(live.store, "the lunches of the week", texts);
      const pairs: [string, string][] = [];
      for (const [i, x] of texts.entries())
        pairs.push([
          await corrected(x, `rather ${30 + i}`),
          await corrected(`rather ${30 + i}`, `finally ${60 + i}`),
        ]);
      const later: DeletionEntry[] = [];
      for (const [a, b] of pairs) {
        await confirmed([a]);
        later.push(await confirmed([b]));
      }
      const at = await backup();
      for (const d of later) await withdrawn(d);
      const all = await confirmed([before, wrote]);
      const on = await putBack(older);
      await restore(on, anchor, NOW as never);
      await withdrawn(all, on);
      await upTo(on);
      const store = await putBack(at);
      await restore(store);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    LONG,
  );

  it(
    "a list made on another timeline joins no rows by the numbers its events have there",
    async () => {
      await said("breakfast was 1");
      const older = await backup();
      const pairs: [string, string][] = [];
      for (const i of range(10)) {
        const first = await said(`lunch was ${10 + i}`);
        pairs.push([first, await corrected(`lunch was ${10 + i}`, `rather ${30 + i}`)]);
      }
      const end = await backup();
      const on = await putBack(older, true);
      await restore(on, anchor, NOW as never);
      const many = await saidAtOnce(
        on,
        "a month of dinners",
        range(80).map((i) => `dinner was ${100 + i}`),
      );
      const other = await confirmed([many], on);
      // Its numbers there are those of the ten rows' events here.
      expect(other.positions.some((p) => p.seq < end)).toBe(true);
      await withdrawn(other, on);
      await upTo(on);
      const back = await putBack(end);
      await restore(back, anchor, NOW as never);
      const made: [DeletionEntry, DeletionEntry][] = [];
      for (const [a, b] of pairs)
        made.push([await confirmed([a], back), await confirmed([b], back)]);
      const at = await backup(back);
      for (const [, b] of made) await withdrawn(b, back);
      for (const [a] of made)
        await executeDeletion(back, anchor, { tenant: TENANT, id: a.deletion, now: LATER });
      await upTo(back);
      const store = await putBack(at);
      await restore(store);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    LONG,
  );

  it(
    "a write and its correction, in two deletions, both carried out, one of them again on a backup without the two",
    async () => {
      const before = await said("breakfast was 1");
      const older = await backup();
      const wrote = await said("lunch was 45");
      const second = await corrected("lunch was 45", "rather 50");
      const at = await backup();
      const first = await confirmed([before, wrote]);
      await confirmed([second]);
      const on = await putBack(older);
      await restore(on);
      await executeDeletion(on, anchor, { tenant: TENANT, id: first.deletion, now: LATER });
      await upTo(on);
      const store = await putBack(at);
      await restore(store);
      expect(await lunches(store)).toEqual([]);
      await quietOpen(store);
      await replaysTheSame(store);
    },
    LONG,
  );

  describe("a write cites a sentence again, after the only confirmation of its deletion was made without that write", () => {
    /** A row written by citing `source` again, with no sentence of its own. */
    const citingAgain = async (source: string, amount: string) => {
      await write(live.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "source_ref", id: source }],
        ops: [{ table: "lunches", intent: "insert", set: { amount } }],
      } as never);
    };
    /** The deletion of `before` confirmed, and `then`, on the backup that ended at `older`. */
    const onOlder = async (older: number, before: string, then: "executed" | "pending") => {
      const on = await putBack(older);
      await restore(on, anchor, NOW as never);
      const x = await confirmed([before], on);
      if (then === "executed")
        await executeDeletion(on, anchor, { tenant: TENANT, id: x.deletion, now: LATER });
      await upTo(on);
      return x;
    };
    /** Two sentences: a row citing the first again, corrected by the second, whose deletion waits. */
    const met = async (then: "executed" | "pending") => {
      const before = await said("breakfast was 1");
      const older = await backup();
      await citingAgain(before, "lunch was 1");
      const second = await corrected("lunch was 1", "rather 50");
      const at = await backup();
      const d = await confirmed([second]);
      const x = await onOlder(older, before, then);
      return { at, d, x };
    };
    /** The register's entries as they end: without the numbers the restore's own events got. */
    const states = async () =>
      (await anchor.read(TENANT)).deletions.map((e) => ({ id: e.deletion, state: e.state }));

    it.each(["executed", "pending"] as const)(
      "the one of that sentence %s there: ordered with the one that meets it on the row",
      async (then) => {
        const { at } = await met(then);
        const store = await putBack(at);
        await restore(store);
        expect(await lunches(store)).toEqual([]);
        await quietOpen(store);
        await replaysTheSame(store);
      },
      LONG,
    );

    it(
      "cited by an op that changes nothing, in one request with a write of another row: ordered with the one that meets that row",
      async () => {
        const before = await said("breakfast was 1");
        await said("tea was 2");
        const other = await said("lunch was 1");
        const older = await backup();
        // The first op has no base write: what it cites is in the head alone.
        await write(live.store, ctx(), {
          sv: 1,
          ops: [
            {
              ...(await rowAt("tea was 2")),
              intent: "update",
              set: { amount: "tea was 2" },
              evidence: [{ kind: "source_ref", id: before }],
            },
            {
              ...(await rowAt("lunch was 1")),
              intent: "correct",
              set: { amount: "rather 50" },
              evidence: [{ kind: "user_message", text: "rather fifty" }],
            },
          ],
        } as never);
        const at = await backup();
        const on = await putBack(older);
        await restore(on, anchor, NOW as never);
        for (const d of [await confirmed([before], on), await confirmed([other], on)])
          await executeDeletion(on, anchor, { tenant: TENANT, id: d.deletion, now: LATER });
        await upTo(on);
        const store = await putBack(at);
        await restore(store);
        expect((await lunches(store)).map((x) => JSON.stringify(x)).join()).not.toContain(
          "lunch was 1",
        );
        expect((await states()).map((x) => x.state)).toEqual(["executed", "executed"]);
        await quietOpen(store);
        await replaysTheSame(store);
      },
      LONG,
    );

    it(
      "stopped at each write of the register and of the log: run again, it ends as one not stopped",
      async () => {
        const { at } = await met("executed");
        const file = join(dir, "anchor.json");
        const whole = await putBack(at);
        const before = readFileSync(file);
        await restore(whole);
        const ended = await states();
        const stopAt = (what: "register" | "log", store: TenantStore, nth: number) => {
          let n = 0;
          const method = what === "register" ? "putDeletion" : "write";
          const stops = <O extends object>(on: O): O =>
            new Proxy(on, {
              get(target, p) {
                const fn = Reflect.get(target, p);
                if (typeof fn !== "function") return fn;
                return async (...args: unknown[]) => {
                  const r = await fn.apply(target, args);
                  if (p === method && ++n === nth) throw new Error("stopped here");
                  return r;
                };
              },
            });
          return {
            reached: () => n >= nth,
            run: () =>
              what === "register" ? restore(store, stops(anchor)) : restore(stops(store), anchor),
          };
        };
        for (const what of ["register", "log"] as const) {
          let stops = 0;
          for (let nth = 1; ; nth++) {
            writeFileSync(file, before);
            anchor = openFileAnchorStore(file);
            const store = await putBack(at);
            const s = stopAt(what, store, nth);
            const stopped = await s.run().then(
              () => false,
              (e: unknown) => {
                if (!s.reached()) throw e;
                return true;
              },
            );
            if (!stopped) break;
            stops++;
            await restore(store);
            expect(await states(), `${what} ${nth}`).toEqual(ended);
            expect(await lunches(store), `${what} ${nth}`).toEqual([]);
            await quietOpen(store);
            await replaysTheSame(store);
          }
          expect(stops, what).toBeGreaterThan(1);
        }
      },
      LONG,
    );

    it(
      "no order there is: tried in the group it makes, refused, and nothing is changed",
      async () => {
        const before = await said("breakfast was 1");
        const older = await backup();
        const met = (evidence: readonly object[]) =>
          write(live.store, ctx(), {
            sv: 1,
            evidence,
            ops: [{ table: "people", intent: "insert", set: { name: "Ana" } }],
          } as never) as unknown as Promise<{ pending?: { type: string }[] }>;
        await citingAgain(before, "lunch was 1");
        const second = await corrected("lunch was 1", "rather 50");
        await met([{ kind: "user_message", text: "met Ana at the gym" }]);
        // An item open on a row of the sentence cited again: its deletion is refused in any order.
        const flagged = await met([{ kind: "source_ref", id: before }]);
        expect(flagged.pending?.[0]?.type).toBe("flagged");
        const d = await confirmed([second]);
        const at = await backup();
        // Withdrawn after the backup: a step that can come before the one refused or after it.
        await withdrawn(d);
        const x = await onOlder(older, before, "executed");
        const store = await putBack(at);
        const end = (await store.read((tx) => readTail(tx)))?.seq;
        const registered = await anchor.read(TENANT);
        const e = await restore(store).catch((x: unknown) => x);
        expect(e).toBeInstanceOf(RestoreError);
        expect(e).toMatchObject({
          code: "deletion_again_not_implemented",
          kind: "pending_items_touched",
          search: { bound: false },
        });
        // In groups of their own, neither has an order but the register's.
        expect((e as RestoreError).search?.tried).toBeGreaterThan(0);
        expect((e as RestoreError).deletions).toContain(x.deletion);
        expect((await store.read((tx) => readTail(tx)))?.seq).toBe(end);
        expect(await anchor.read(TENANT)).toEqual(registered);
      },
      LONG,
    );
  });
});

it(
  "the register not to be read once the restore is done: it stands, and what would be told of it is not known",
  async () => {
    await said("breakfast was 1");
    const at = await backup();
    const failing = (from: number) => {
      let reads = 0;
      const on = new Proxy(anchor, {
        get(target, p) {
          const fn = Reflect.get(target, p);
          if (typeof fn !== "function") return fn;
          return async (...args: unknown[]) => {
            if (p === "read" && ++reads >= from) throw new Error("the register cannot be read");
            return fn.apply(target, args);
          };
        },
      });
      return { on, reads: () => reads };
    };
    const counted = failing(Number.POSITIVE_INFINITY);
    expect((await restore(await putBack(at), counted.on)).clearingsAbsent).toBe(0);
    // The last read is of a restore that is done.
    const store = await putBack(at);
    const r = await restore(store, failing(counted.reads()).on);
    expect(r).toMatchObject({ clearingsAbsent: "failed", leftBlocks: 0 });
    expect((await anchor.read(TENANT)).restoreInProgress).toBeUndefined();
    await quietOpen(store);
  },
  T,
);

describe("no deletion a person made is taken for a clearing of what earlier versions left", () => {
  const taken = async () => [...clearingsAmong((await anchor.read(TENANT)).deletions)];
  const carriedOut = async (entry: DeletionEntry, on: TenantStore = live.store) => {
    await executeDeletion(on, anchor, { tenant: TENANT, id: entry.deletion, now: LATER });
  };

  it(
    "one source, several in one deletion, one withdrawn and deleted again: carried out, and made again by restores of every backup",
    async () => {
      const taker: number[] = [await backup()];
      const a = await said("lunch was 45");
      const b = await said("lunch was 50");
      const c = await said("lunch was 55");
      const d = await said("lunch was 60");
      taker.push(await backup());
      await carriedOut(await confirmed([a]));
      taker.push(await backup());
      await carriedOut(await confirmed([b, c]));
      await withdrawn(await confirmed([d]));
      taker.push(await backup());
      await carriedOut(await confirmed([d]));
      taker.push(await backup());
      expect((await anchor.read(TENANT)).deletions).toHaveLength(4);
      expect(await taken()).toEqual([]);
      for (const upto of [...taker, ...taker.toReversed()]) {
        const r = await restore(await putBack(upto));
        expect(r.clearingsAbsent).toBe(0);
        expect(await taken()).toEqual([]);
      }
    },
    T,
  );

  it(
    "two entries of one source, the register lost between them: neither is a clearing, and the combination is refused as before",
    async () => {
      const lunch = await said("lunch was 45");
      const before = await backup();
      const first = await confirmed([lunch]);
      await carriedOut(first);
      const after = await backup();
      // The register lost, the backup of before put back, and the same source deleted once more.
      anchor = openFileAnchorStore(join(dir, "anchor-new.json"));
      const store = await putBack(before);
      const second = await confirmed([lunch], store);
      await carriedOut(second, store);
      // The first log again: it has the first deletion, the register the second.
      const again = await putBack(after);
      await expect(restore(again)).rejects.toMatchObject({ code: "registry_log_impossible" });
      await reconcileDeletionRegistry({ store: again, anchor, tenant: TENANT });
      expect(await taken()).toEqual([]);
    },
    T,
  );
});
