// A `deletion` item's detail by its ID (04-contract «pending»; 04-contract-types §4.8
// `DeletionDetail`): open with `cancel` in its grace period; past it, no decision and `overdue`;
// resolved by `cancel`, or carried out (`resolution` `executed`); its version moving with what
// closed it; its states as the receipt's; not found outside the visible range. And in the list,
// with the other items, by when it was confirmed. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  previewDeletion,
  type ReadTx,
  readBufferOf,
  resolve,
  restoreTenant,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const LUNCH = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
};
const SNACK = { ...LUNCH, name: "snacks", description: "one row per snack" };

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let clock = "2026-11-10T08:00:00.000Z";
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: clock,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

/** Writes a lunch said as `said` and previews the deletion of what was said; its binding. */
async function previewed(o: { local?: boolean; store?: TenantStore } = {}): Promise<Any> {
  const store = o.store ?? s.store;
  await write(store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "lunch was 45" }],
    ops: [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
  });
  const source = await store.read(
    async (tx: ReadTx) =>
      (await tx.query<{ source_id: string }>("SELECT source_id FROM sources")).rows[0]
        ?.source_id as string,
  );
  return previewDeletion(
    store,
    { sources: [source] },
    o.local !== undefined ? { local: o.local } : {},
  );
}
const confirm = (
  binding: unknown,
  o: { local?: boolean; store?: TenantStore } = {},
): Promise<Any> =>
  confirmDeletion(o.store ?? s.store, anchor, ctx(), {
    binding: binding as never,
    handle: "dc_lunch",
    ...(o.local !== undefined ? { local: o.local } : {}),
  });

const CONFIRMED = "2026-11-10T08:00:00.000Z";
const DUE = "2026-11-11T08:00:00.000Z";

beforeAll(async () => {
  s = await openReusable("saveslot-deletion-item-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  clock = CONFIRMED;
  dir = mkdtempSync(join(tmpdir(), "saveslot-deletion-item-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCH, SNACK] },
  });
}, T);
// The case that looks into the read buffer keeps its reads in it; the others run as the backend does.
afterEach(() => {
  s.buffered(false);
  rmSync(dir, { recursive: true, force: true });
});

const detail = (id: string, o: { local?: boolean; visibility?: unknown } = {}): Promise<Any> =>
  pending(
    s.store,
    o.visibility !== undefined ? { ...ctx(), visibility: o.visibility as never } : ctx(),
    { id },
    undefined,
    o.local !== undefined ? { local: o.local } : {},
  );

describe("a deletion item's detail", () => {
  it(
    "in its grace period: open, cancel its decision, its totals, expiry and states, its version the confirmation's",
    async () => {
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      const d = await detail(receipt.deletion.id);
      expect(d).toMatchObject({
        id: receipt.deletion.id,
        item_ver: receipt.deletion.item_ver,
        type: "deletion",
        status: "open",
        slot: "home",
        sv: 1,
        reason: "request",
        opened_at: CONFIRMED,
        decisions: ["cancel"],
        kind: "privacy",
        expires_at: DUE,
        totals: { sources: 1, rows: 1 },
        states: receipt.states,
      });
      expect(d).not.toHaveProperty("overdue");
      expect(d).not.toHaveProperty("resolution");
      const local = await detail(receipt.deletion.id, { local: true });
      expect(local.states[0].deferred_to_next_start).toBe(true);
    },
    T,
  );

  it(
    "past its expiry and not carried out: still open, no decision, overdue",
    async () => {
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      clock = "2026-11-11T08:00:00.000Z";
      const d = await detail(receipt.deletion.id);
      expect([d.status, d.decisions, d.overdue, d.states[0].overdue]).toEqual([
        "open",
        [],
        true,
        true,
      ]);
    },
    T,
  );

  it(
    "carried out: resolved, executed with the tombstone's seq, time and reason, no actor; its version the tombstone's",
    async () => {
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      const executedAt = "2026-11-11T09:30:00.000Z";
      const { seq } = (await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: receipt.deletion.id,
        now: executedAt,
      })) as { seq: number };
      clock = "2026-11-11T10:00:00.000Z";
      const d = await detail(receipt.deletion.id);
      expect(d).toMatchObject({
        status: "resolved",
        decisions: [],
        resolution: { executed: true, seq, at: executedAt, reason: "expiry" },
        item_ver: `iv_${receipt.deletion.id.slice(3)}.${seq}.0`,
      });
      expect(d.resolution).not.toHaveProperty("actor");
      expect(d).not.toHaveProperty("overdue");
      expect(d.states[0]).toEqual({
        place: "store",
        state: "physically_deleted",
        since: executedAt,
      });
    },
    T,
  );

  it(
    "cancelled: resolved by cancel, with who and when; no place in its states",
    async () => {
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      clock = "2026-11-10T09:00:00.000Z";
      const cancelled: Any = await resolve(
        s.store,
        ctx(),
        { id: receipt.deletion.id, decision: "cancel" },
        { anchor },
      );
      const d = await detail(receipt.deletion.id);
      expect(d).toMatchObject({
        status: "resolved",
        decisions: [],
        item_ver: cancelled.item_ver,
        resolution: { decision: "cancel", at: clock, actor: { id: USER } },
        states: [],
      });
    },
    T,
  );

  it(
    "outside the visible range: not found, as an ID that is no item",
    async () => {
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      for (const id of [receipt.deletion.id, `pi_${"Z".repeat(16)}`]) {
        await expect(
          detail(id, { visibility: { kind: "scoped", slots: [] } }),
        ).rejects.toMatchObject({ code: "not_found" });
      }
      await expect(detail(`pi_${"Z".repeat(16)}`)).rejects.toMatchObject({ code: "not_found" });
      // A credential that sees one table of the slot (t1, lunches) only: the item is about the
      // slot as a whole, so it is not seen either, as a schema_change item is not.
      const slot = await s.store.read(
        async (tx: ReadTx) =>
          (
            await tx.query<{ slot: string }>("SELECT slot FROM log_events WHERE seq = $1", [
              receipt.seq,
            ])
          ).rows[0]?.slot as string,
      );
      const some = { kind: "scoped", slots: [{ slot, tables: [{ table: "t1" }] }] };
      await expect(detail(receipt.deletion.id, { visibility: some })).rejects.toMatchObject({
        code: "not_found",
      });
      const whole = { kind: "scoped", slots: [{ slot }] };
      expect((await detail(receipt.deletion.id, { visibility: whole })).id).toBe(
        receipt.deletion.id,
      );
    },
    T,
  );
});

/** A conflict on a snack (a table the deletions here do not touch), opened at `at`; its item ID. */
async function snackConflict(at: string): Promise<string> {
  const was = clock;
  clock = at;
  const a: Any = await write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "snack was 5" }],
    ops: [{ intent: "insert", table: "snacks", set: { amount: "5" } }],
  });
  const row = a.ops[0].target.row;
  const ver = a.ops[0].ver;
  for (const amount of ["6", "7"])
    await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: `snack was ${amount}` }],
      ops: [{ intent: "update", table: "snacks", row, ver, set: { amount } }],
    });
  clock = was;
  const items: Any = await pending(s.store, ctx(), { type: "conflict" });
  return items.items.at(-1).id;
}
const list = (params: Record<string, unknown>, visibility?: unknown): Promise<Any> =>
  pending(
    s.store,
    visibility !== undefined ? { ...ctx(), visibility: visibility as never } : ctx(),
    params,
  );

describe("deletion items in the list", () => {
  it(
    "listed with the other items, longest pending first; open by default, by type, slot and status",
    async () => {
      // A conflict opened before the deletion is confirmed, another after it.
      const early = await snackConflict("2026-11-10T08:10:00.000Z");
      clock = "2026-11-10T08:20:00.000Z";
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      const late = await snackConflict("2026-11-10T12:00:00.000Z");
      const id = receipt.deletion.id;
      const all = await list({});
      expect(all.items.map((x: Any) => x.id)).toEqual([early, id, late]);
      expect(all.total).toBe(3);
      expect(all.items[1]).toEqual({
        id,
        type: "deletion",
        status: "open",
        slot: "home",
        sv: 1,
        reason: "request",
        opened_at: "2026-11-10T08:20:00.000Z",
        opened_by: expect.objectContaining({ id: USER }),
      });
      expect((await list({ type: "deletion" })).items.map((x: Any) => x.id)).toEqual([id]);
      expect((await list({ type: "conflict" })).items.map((x: Any) => x.id)).toEqual([early, late]);
      expect((await list({ slot: "home", type: "deletion" })).total).toBe(1);
      expect((await list({ status: "resolved", type: "deletion" })).total).toBe(0);
      // Cancelled: resolved, listed by that status and by `all`, no longer by the default.
      clock = "2026-11-10T13:00:00.000Z";
      await resolve(s.store, ctx(), { id, decision: "cancel" }, { anchor });
      expect((await list({ type: "deletion" })).total).toBe(0);
      const resolved = await list({ status: "resolved", type: "deletion" });
      expect(resolved.items).toEqual([expect.objectContaining({ id, status: "resolved" })]);
      expect((await list({ status: "all" })).items.map((x: Any) => x.id)).toEqual([
        early,
        id,
        late,
      ]);
    },
    T,
  );

  it(
    "past its expiry and not carried out: overdue in the list too; carried out: resolved",
    async () => {
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      expect((await list({})).items[0]).not.toHaveProperty("overdue");
      clock = "2026-11-11T08:00:00.000Z";
      expect((await list({})).items[0]).toMatchObject({ id: receipt.deletion.id, overdue: true });
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: receipt.deletion.id,
        now: "2026-11-11T09:00:00.000Z",
      });
      clock = "2026-11-11T10:00:00.000Z";
      expect((await list({})).total).toBe(0);
      const done = (await list({ status: "resolved" })).items[0];
      expect(done).toMatchObject({ id: receipt.deletion.id, status: "resolved" });
      expect(done).not.toHaveProperty("overdue");
    },
    T,
  );

  it(
    "paged with the other items by when they were opened",
    async () => {
      const early = await snackConflict("2026-11-10T08:10:00.000Z");
      clock = "2026-11-10T08:20:00.000Z";
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      const late = await snackConflict("2026-11-10T12:00:00.000Z");
      const seen: string[] = [];
      let position: string | undefined;
      do {
        const page = await list({ limit: 1, ...(position !== undefined ? { position } : {}) });
        expect(page.total).toBe(3);
        seen.push(...page.items.map((x: Any) => x.id));
        position = page.next_position;
      } while (position !== undefined);
      expect(seen).toEqual([early, receipt.deletion.id, late]);
    },
    T,
  );

  it(
    "only with every table of its slot in the visible range",
    async () => {
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      const slot = await s.store.read(
        async (tx: ReadTx) =>
          (
            await tx.query<{ slot: string }>("SELECT slot FROM log_events WHERE seq = $1", [
              receipt.seq,
            ])
          ).rows[0]?.slot as string,
      );
      const some = { kind: "scoped", slots: [{ slot, tables: [{ table: "t1" }] }] };
      expect((await list({}, some)).total).toBe(0);
      // Another slot's filter does not list it.
      await schemaDraft(s.store, ctx(), {
        document: { slot: "garden", base_version: null, timezone: "UTC", tables: [SNACK] },
      });
      expect((await list({ slot: "garden" })).total).toBe(0);
      expect((await list({ slot: "home" })).total).toBe(1);
      expect((await list({}, { kind: "scoped", slots: [] })).total).toBe(0);
      expect((await list({}, { kind: "scoped", slots: [{ slot }] })).items[0].id).toBe(
        receipt.deletion.id,
      );
    },
    T,
  );
});

describe("a deletion item's detail: its own deletion only, who closed it, and what reads it", () => {
  /** Writes a snack said as `said` and confirms the deletion of what was said; its receipt. */
  async function snackDeleted(said: string): Promise<Any> {
    await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: said }],
      ops: [{ intent: "insert", table: "snacks", set: { amount: "3" } }],
    });
    const source = await s.store.read(
      async (tx: ReadTx) =>
        (
          await tx.query<{ source_id: string }>(
            `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%${said}%`],
          )
        ).rows[0]?.source_id as string,
    );
    const p: Any = await previewDeletion(s.store, { sources: [source] });
    return confirmDeletion(s.store, anchor, ctx(), { binding: p.binding, handle: "dc_snack" });
  }

  it(
    "two deletions, one carried out: the other stays open, its store logically deleted, no resolution",
    async () => {
      const { binding } = await previewed();
      const lunch = await confirm(binding);
      const snack = await snackDeleted("a snack of 3");
      const { seq } = (await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: lunch.deletion.id,
        now: "2026-11-11T09:00:00.000Z",
      })) as { seq: number };
      clock = "2026-11-11T09:30:00.000Z";
      const other = await detail(snack.deletion.id);
      expect([other.status, other.item_ver, other.states[0]?.state]).toEqual([
        "open",
        snack.deletion.item_ver,
        "logically_deleted",
      ]);
      expect(other).not.toHaveProperty("resolution");
      expect((await detail(lunch.deletion.id)).resolution).toMatchObject({ executed: true, seq });
    },
    T,
  );

  it(
    "cancelled by another than who confirmed it: opened by the one, resolved by the other",
    async () => {
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      const OTHER = `ci_${"2".repeat(26)}`;
      await registerActors(s.store, [OTHER]);
      await resolve(
        s.store,
        { ...ctx(), actor: OTHER as never },
        { id: receipt.deletion.id, decision: "cancel" },
        { anchor },
      );
      const d = await detail(receipt.deletion.id);
      expect([d.opened_by.id, d.resolution.actor.id]).toEqual([USER, OTHER]);
    },
    T,
  );

  it(
    "after a restore: its version carries the restore count",
    async () => {
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      const { restoreCount } = await restoreTenant({
        store: s.store,
        anchor,
        tenant: TENANT as never,
        now: "2026-11-10T09:00:00.000Z" as never,
      });
      expect(restoreCount).toBe(1);
      const d = await detail(receipt.deletion.id);
      expect(d.item_ver).toBe(`iv_${receipt.deletion.id.slice(3)}.${receipt.seq}.1`);
    },
    T,
  );

  it(
    "closed before a switch: in the version before it; one open, in the current version",
    async () => {
      const { binding } = await previewed();
      const cancelled = await confirm(binding);
      clock = "2026-11-10T08:10:00.000Z";
      await resolve(s.store, ctx(), { id: cancelled.deletion.id, decision: "cancel" }, { anchor });
      const open = await snackDeleted("a snack of 3");
      const DRINK = { ...LUNCH, name: "drinks", description: "one row per drink" };
      const d: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [LUNCH, SNACK, DRINK],
        },
      });
      if (d.outcome === "pending")
        await resolve(s.store, ctx(), {
          id: d.item.id,
          decision: "confirm",
          item_ver: d.item.item_ver,
        } as never);
      expect([
        (await detail(cancelled.deletion.id)).sv,
        (await detail(open.deletion.id)).sv,
      ]).toEqual([1, 2]);
    },
    T,
  );

  it(
    "an open one's detail counts as reading its version; a closed one's does not",
    async () => {
      s.buffered(true);
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      readBufferOf(s.store).take();
      await detail(receipt.deletion.id);
      expect(readBufferOf(s.store).entries().at(-1)?.lastRead).toEqual([
        { kind: "item", target: receipt.deletion.id, op: receipt.seq, restoreCount: 0 },
      ]);
      await resolve(s.store, ctx(), { id: receipt.deletion.id, decision: "cancel" }, { anchor });
      await detail(receipt.deletion.id);
      expect(readBufferOf(s.store).entries().at(-1)?.lastRead).toEqual([]);
    },
    T,
  );

  it(
    "with recordReads (the server mode, PostgreSQL's default): each detail written to read_log at once; an open one's to last_read, a closed one's leaving it",
    async () => {
      // The store as the server mode's: a read's record written through `recordReads`, none kept
      // in a buffer. On PostgreSQL its own `recordReads`, counted; on PGlite, which has none, the
      // store's write transaction in its place.
      const written: number[] = [];
      const own = (s.store as TenantStore).recordReads?.bind(s.store);
      const server: TenantStore = Object.assign(Object.create(s.store) as TenantStore, {
        recordReads: <R>(fn: (tx: never) => Promise<R>) => {
          written.push(1);
          return (own !== undefined ? own(fn as never) : s.store.write(fn as never)) as Promise<R>;
        },
      });
      const lastRead = async (id: string) =>
        (
          await s.store.read((tx: ReadTx) =>
            tx.query<{ op: string; restore_count: number }>(
              "SELECT op, restore_count FROM last_read WHERE actor = $1 AND task = 'w' AND kind = 'item' AND target = $2",
              [USER, id],
            ),
          )
        ).rows.map((x) => ({ op: Number(x.op), restoreCount: x.restore_count }));
      // The reads of the item written to read_log: each detail is one, open or closed.
      const readsOf = async (id: string) =>
        (
          await s.store.read((tx: ReadTx) =>
            tx.query<{ operation: string; task: string | null }>(
              "SELECT operation, task FROM read_log WHERE actor = $1 AND shape LIKE $2 ORDER BY n",
              [USER, `%${id}%`],
            ),
          )
        ).rows.map((x) => [x.operation, x.task]);
      const { binding } = await previewed();
      const receipt = await confirm(binding);
      expect(await lastRead(receipt.deletion.id)).toEqual([]);
      expect(await readsOf(receipt.deletion.id)).toEqual([]);
      await pending(server, ctx(), { id: receipt.deletion.id });
      expect(written).toHaveLength(1);
      expect(await readsOf(receipt.deletion.id)).toEqual([["pending", "w"]]);
      expect(readBufferOf(server).size).toBe(0);
      expect(await lastRead(receipt.deletion.id)).toEqual([{ op: receipt.seq, restoreCount: 0 }]);
      await resolve(s.store, ctx(), { id: receipt.deletion.id, decision: "cancel" }, { anchor });
      await pending(server, ctx(), { id: receipt.deletion.id });
      expect(written).toHaveLength(2);
      expect(await readsOf(receipt.deletion.id)).toEqual([
        ["pending", "w"],
        ["pending", "w"],
      ]);
      expect(await lastRead(receipt.deletion.id)).toEqual([{ op: receipt.seq, restoreCount: 0 }]);
    },
    T,
  );

  it(
    "a store that cannot clean up in place: the detail lists the residue from the confirmation",
    async () => {
      const store: TenantStore = Object.assign(Object.create(s.store) as TenantStore, {
        residueMode: { inPlace: false as const, missing: ["pg_maintain" as const] },
      });
      const { binding } = await previewed({ store });
      const receipt = await confirm(binding, { store });
      const d: Any = await pending(store, ctx(), { id: receipt.deletion.id });
      expect(d.states[2]).toEqual({
        place: "residue",
        state: "retained",
        since: CONFIRMED,
        missing: ["pg_maintain"],
      });
    },
    T,
  );
});
