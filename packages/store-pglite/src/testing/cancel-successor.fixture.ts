// The history of delete-cancel-successor.test.ts and its property, on one state entity, with the
// helpers both use: the writes, the deletions of their sources (D1 as 0.5.x wrote it, with one
// successor for the earliest write, or as this version writes it), cancellations, what the log
// says of each item and write, and a backup put back into a second store and restored there
// (03-deletion «In the restore procedure the register is authoritative and fills in the log»).
//
// The history: "three" inserts the entity over [11-05, 11-11); "five" sets 5 over [11-05, 11-09);
// "nine early" sets 9 over [11-03, 11-05); "nine wide" (W) sets 9 over [11-01, 11-07) at the
// insert's version, a candidate against "five"; with two candidates, "nine narrow" (W2) sets 9 over
// [11-05, 11-07) at the insert's version too, in the same conflict item. Fictional data.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendDeletion,
  applyEvents,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  planDeletionOf,
  policySet,
  previewDeletion,
  type ReadTx,
  readEvents,
  readTail,
  reconcileLog,
  resolve,
  restoreTenant,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors, restoreOrderSearchForTests } from "@fluxvita/saveslot-kernel/testing";
import { expect } from "vitest";
import { insertRows } from "./copy-log.fixture.ts";
import type { ReusableStore } from "./reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

export const TENANT = `tn_${"8".repeat(26)}`;
const AGENT = `ci_${"2".repeat(26)}`;
/** A second connection, for a table made with `others`. */
export const OTHER = `ci_${"3".repeat(26)}`;
export const USER = `u_${"1".repeat(26)}`;

/** The words each write was said with. */
export type Said = "three" | "five" | "nine early" | "nine wide" | "nine narrow" | "other";

export const C = "conflict of nine wide";
export const S = "awaiting of nine wide, opened by D1";
export const S2 = "awaiting of nine narrow, opened by D1";

const ITEM_CONTENT = /^(scope_valid|(candidates|current|previous|proposed|impact)\/\d+)$/;

/**
 * One live tenant (`s`), a store to replay it into (`scratch`), and one a backup is put back into
 * (`put`), with a file anchor made anew by `reset`.
 */
export class CancelSuccessor {
  dir: string | undefined;
  anchor!: AnchorStore;
  minute = 0;
  /** Each write's `write.base` seq, by the words it was said with. */
  readonly writes = new Map<number, string>();
  /** The deletions confirmed, by ID: D1, D2 and so on. */
  readonly deletions = new Map<string, string>();
  /** The words of the source each deletion deletes, by its ID. */
  readonly deletedBy = new Map<string, Said>();
  handle = 0;
  /** The live log as backups took it, by where each ends. */
  readonly backups = new Map<
    number,
    { events: readonly Record<string, unknown>[]; content: readonly Record<string, unknown>[] }
  >();

  readonly s: ReusableStore;
  readonly scratch: ReusableStore;
  readonly put: ReusableStore | undefined;

  constructor(s: ReusableStore, scratch: ReusableStore, put?: ReusableStore) {
    this.s = s;
    this.scratch = scratch;
    this.put = put;
  }

  ctx(actor = USER) {
    const m = ++this.minute;
    return createOpsContext({
      tenant: TENANT,
      actor,
      trigger: null,
      task: "w",
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: `2026-11-10T0${Math.floor(m / 60) % 10}:${String(m % 60).padStart(2, "0")}:00.000Z`,
      confirmation: null,
    });
  }

  async rowsOf(store: TenantStore, sql: string, p: unknown[] = []): Promise<Any[]> {
    return (await store.read((tx: ReadTx) => tx.query(sql, p as never))).rows as Any[];
  }

  rows(sql: string, p: unknown[] = []) {
    return this.rowsOf(this.s.store, sql, p);
  }

  /**
   * The tenant and its slot, anew: the table of the history above, or (`table`) one with these
   * text fields, those of `together` in one conflict unit and those of `required` required; of
   * days, unless `time` says otherwise (an event's day is its field `date`). `others`: OTHER writes
   * too; `userConfirms`: an undo or a revoke of what another wrote waits for the user.
   */
  async reset(table?: {
    readonly fields: readonly string[];
    readonly together?: readonly string[];
    readonly required?: readonly string[];
    readonly time?: "state" | "event" | "none";
    readonly others?: boolean;
    readonly userConfirms?: boolean;
  }): Promise<void> {
    await this.s.reset();
    this.minute = 0;
    this.writes.clear();
    this.deletions.clear();
    this.deletedBy.clear();
    this.backups.clear();
    this.close();
    this.dir = mkdtempSync(join(tmpdir(), "saveslot-cancel-successor-anchor-"));
    this.anchor = openFileAnchorStore(join(this.dir, "anchor.json"));
    await createTenant(this.s.store, this.ctx());
    await registerActors(this.s.store, table?.others === true ? [AGENT, OTHER] : [AGENT]);
    const time = table?.time ?? "state";
    await schemaDraft(this.s.store, this.ctx(), {
      document: {
        slot: "home",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "plans",
            kind: "base",
            description: "a plan over time",
            time:
              time === "state"
                ? { type: "state", granularity: "date" }
                : time === "event"
                  ? { type: "event", field: "date" }
                  : { type: "none" },
            fields: [
              ...(time === "event"
                ? [{ name: "date", type: "date", required: true, description: "its day" }]
                : []),
              ...(table?.fields ?? ["note"]).map((name) => ({
                name,
                type: "text",
                ...(table?.required?.includes(name) === true ? { required: true } : {}),
                description: `a ${name}`,
              })),
            ],
            ...(table?.together !== undefined ? { together: [[...table.together]] } : {}),
          },
        ],
      },
    });
    if (table?.userConfirms === true)
      await policySet(this.s.store, this.ctx(), {
        slot: "home",
        undo_revoke_others: "user_confirms",
      } as never);
  }

  close(): void {
    if (this.dir !== undefined) rmSync(this.dir, { recursive: true, force: true });
    this.dir = undefined;
  }

  said(seq: unknown): string {
    return this.writes.get(Number(seq)) ?? `#${seq}`;
  }

  seqOf(text: Said): number {
    return [...this.writes].find(([, t]) => t === text)?.[0] as number;
  }

  /**
   * One write by a connection (or `actor`), of `op` on the table: said with `texts`, one source each, the fields
   * and the interval citing those `by` names. It is known by the first of them.
   */
  async write(
    op: Any,
    texts: readonly string[],
    by?: Record<string, number[]>,
    actor = AGENT,
  ): Promise<Any> {
    const r: Any = await write(this.s.store, this.ctx(actor), {
      sv: 1,
      evidence: texts.map((text) => ({ kind: "user_message", text })),
      ops: [{ table: "plans", ...op, ...(by !== undefined ? { evidence_by_field: by } : {}) }],
    } as never);
    const base = await this.rows(
      "SELECT seq FROM log_events WHERE type = 'write.base' AND op = $1",
      [r.seq],
    );
    if (base[0] !== undefined) this.writes.set(Number(base[0].seq), texts[0] as string);
    return r;
  }

  /**
   * The history above; "nine narrow" with `two`; with `other`, "other" inserts a second entity
   * over [11-05, 11-11), a row none of the others touches. With `tag`, another such entity, each
   * of its writes said with its words and the tag ("five #2"): histories on entities apart.
   */
  async history(two: boolean, other = false, tag = ""): Promise<void> {
    const say = (op: Any, said: string): Promise<Any> => this.write(op, [`${said}${tag}`]);
    const first = await say(
      {
        intent: "insert",
        table: "plans",
        valid_from: "2026-11-05",
        valid_to: "2026-11-11",
        set: { note: "3" },
      },
      "three",
    );
    const entity = first.ops[0].target.entity as string;
    const seen = first.ops[0].ver as string;
    const update = (from: string, to: string, note: string, ver?: string) => ({
      intent: "update",
      table: "plans",
      entity,
      ...(ver !== undefined ? { ver } : {}),
      valid_from: from,
      valid_to: to,
      set: { note },
    });
    await say(update("2026-11-05", "2026-11-09", "5"), "five");
    await say(update("2026-11-03", "2026-11-05", "9"), "nine early");
    const wide = await say(update("2026-11-01", "2026-11-07", "9", seen), "nine wide");
    expect(wide.pending?.map((x: Any) => x.type)).toEqual(["conflict"]);
    if (two) await say(update("2026-11-05", "2026-11-07", "9", seen), "nine narrow");
    if (other)
      await say(
        {
          intent: "insert",
          table: "plans",
          valid_from: "2026-11-05",
          valid_to: "2026-11-11",
          set: { note: "7" },
        },
        "other",
      );
  }

  /** Confirms the deletion of the source said with `text`, named `name`. */
  async deleteSaid(text: Said, name: string): Promise<{ id: string; seq: number }> {
    const d = await this.deleteAll([text], name);
    this.deletedBy.set(d.id, text);
    return d;
  }

  /** Confirms one deletion, named `name`, of the sources said with `texts` (tags included). */
  async deleteAll(texts: readonly string[], name: string): Promise<{ id: string; seq: number }> {
    const sources: string[] = [];
    for (const text of texts)
      sources.push(
        (
          await this.rows(
            `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%${JSON.stringify(text)}%`],
          )
        )[0]?.source_id as string,
      );
    const { binding } = (await previewDeletion(this.s.store, { sources })) as Any;
    const r: Any = await confirmDeletion(this.s.store, this.anchor, this.ctx(), {
      binding,
      handle: `dc_${++this.handle}`,
    });
    this.deletions.set(r.deletion.id as string, name);
    return { id: r.deletion.id as string, seq: Number(r.seq) };
  }

  /**
   * D1, the deletion of "five", as 0.5.x wrote it (one successor for the original item, for its
   * earliest write): both candidates restated awaiting, the one item opened for "nine wide" only
   * ("nine narrow"'s `item.created` left out), with its registry entry as a confirmation leaves it
   * (pending). As deletion-awaiting-successors.test.ts builds it.
   */
  async oldDeleteFive(): Promise<{ id: string; seq: number }> {
    const id = `pi_${"7".repeat(16)}`;
    const narrow = this.seqOf("nine narrow");
    const wide = this.seqOf("nine wide");
    const five = Number(
      (
        await this.rows(
          `SELECT s.seq FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE '%"five"%'`,
        )
      )[0]?.seq,
    );
    const due = "2026-11-11T09:00:00.000Z";
    const now = this.ctx().now;
    const entry = await this.s.store.write(async (tx) => {
      const slot = (await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'home'"))
        .rows[0]?.id as string;
      const plan = await planDeletionOf(tx, { slot, sources: [five as never] });
      const old = {
        ...plan,
        itemEvents: (newId: () => string) =>
          plan.itemEvents(newId).map((x) => ({
            ...x,
            events: x.events.filter(
              (e: Any) => e.type !== "item.created" || e.blocks.target.origin_event !== narrow,
            ),
            opened: x.opened.filter((o) => o.origin !== narrow),
          })),
      };
      const { seq } = await appendDeletion(
        tx,
        old as never,
        {
          id,
          dueAt: due,
          actor: USER as never,
          now,
          newId: (() => {
            let n = 0;
            return () => `pi_${String(++n).padStart(16, "0")}`;
          })(),
        } as never,
      );
      return {
        deletion: id as never,
        kind: "privacy" as const,
        state: "pending" as const,
        dueAt: due as never,
        confirmedSeq: seq,
        sources: [...plan.sources],
        positions: plan.positions.map((x) => ({ seq: x.seq, path: x.path })) as never,
      };
    });
    await this.anchor.putDeletion(TENANT as never, entry as never);
    this.deletions.set(id, "D1");
    this.deletedBy.set(id, "five");
    const created = await this.rows(
      `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
       WHERE e.type = 'item.created' AND c.path = 'target' AND e.seq > $1`,
      [entry.confirmedSeq],
    );
    expect(created.map((x) => JSON.parse(x.body).origin_event)).toEqual([wide]);
    expect(await this.pendingOf("nine narrow")).toBe("awaiting in no item");
    return { id, seq: Number(entry.confirmedSeq) };
  }

  async cancel(id: string): Promise<Any> {
    return (
      (await resolve(
        this.s.store,
        this.ctx(),
        { id, decision: "cancel" } as never,
        { anchor: this.anchor } as never,
      )) as Any
    ).cancelled;
  }

  /** The error a cancellation is refused with, or undefined when it goes through. */
  async refused(id: string): Promise<Any> {
    try {
      await this.cancel(id);
    } catch (e) {
      return e;
    }
    return undefined;
  }

  /** The refusal a cancellation gets: `[code, reason, kind]`, or undefined when it goes through. */
  async refusal(id: string, store: TenantStore = this.s.store): Promise<unknown[] | undefined> {
    try {
      await resolve(
        store,
        this.ctx(),
        { id, decision: "cancel" } as never,
        { anchor: this.anchor } as never,
      );
    } catch (e) {
      const x = e as Any;
      return [x?.code, x?.detail?.reason, x?.detail?.kind];
    }
    return undefined;
  }

  /**
   * Every conflict or awaiting item of `store`, by its ID: what it is (its kind, the write it was
   * opened for, the deletion that opened it), the write's `origin_event`, and its state now.
   */
  async items(
    store: TenantStore = this.s.store,
  ): Promise<Map<string, { name: string; origin: number; state: string; unit: string[] }>> {
    const created = await this.rowsOf(
      store,
      `SELECT c.body, d.id AS by FROM log_events e JOIN log_content c ON c.seq = e.seq
       LEFT JOIN deletions d ON d.confirmed_seq = e.op
       WHERE e.type = 'item.created' AND c.path = 'target' ORDER BY e.seq`,
    );
    const state = new Map(
      (await this.rowsOf(store, "SELECT id, state FROM pending_items")).map((x) => [x.id, x.state]),
    );
    const out = new Map<string, { name: string; origin: number; state: string; unit: string[] }>();
    for (const x of created) {
      const t = JSON.parse(x.body);
      if (t.type !== "conflict" && t.type !== "awaiting_confirmation") continue;
      const by = x.by === null ? undefined : (this.deletions.get(x.by) ?? x.by);
      out.set(t.item, {
        name: `${t.type === "conflict" ? "conflict" : "awaiting"} of ${this.said(t.origin_event)}${by !== undefined ? `, opened by ${by}` : ""}`,
        origin: Number(t.origin_event),
        state: state.get(t.item),
        unit: t.unit,
      });
    }
    return out;
  }

  /**
   * What each open item shows, by its name (with "a deletion" for the deletion that opened it), its
   * unit, and path, as the log last gives it: its candidates by their index, less those dropped; every other
   * group as the latest event giving the groups gave it (09-event-format «item.refreshed»).
   * `listed`: whether a deletion still pending lists the block.
   */
  async contents(): Promise<Map<string, Map<string, { body: string | null; listed: boolean }>>> {
    const listed = new Set(
      (
        await this.rows(
          `SELECT c.body FROM deletions d
           JOIN log_content c ON c.seq = d.confirmed_seq AND c.path = 'positions'
           WHERE d.state = 'pending'`,
        )
      ).flatMap((x) => JSON.parse(x.body).map((p: Any) => `${p.seq} ${p.path}`)),
    );
    const blocks = await this.rows(
      `SELECT e.seq, e.type, t.body AS target, c.path, c.body FROM log_events e
       JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       LEFT JOIN log_content c ON c.seq = e.seq AND c.path <> 'target'
       WHERE e.type IN ('item.created', 'item.merged', 'item.refreshed') ORDER BY e.seq, c.path`,
    );
    const out = new Map<string, Map<string, { body: string | null; listed: boolean }>>();
    for (const [id, item] of await this.items()) {
      if (item.state !== "open") continue;
      const now = new Map<string, { body: string | null; listed: boolean }>();
      let last: number | undefined;
      for (const x of blocks) {
        const target = JSON.parse(x.target);
        if (target.item !== id) continue;
        if (last !== Number(x.seq)) {
          for (const p of [...now.keys()]) if (!p.startsWith("candidates/")) now.delete(p);
          for (const k of target.dropped_candidates ?? []) now.delete(`candidates/${k}`);
          last = Number(x.seq);
        }
        if (x.path !== null && ITEM_CONTENT.test(x.path))
          now.set(x.path, { body: x.body, listed: listed.has(`${x.seq} ${x.path}`) });
      }
      let name = openName(item);
      while (out.has(name)) name += ", another";
      out.set(name, now);
    }
    return out;
  }

  /**
   * A write's status now in `store`, as the log last gives it (09-event-format §5.7: the most
   * recent readable block): its own `fields/…` block, or a `restated/<k>` of a deletion not
   * cancelled or of a cancellation. With the open awaiting item it is in, if any.
   */
  async pendingOf(text: Said, store: TenantStore = this.s.store): Promise<string> {
    const seq = this.seqOf(text);
    const blocks = await this.rowsOf(
      store,
      `SELECT c.seq, c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
       WHERE c.body IS NOT NULL AND (
         (c.seq = $1 AND c.path LIKE 'fields/%')
         OR (c.path LIKE 'restated/%' AND (e.type = 'deletion.cancelled' OR (
           e.type = 'deletion.confirmed'
           AND e.seq IN (SELECT confirmed_seq FROM deletions WHERE state <> 'cancelled')))))
       ORDER BY c.seq`,
      [seq],
    );
    const given = blocks
      .map((x) => JSON.parse(x.body))
      .filter((b, i) => blocks[i].path.startsWith("fields/") || b.event === seq);
    const status = given.at(-1)?.status as string;
    const holder = [...(await this.items(store)).values()].find(
      (x) => x.origin === seq && x.state === "open" && !x.name.startsWith("conflict"),
    );
    return `${status} in ${holder?.name ?? "no item"}`;
  }

  /**
   * The writes awaiting confirmation in no open item, as `pendingOf` reads them, less those whose
   * source a deletion still pending deletes (their last block may say awaiting).
   */
  async awaitingInNoItem(store: TenantStore = this.s.store): Promise<string[]> {
    const pending = new Set(
      (await this.rowsOf(store, "SELECT id FROM deletions WHERE state = 'pending'")).map(
        (x) => x.id as string,
      ),
    );
    const gone = new Set(
      [...this.deletedBy].filter(([id]) => pending.has(id)).map(([, text]) => text),
    );
    const out: string[] = [];
    for (const t of this.writes.values()) {
      if (gone.has(t as Said)) continue;
      if ((await this.pendingOf(t as Said, store)) === "awaiting in no item") out.push(t);
    }
    return out.sort();
  }

  /** The latest cancellation's `restated/<k>` blocks: the write each restates and its status. */
  async restated(): Promise<string[]> {
    const blocks = await this.rows(
      `SELECT c.body FROM log_content c WHERE c.path LIKE 'restated/%' AND c.seq =
         (SELECT max(seq) FROM log_events WHERE type = 'deletion.cancelled')`,
    );
    return [
      ...new Set(
        blocks.map((x) => {
          const b = JSON.parse(x.body);
          return `${this.said(b.event)}: ${b.status}`;
        }),
      ),
    ].sort();
  }

  async deletionState(id: string, store: TenantStore = this.s.store): Promise<string> {
    return (await this.rowsOf(store, "SELECT state FROM deletions WHERE id = $1", [id]))[0]
      ?.state as string;
  }

  async tail(store: TenantStore = this.s.store): Promise<number> {
    return Number((await this.rowsOf(store, "SELECT max(seq) AS seq FROM log_events"))[0].seq);
  }

  /** `store` replayed from empty into `scratch`: the mismatches. */
  async replaysTheSame(store: TenantStore = this.s.store): Promise<readonly unknown[]> {
    await this.scratch.reset();
    return (await reconcileLog({ live: store, scratch: this.scratch.store })).mismatches;
  }

  carryOut(id: string) {
    return executeDeletion(this.s.store, this.anchor, {
      tenant: TENANT as never,
      id,
      now: "2026-11-12T00:00:00.000Z",
    } as never);
  }

  /** The items by name and state, sorted. */
  async named(store: TenantStore = this.s.store): Promise<string[]> {
    return [...(await this.items(store)).values()].map((x) => `${x.name}: ${x.state}`).sort();
  }

  /**
   * What a cancellation's receipt lists, the items' IDs read as their names; the items restored
   * by name (the receipt has them by ID, random here).
   */
  async receipt(cancelled: Any) {
    const all = await this.items();
    const name = (id: string) => all.get(id)?.name ?? id;
    return {
      rows: (cancelled.rows as Any[]).length,
      reverted: (cancelled.reverted as Any[]).map((x) => this.said(x.seq)),
      restored: (cancelled.restored as string[]).map(name).sort(),
    };
  }

  /** The `impact` of the item named `name` in `store`, as `pending` reads it. */
  async impactOf(name: string, store: TenantStore = this.s.store): Promise<unknown> {
    const id = [...(await this.items(store))].find(([, x]) => x.name === name)?.[0];
    if (id === undefined) throw new Error(`no item ${name}`);
    const r = (await pending(store, this.ctx(), { id })) as Any;
    return r.impact;
  }

  // --- backup and restore ----------------------------------------------------------------------

  /** A backup of the live log taken now: where it ends. */
  async backup(): Promise<number> {
    const upto = await this.tail();
    this.backups.set(
      upto,
      await this.s.store.read(async (tx) => ({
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
   * The backup that ended at `upto` put back into `put` (its log applied) and restored there with
   * the live anchor: the restore's error, if any.
   */
  async restoreFrom(upto: number): Promise<unknown> {
    const put = await this.putBack(upto);
    try {
      await restoreTenant({
        store: put.store,
        anchor: this.anchor,
        tenant: TENANT as never,
        now: "2026-11-10T09:30:00.000Z" as never,
      });
    } catch (e) {
      return e;
    }
    return undefined;
  }

  /** The backup that ended at `upto` put back into `put`, its log applied, as `restoreFrom` does. */
  async putBack(upto: number): Promise<ReusableStore> {
    const put = this.put;
    if (put === undefined) throw new Error("no store to put a backup back into");
    await put.reset();
    const taken = this.backups.get(upto);
    if (taken === undefined) throw new Error(`no backup ends at ${upto}`);
    await put.store.write(async (tx) => {
      await insertRows(tx, "log_events", taken.events);
      await insertRows(tx, "log_content", taken.content);
      await applyEvents(tx, await readEvents(tx, 1, upto));
    });
    await this.anchor.advanceHighWater(TENANT as never, await this.tail());
    return put;
  }

  /** The anchor's file as it is now, to put back with `setAnchorBytes`. */
  anchorBytes(): Buffer | undefined {
    const path = join(this.dir as string, "anchor.json");
    return existsSync(path) ? readFileSync(path) : undefined;
  }

  setAnchorBytes(kept: Buffer | undefined): void {
    const path = join(this.dir as string, "anchor.json");
    if (kept !== undefined) writeFileSync(path, kept);
    else rmSync(path, { force: true });
    this.anchor = openFileAnchorStore(path);
  }

  /**
   * The backup that ended at `upto` restored with a stop after the `k`th write of step 4: the
   * store's writes are counted once the anchor's "restore in progress" marker is set
   * (`tenant.restored`, then the connection state, then one for each confirmation, withdrawal or
   * tombstone), and the restore throws right after the (2 + k)th returns. Then restored again
   * from where it stopped. Whether it stopped, whether the marker was left, whether the second run
   * took the restore up again, its error, and what the two appended (`appended`).
   */
  async restoreStopped(
    upto: number,
    k: number,
  ): Promise<{
    stopped: boolean;
    marker: boolean;
    resumed: boolean | undefined;
    error: unknown;
    appended: unknown[] | undefined;
  }> {
    const put = await this.putBack(upto);
    let begun = false;
    let writes = 0;
    const STOP = "stopped after a write of step 4";
    const anchor = new Proxy(this.anchor, {
      get(target, key) {
        const v = Reflect.get(target, key) as unknown;
        if (key === "beginRestore")
          return async (...a: Parameters<AnchorStore["beginRestore"]>) => {
            const r = await target.beginRestore(...a);
            begun = true;
            return r;
          };
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    const store = new Proxy(put.store, {
      get(target, key) {
        const v = Reflect.get(target, key) as unknown;
        if (key === "write")
          return async (...a: Parameters<TenantStore["write"]>) => {
            const r = await target.write(...a);
            if (begun && ++writes === 2 + k) throw new Error(STOP);
            return r;
          };
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    const run = (s: TenantStore, a: AnchorStore) =>
      restoreTenant({
        store: s,
        anchor: a,
        tenant: TENANT as never,
        now: "2026-11-10T09:30:00.000Z" as never,
      });
    let stopped = false;
    try {
      await run(store, anchor);
    } catch (e) {
      if (!(e instanceof Error && e.message === STOP)) throw e;
      stopped = true;
    }
    const marker = (await this.anchor.read(TENANT as never)).restoreInProgress !== undefined;
    let resumed: boolean | undefined;
    let error: unknown;
    try {
      resumed = (await run(put.store, this.anchor)).resumed;
    } catch (e) {
      error = e;
    }
    return {
      stopped,
      marker,
      resumed,
      error,
      appended: error === undefined ? await this.appended(upto) : undefined,
    };
  }

  /**
   * The events the restore appended to `put` after the backup that ended at `upto`, each its seq,
   * operation, type, actor, time and blocks, the IDs in them (items', the restore's, the node's)
   * named by their order of appearance and a confirmation's `summary` hash left out, so that two
   * restores of one backup compare.
   */
  async appended(upto: number): Promise<unknown[]> {
    const store = this.put?.store as TenantStore;
    const events = await this.rowsOf(
      store,
      "SELECT seq, op, type, actor, at FROM log_events WHERE seq > $1 ORDER BY seq",
      [upto],
    );
    const content = await this.rowsOf(
      store,
      "SELECT seq, path, body FROM log_content WHERE seq > $1 ORDER BY seq, path",
      [upto],
    );
    const ids = new Map<string, string>();
    const named = (body: string) =>
      body.replace(/\b[a-z]{1,3}_[0-9A-Z]{16,26}\b/g, (id) => {
        if (!ids.has(id)) ids.set(id, `#${ids.size}`);
        return ids.get(id) as string;
      });
    return events.map((e) => ({
      seq: Number(e.seq),
      op: Number(e.op),
      type: e.type,
      actor: e.actor,
      at: e.at,
      blocks: Object.fromEntries(
        content
          .filter((c) => Number(c.seq) === Number(e.seq))
          // A confirmation's `summary` hashes its impact summary, which names the items by
          // their IDs: what it hashes is compared in the other blocks.
          .map((c) => [
            c.path,
            c.body === null ? null : c.path === "summary" ? "(hash)" : named(c.body),
          ]),
      ),
    }));
  }

  /**
   * The backup that ended at `upto` restored twice from the same anchor (`restoreFrom`): first in
   * the registry's order alone, as before the restore searched for an order, then as the restore
   * does now. Each one's error, if any, and what it appended. The anchor is left as the second
   * leaves it.
   */
  async restoreBoth(upto: number): Promise<{
    registry: { error: unknown; appended: unknown[] | undefined };
    now: { error: unknown; appended: unknown[] | undefined };
  }> {
    const path = join(this.dir as string, "anchor.json");
    const kept = existsSync(path) ? readFileSync(path) : undefined;
    restoreOrderSearchForTests(false);
    let error: unknown;
    try {
      error = await this.restoreFrom(upto);
    } finally {
      restoreOrderSearchForTests(true);
    }
    const registry = {
      error,
      appended: error === undefined ? await this.appended(upto) : undefined,
    };
    if (kept !== undefined) writeFileSync(path, kept);
    else rmSync(path, { force: true });
    this.anchor = openFileAnchorStore(path);
    const e = await this.restoreFrom(upto);
    return {
      registry,
      now: { error: e, appended: e === undefined ? await this.appended(upto) : undefined },
    };
  }

  /**
   * What `store` holds of the entity and its deletions, read so that the live store and one
   * restored compare (the seqs after the backup differ): each deletion's state; the items by name
   * and state, and the open ones' `impact`; each write's status and the awaiting item it is in;
   * the version table's open cells.
   */
  async state(store: TenantStore): Promise<unknown> {
    const deletions = Object.fromEntries(
      (await this.rowsOf(store, "SELECT id, state FROM deletions ORDER BY id")).map((x) => [
        this.deletions.get(x.id) ?? x.id,
        x.state,
      ]),
    );
    const items = await this.named(store);
    const impact: Record<string, unknown> = {};
    for (const [id, x] of await this.items(store)) {
      if (x.state !== "open") continue;
      impact[x.name] = ((await pending(store, this.ctx(), { id })) as Any).impact;
    }
    const writes: Record<string, string> = {};
    for (const t of this.writes.values()) writes[t] = await this.pendingOf(t as Said, store);
    const table = (
      await this.rowsOf(
        store,
        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE '%\\_\\_ver'",
      )
    ).map((x) => x.tablename as string);
    const cells: unknown[] = [];
    for (const t of table.sort()) {
      for (const c of await this.rowsOf(store, `SELECT * FROM "${t}" WHERE rec_to IS NULL`)) {
        const { rec_from: _f, rec_to: _t, intent: _i, ...rest } = c;
        cells.push(JSON.stringify(rest));
      }
    }
    return { deletions, items, impact, writes, cells: cells.sort() };
  }
}

/** An item's name and unit, whichever deletion opened it. */
export const openName = (item: { readonly name: string; readonly unit: readonly string[] }) =>
  `${item.name.replace(/opened by .*$/, "opened by a deletion")}, on ${[...item.unit].sort().join(", ")}`;

/** Where a store's log ends. */
export const endOf = async (store: TenantStore) => (await store.read((tx) => readTail(tx)))?.seq;
