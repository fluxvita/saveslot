// The restore flow's step 4 on a real store and a file anchor (03-deletion «恢复流程里以登记为准，补日志»,
// «恢复时不在日志里»; 02-architecture §8): the registry kept by the live tenant, and the tenant's
// database put back from a backup, made here by copying the live log up to the backup's end into
// a second store and applying it. Each row of the restore table this version does, re-entry, and
// a second restore. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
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
  previewDeletion,
  RestoreError,
  readEvents,
  readTail,
  reconcileDeletionRegistry,
  restoreTenant,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 60_000;
const TENANT = `tn_${"5".repeat(26)}` as never;
const USER = `u_${"6".repeat(26)}`;
const NOW = "2026-11-10T08:00:00.000Z";
/** When the restore runs: two days after the confirmations, past their due time. */
const LATER = "2026-11-12T09:00:00.000Z" as never;

let live: ReusableStore;
let put: ReusableStore;
let dir: string;
let anchor: AnchorStore;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: NOW,
    confirmation: null,
  });

beforeAll(async () => {
  live = await openReusable("saveslot-restore-deletions-live-");
  put = await openReusable("saveslot-restore-deletions-put-");
}, T);
afterAll(async () => {
  await live?.close();
  await put?.close();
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
          `SELECT s.source_id FROM sources s JOIN content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${text}%`],
        )
      ).rows[0]?.source_id as string,
  );
}

/** A deletion of `sources` confirmed on the live tenant: its registry entry (pending). */
async function confirmed(sources: readonly string[]): Promise<DeletionEntry> {
  const { binding } = await previewDeletion(live.store, { sources: [...sources] });
  const r = await confirmDeletion(live.store, anchor, ctx(), {
    binding,
    handle: `dc_${sources.join("_")}`,
  });
  const entry = (await anchor.read(TENANT)).deletions.find((e) => e.deletion === r.deletion.id);
  if (entry === undefined) throw new Error("the confirmation registered nothing");
  return entry;
}

async function withdrawn(entry: DeletionEntry): Promise<DeletionEntry> {
  await cancelDeletion(live.store, anchor, ctx(), {
    id: entry.deletion,
    request: { content: `cancel ${entry.deletion}` },
  });
  return (await anchor.read(TENANT)).deletions.find(
    (e) => e.deletion === entry.deletion,
  ) as DeletionEntry;
}

/** Where a backup taken now ends. */
const backup = async () => (await live.store.read((tx) => readTail(tx)))?.seq ?? 0;

/**
 * The tenant's database put back from the backup that ended at `upto`: the live log to there,
 * applied, in the second store. The live tenant had gone on: the high water mark is its end.
 */
async function putBack(upto: number): Promise<TenantStore> {
  await put.reset();
  const { events, content } = await live.store.read(async (tx) => ({
    events: (await tx.query("SELECT * FROM events WHERE seq <= $1 ORDER BY seq", [upto])).rows,
    content: (await tx.query("SELECT * FROM content WHERE seq <= $1 ORDER BY seq, path", [upto]))
      .rows,
  }));
  await put.store.write(async (tx) => {
    await insertRows(tx, "events", events);
    await insertRows(tx, "content", content);
    await applyEvents(tx, await readEvents(tx, 1, upto));
  });
  await anchor.advanceHighWater(TENANT, await backup());
  return put.store;
}

const restore = (store: TenantStore, over: AnchorStore = anchor) =>
  restoreTenant({ store, anchor: over, tenant: TENANT, now: LATER });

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

      const r = await restore(store);
      expect(r.deletions).toEqual({
        confirmed: [entry.deletion],
        cancelled: [],
        marked: [],
        corrected: [],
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

describe("nothing of the deletion in the backup (03-deletion «恢复时不在日志里»)", () => {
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
        cancelled: [],
        marked: [entry.deletion],
        corrected: [],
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

      const r = await restore(store);
      expect(r.deletions).toEqual({
        confirmed: [],
        cancelled: [entry.deletion],
        marked: [],
        corrected: [],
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
      expect(e).toMatchObject({ code: "registry_log_impossible", deletions: [entry.deletion] });
      expect(await anchor.read(TENANT)).toEqual(before);
      expect((await store.read((tx) => readTail(tx)))?.seq).toBe(b);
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
