// A tenant whose deletions' histories go through a restore, an export and an import: the diary and
// home slots on a live store, backups of whichever store serves now, the store a backup is put back
// into (it serves from then on), an export imported into an empty tenant, and what must hold after
// each step. Used by slot-deletion-restored-list.test.ts and deletion-reconcile-first.test.ts. The
// anchor stores accept a whole slot's entries here, as from the release that opens it (tests only).
// Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendImportEvent,
  applyEvents,
  cancelDeletion,
  cancelSlotDeletion,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  type DeletionEntry,
  finishImport,
  importIntoStaging,
  newImportId,
  previewDeletion,
  previewSlotDeletion,
  readEvents,
  readTail,
  reconcileDeletionRegistry,
  reconcileLog,
  restoreTenant,
  runDueDeletions,
  schemaDraft,
  type TenantStore,
  wholeSlotTombstones,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { expect } from "vitest";
import { insertRows } from "./copy-log.fixture.ts";
import { bodyOf } from "./export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./reusable-store.fixture.ts";

export const TENANT = `tn_${"8".repeat(26)}`;
export const TARGET = `tn_${"9".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;
/** After every grace period of a deletion confirmed or made up in the first days of December. */
export const AFTER_DUE = "2026-12-20T00:00:00.000Z";
/** When a restore runs: within the grace period of what was confirmed on the first of December. */
export const RESTORED_AT = "2026-12-01T20:00:00.000Z";
// biome-ignore lint/suspicious/noExplicitAny: receipts and blocks read loosely in a test
export type Any = any;

export interface Backup {
  readonly events: readonly Record<string, unknown>[];
  readonly content: readonly Record<string, unknown>[];
  readonly upto: number;
}

const table = (name: string) => ({
  name,
  kind: "base",
  description: `one row per ${name}`,
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
});

/** How a store's write transaction ends for the caller, in place of its commit. */
export type CommitFault =
  /** Rolled back; the caller gets the error. */
  | "not_committed"
  /** Committed; the connection is lost before the caller hears of it. */
  | "answer_lost";

/** `store` with every write transaction ending as `fault` says. */
export const faulty = (store: TenantStore, fault: CommitFault): TenantStore =>
  new Proxy(store, {
    get(target, k) {
      if (k === "write")
        return async (fn: (tx: never) => Promise<unknown>) => {
          await target.write(async (tx) => {
            await fn(tx as never);
            if (fault === "not_committed") throw new Error("the commit failed");
          });
          throw new Error("the connection was lost");
        };
      const v = Reflect.get(target, k);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as TenantStore;

export class DeletionHistory {
  /** The store that serves now: the live one, or the last one restored into. */
  store!: TenantStore;
  anchor!: AnchorStore;
  target!: ReusableStore;
  #live!: ReusableStore;
  #put: ReusableStore[] = [];
  #turn = 0;
  #scratch!: ReusableStore;
  #dir: string | undefined;
  #minute = 0;
  #handles = 0;

  async open(): Promise<void> {
    this.#live = await openReusable("saveslot-deletion-history-live-");
    this.#put = [
      await openReusable("saveslot-deletion-history-put-a-"),
      await openReusable("saveslot-deletion-history-put-b-"),
    ];
    this.target = await openReusable("saveslot-deletion-history-target-");
    this.#scratch = await openReusable("saveslot-deletion-history-scratch-");
  }

  async close(): Promise<void> {
    for (const s of [this.#live, ...this.#put, this.target, this.#scratch]) await s?.close();
  }

  /** A new tenant with the diary and home slots, a note in each. */
  async begin(): Promise<void> {
    await this.#live.reset();
    this.store = this.#live.store;
    this.#minute = 0;
    this.#handles = 0;
    this.#dir = mkdtempSync(join(tmpdir(), "saveslot-deletion-history-anchor-"));
    this.anchor = openFileAnchorStore(join(this.#dir, "anchor.json"));
    await createTenant(this.store, this.ctx());
    for (const [slot, t] of [
      ["diary", "notes"],
      ["home", "lunches"],
    ] as const)
      await schemaDraft(this.store, this.ctx(), {
        document: { slot, base_version: null, timezone: "UTC", tables: [table(t)] },
      });
    await this.note("diary.notes", "tea", "tea at the station");
    await this.note("home.lunches", "soup", "soup at noon");
  }

  end(): void {
    if (this.#dir !== undefined) rmSync(this.#dir, { recursive: true, force: true });
  }

  now(): string {
    const m = ++this.#minute;
    return `2026-12-01T${String(9 + Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00.000Z`;
  }
  ctx(tenant = TENANT, at = this.now()) {
    return createOpsContext({
      tenant,
      actor: USER,
      trigger: null,
      task: "tidy",
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: at,
      confirmation: null,
    });
  }

  rows<R = Any>(sql: string, params: unknown[] = [], store = this.store): Promise<readonly R[]> {
    return store.read(async (tx) => (await tx.query<R>(sql, params as never)).rows);
  }
  async slotId(name: string): Promise<string> {
    return (await this.rows<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name]))[0]
      ?.id as string;
  }
  /** A row written with `said` its evidence. */
  note(at: string, what: string, said: string) {
    return write(this.store, this.ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: said }],
      ops: [{ intent: "insert", table: at, set: { what } }],
    });
  }

  /** The source said as `text` confirmed for deletion on `store`: its ID, given even when it throws. */
  async privacy(text: string, store = this.store): Promise<{ id: string; error?: unknown }> {
    const source = (
      await this.rows<{ source_id: string }>(
        `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
         WHERE c.path = 'text' AND c.body LIKE $1`,
        [`%${text}%`],
      )
    )[0]?.source_id as string;
    return this.privacySource(source, store);
  }
  /** The source `source` confirmed for deletion on `store`, as `privacy`. */
  async privacySource(
    source: string,
    store = this.store,
  ): Promise<{ id: string; error?: unknown }> {
    const { binding } = await previewDeletion(this.store, { sources: [source] });
    const handle = `dc_${++this.#handles}`;
    return confirmDeletion(store, this.anchor, this.ctx(), { binding, handle }).then(
      () => ({ id: binding.deletion }),
      (error: unknown) => ({ id: binding.deletion, error }),
    );
  }
  /** The slot `name` confirmed for deletion whole on `store`: its ID, given even when it throws. */
  async whole(
    name: string,
    o: { readonly immediate?: boolean; readonly store?: TenantStore } = {},
  ): Promise<{ id: string; error?: unknown }> {
    const { binding } = await previewSlotDeletion(this.store, this.ctx(), {
      slot_id: await this.slotId(name),
    });
    return confirmSlotDeletion(o.store ?? this.store, this.anchor, this.ctx(), {
      binding,
      handle: `dc_${++this.#handles}`,
      ...(o.immediate === true ? { immediate: true } : {}),
    }).then(
      () => ({ id: binding.deletion }),
      (error: unknown) => ({ id: binding.deletion, error }),
    );
  }
  withdrawWhole(id: string, store = this.store, tenant = TENANT) {
    return cancelSlotDeletion(store, this.anchor, this.ctx(tenant), { deletion: id });
  }
  withdraw(id: string, store = this.store) {
    return cancelDeletion(store, this.anchor, this.ctx(), {
      id,
      request: { content: `cancel ${id}` },
    });
  }
  /** The due-time scan at `at`. */
  due(at: string, store = this.store, tenant = TENANT) {
    return runDueDeletions(store, this.anchor, { tenant: tenant as never, now: at });
  }

  /** The register's entries, by deletion. */
  async register(tenant = TENANT): Promise<Record<string, DeletionEntry>> {
    const { deletions } = await this.anchor.read(tenant as never);
    return Object.fromEntries(deletions.map((e) => [e.deletion, e]));
  }
  /** The register's states, by deletion. */
  async registered(tenant = TENANT): Promise<Record<string, string>> {
    const all = Object.values(await this.register(tenant));
    return Object.fromEntries(all.map((e) => [e.deletion, e.state]));
  }
  /** The log's deletions' states, by deletion. */
  async logged(store = this.store): Promise<Record<string, string>> {
    const r = await this.rows<{ id: string; state: string }>(
      "SELECT id, state FROM deletions",
      [],
      store,
    );
    return Object.fromEntries(r.map((x) => [x.id, x.state]));
  }

  async backup(): Promise<Backup> {
    return this.store.read(async (tx) => ({
      events: (await tx.query<Any>("SELECT * FROM log_events ORDER BY seq")).rows,
      content: (await tx.query<Any>("SELECT * FROM log_content ORDER BY seq, path")).rows,
      upto: (await readTail(tx))?.seq ?? 0,
    }));
  }
  /**
   * The database lost and `b` put back, then the restore: its result. The store restored into
   * serves from then on; a restore that throws leaves the one before.
   */
  async restore(b: Backup, at = RESTORED_AT): Promise<Any> {
    const into = this.#put[this.#turn++ % 2] as ReusableStore;
    const lost = (await this.store.read((tx) => readTail(tx)))?.seq ?? 0;
    await into.reset();
    await into.store.write(async (tx) => {
      await insertRows(tx, "log_events", b.events);
      await insertRows(tx, "log_content", b.content);
      await applyEvents(tx, await readEvents(tx, 1, b.upto), {
        deletedSlots: await wholeSlotTombstones(tx),
      });
    });
    await this.anchor.advanceHighWater(TENANT as never, lost as never);
    const r = await restoreTenant({
      store: into.store,
      anchor: this.anchor,
      tenant: TENANT as never,
      now: at as never,
    });
    this.store = into.store;
    return r;
  }

  /** The present blocks of the last event of `type` naming deletion `id` in its `target`. */
  async eventOf(type: string, id: string, store = this.store): Promise<Any> {
    const seqs = await this.rows<{ seq: unknown }>(
      "SELECT seq FROM log_events WHERE type = $1 ORDER BY seq DESC",
      [type],
      store,
    );
    for (const x of seqs) {
      const seq = Number(x.seq);
      const [e] = await store.read((tx) => readEvents(tx, seq as never, seq as never));
      const blocks = Object.fromEntries(
        [...(e?.blocks ?? [])].flatMap(([p, b]) => (b.state === "present" ? [[p, b.value]] : [])),
      ) as Any;
      if (blocks.target?.deletion === id) return blocks;
    }
    return undefined;
  }
  /** The deletions whole slot deletion `id`'s confirmation lists. */
  async listOf(id: string, store = this.store): Promise<string[]> {
    const b = await this.eventOf("deletion.confirmed", id, store);
    return (b.deletions as Any[]).map((d) => d.deletion);
  }
  /** The deletions whole slot deletion `id`'s tombstone lists, with their states. */
  async tombstoneOf(id: string, store = this.store): Promise<Record<string, string>> {
    const b = await this.eventOf("deletion.executed", id, store);
    const listed = Object.keys(b ?? {}).filter((p) => p.startsWith("deletions/"));
    return Object.fromEntries(listed.map((p) => [b[p].deletion, b[p].state]));
  }

  /** The store's export; with the pending deletions' content when `content`. */
  async exported(content: boolean, store = this.store): Promise<string[]> {
    const lines: string[] = [];
    await store.read((tx) =>
      writeExport(
        tx,
        { exportedAt: this.now() as never, includePendingDeletion: content },
        async (l) => {
          lines.push(l.replace(/\n$/, ""));
        },
      ),
    );
    return lines;
  }
  /**
   * The export imported into the empty target tenant: steps ③ and ⑥ on the staging as swapped in,
   * then its opening, which adds the entries of the deletions no longer pending.
   */
  async imported(lines: readonly string[]): Promise<TenantStore> {
    await this.target.reset();
    const store = this.target.store;
    const s = await importIntoStaging({ staging: store, body: bodyOf(lines, 999) });
    await appendImportEvent(store, {
      user: USER as never,
      tenant: TARGET as never,
      manifest: s.manifest,
      placeholders: s.placeholders,
      now: this.now() as never,
    });
    const importId = newImportId();
    await this.anchor.beginImport(TARGET as never, importId);
    expect(
      await finishImport({ store, anchor: this.anchor, tenant: TARGET as never, importId }),
    ).toMatchObject({ finished: true });
    expect(
      (await reconcileDeletionRegistry({ store, anchor: this.anchor, tenant: TARGET as never }))
        .kind,
    ).toBe("agrees");
    return store;
  }

  /** The tenant's opening's reconciliation, whatever it corrects. */
  async reconciled(): Promise<void> {
    const r = await reconcileDeletionRegistry({
      store: this.store,
      anchor: this.anchor,
      tenant: TENANT as never,
    });
    expect(r.kind).toBe("agrees");
  }

  /**
   * What holds whenever the tenant is quiet: the register agrees with the log with nothing to
   * correct, and the log replayed from empty gives the same tables (K12).
   */
  async consistent(store = this.store, tenant = TENANT): Promise<void> {
    const before = await this.anchor.read(tenant as never);
    expect(
      await reconcileDeletionRegistry({ store, anchor: this.anchor, tenant: tenant as never }),
    ).toEqual({ kind: "agrees", corrected: [], connections: [] });
    expect(await this.anchor.read(tenant as never)).toEqual(before);
    await this.#scratch.reset();
    expect((await reconcileLog({ live: store, scratch: this.#scratch.store })).mismatches).toEqual(
      [],
    );
  }
  /** Whether any content block of the log holds `word`. */
  async holds(word: string, store = this.store): Promise<boolean> {
    const r = await this.rows("SELECT 1 FROM log_content WHERE body LIKE $1", [`%${word}%`], store);
    return r.length > 0;
  }
}
