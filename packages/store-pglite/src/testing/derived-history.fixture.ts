// Histories on a slot with a derived table, their deletions carried out, for the tests that such a
// log still replays and imports (09-event-format §5.7 `write.derived`, `apply`): `plans`, an event
// table, and `daily`, a rule over it by day. A history is a list of steps; one the version refuses
// is skipped. `checkCopies` compares, row by row and `ver` included, the store with the log
// replayed from empty and with its export imported in both modes. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  exportLog,
  importIntoStaging,
  previewDeletion,
  type ReadTx,
  reconcileLog,
  resolve,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { bodyOf } from "./export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./reusable-store.fixture.ts";

const TENANT = `tn_${"4".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
/** The days a step names by number: 2026-01-04 and on. */
export const DAYS = Array.from(
  { length: 28 },
  (_, i) => `2026-01-${String(i + 4).padStart(2, "0")}`,
);
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

/** The value `daily` gives for a day, as the rule has it. */
export const VALUES = {
  sum: "sum(kcal)",
  max: "max(kcal)",
  /** Past 922 in a day it is out of a bigint's range: the database refuses it. */
  scaled: "sum(kcal) * 10000000000000000",
} as const;
export type Value = keyof typeof VALUES;

export type Step =
  /** A row on a day. */
  | { readonly do: "insert"; readonly day: number; readonly kcal: number }
  /** A row (the n-th inserted) corrected: its day, its energy, or both. */
  | {
      readonly do: "correct";
      readonly row: number;
      readonly day?: number;
      readonly kcal?: number;
    }
  | { readonly do: "revoke"; readonly row: number }
  /** The n-th write (inserts, corrections, revokes and undos that went in) undone. */
  | { readonly do: "undo"; readonly write: number }
  /** The rule changed: only rows over 100, or all of them again. */
  | { readonly do: "switch" }
  /** An optional field added to `plans`: the table is rebuilt, the rule stays. */
  | { readonly do: "addField" }
  /** The source of the n-th write deleted: confirmed, pending. */
  | { readonly do: "delete"; readonly write: number }
  /** The n-th pending deletion cancelled, or carried out. */
  | { readonly do: "cancel"; readonly pending: number }
  | { readonly do: "carryOut"; readonly pending: number };

const document = (base: number | null, value: Value, over100: boolean, added: number) => ({
  document: {
    slot: "home",
    base_version: base,
    timezone: "UTC",
    tables: [
      {
        name: "plans",
        kind: "base",
        description: "a plan for a day",
        time: { type: "event", field: "date" },
        fields: [
          { name: "date", type: "date", required: true, description: "the day" },
          { name: "kcal", type: "integer", required: true, description: "energy" },
          ...Array.from({ length: added }, (_, i) => ({
            name: `note_${i + 1}`,
            type: "text",
            description: "a note",
          })),
        ],
      },
      {
        name: "daily",
        kind: "derived",
        description: "energy by day",
        rule: {
          sql: `SELECT date, ${VALUES[value]} AS total FROM plans${over100 ? " WHERE kcal > 100" : ""} GROUP BY date`,
          time_dependency: "bucketed",
        },
        fields: [
          { name: "date", description: "the day" },
          { name: "total", description: "energy that day" },
        ],
      },
    ],
  },
});

/** Whether an error is an operation's refusal, not a fault: a history goes on without the step. */
const refusal = (e: Any): boolean =>
  typeof e?.code === "string" && !/inconsistent|apply stopped/.test(String(e.message));

/** Rows as text, a number past a double's range too. */
const written = (rows: readonly Any[]) =>
  JSON.stringify(rows, (_, v) => (typeof v === "bigint" ? String(v) : v));

export class DerivedHistory {
  readonly live: ReusableStore;
  readonly scratch: ReusableStore;
  private readonly dir: string;
  private anchor!: AnchorStore;
  private second = 0;
  private files = 0;
  private sv = 1;
  private rows: string[] = [];
  private writes: { readonly seq: number; readonly row: string }[] = [];
  private pendingIds: string[] = [];
  /** The steps that went in, by kind. */
  readonly done = new Map<string, number>();

  private constructor(live: ReusableStore, scratch: ReusableStore) {
    this.live = live;
    this.scratch = scratch;
    this.dir = mkdtempSync(join(tmpdir(), "saveslot-derived-history-"));
  }

  static async open(): Promise<DerivedHistory> {
    return new DerivedHistory(
      await openReusable("saveslot-derived-history-"),
      await openReusable("saveslot-derived-history-scratch-"),
    );
  }

  async close(): Promise<void> {
    await this.live.close();
    await this.scratch.close();
    rmSync(this.dir, { recursive: true, force: true });
  }

  get store(): TenantStore {
    return this.live.store;
  }

  ctx() {
    return createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: "w",
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++this.second * 1000).toISOString(),
      confirmation: null,
    });
  }

  /** Runs `steps` on a new tenant; `pick` takes an index past the end round (random histories). */
  async run(steps: readonly Step[], value: Value = "sum", around = false): Promise<void> {
    await this.live.reset();
    this.second = 0;
    this.sv = 1;
    this.rows = [];
    this.writes = [];
    this.pendingIds = [];
    this.done.clear();
    let over100 = false;
    let added = 0;
    this.anchor = openFileAnchorStore(join(this.dir, `anchor-${++this.files}.json`));
    await createTenant(this.store, this.ctx());
    await schemaDraft(this.store, this.ctx(), document(null, value, false, 0) as never);
    const at = <T>(l: readonly T[], i: number): T | undefined =>
      l[around ? i % Math.max(l.length, 1) : i];
    for (const s of steps) {
      try {
        if (s.do === "insert") {
          const r = await this.said({ intent: "insert", set: { date: DAYS[s.day], kcal: s.kcal } });
          this.rows.push(r.ops[0].target.row);
          this.writes.push({ seq: r.seq, row: r.ops[0].target.row });
        } else if (s.do === "correct" || s.do === "revoke") {
          const row = at(this.rows, s.row);
          if (row === undefined) continue;
          const set =
            s.do === "revoke"
              ? {}
              : {
                  ...(s.day !== undefined ? { date: DAYS[s.day] } : {}),
                  ...(s.kcal !== undefined ? { kcal: s.kcal } : {}),
                };
          const r = await this.said(
            s.do === "revoke" ? { intent: "revoke", row } : { intent: "correct", row, set },
          );
          this.writes.push({ seq: r.seq, row });
        } else if (s.do === "undo") {
          const w = at(this.writes, s.write);
          if (w === undefined) continue;
          const r = await this.said({ intent: "correct", row: w.row, revert: { undo: w.seq } });
          this.writes.push({ seq: r.seq, row: w.row });
        } else if (s.do === "switch" || s.do === "addField") {
          const next: boolean = s.do === "switch" ? !over100 : over100;
          const fields: number = s.do === "addField" ? added + 1 : added;
          const d = (await schemaDraft(
            this.store,
            this.ctx(),
            document(this.sv, value, next, fields) as never,
          )) as Any;
          if (d.outcome === "pending")
            await resolve(this.store, this.ctx(), {
              id: d.item.id,
              decision: "confirm",
              item_ver: d.item.item_ver,
            } as never);
          over100 = next;
          added = fields;
          this.sv++;
        } else if (s.do === "delete") {
          const w = at(this.writes, s.write);
          if (w === undefined) continue;
          this.pendingIds.push(await this.confirm(w.seq));
        } else {
          const id = at(this.pendingIds, s.pending);
          if (id === undefined) continue;
          if (s.do === "cancel")
            await cancelDeletion(this.store, this.anchor, this.ctx(), {
              id,
              request: { content: JSON.stringify({ id, decision: "cancel" }) },
            });
          else await this.carryOut(id);
          this.pendingIds = this.pendingIds.filter((x) => x !== id);
        }
        this.done.set(s.do, (this.done.get(s.do) ?? 0) + 1);
      } catch (e) {
        if (!around || !refusal(e)) throw e;
      }
    }
  }

  /** Carries out what is still pending. */
  async carryOutAll(): Promise<void> {
    for (const id of this.pendingIds) await this.carryOut(id);
    this.pendingIds = [];
  }

  get pending(): number {
    return this.pendingIds.length;
  }

  private async said(op: Record<string, unknown>): Promise<Any> {
    const n = ++this.second;
    return write(this.store, this.ctx(), {
      sv: this.sv,
      evidence: [{ kind: "user_message", text: `said ${n}` }],
      idempotency_key: `k-${n}`,
      ops: [{ table: "plans", ...op }],
    } as never);
  }

  private async confirm(op: number): Promise<string> {
    const r = await this.store.read((tx: ReadTx) =>
      tx.query<{ source_id: string }>(
        "SELECT s.source_id FROM sources s JOIN log_events e ON e.seq = s.seq WHERE e.op = $1 OR e.seq = $1",
        [op],
      ),
    );
    const { binding } = await previewDeletion(this.store, {
      sources: [r.rows[0]?.source_id as string],
    });
    const c = await confirmDeletion(this.store, this.anchor, this.ctx(), {
      binding,
      handle: `dc_${++this.files}`,
    });
    return c.deletion.id;
  }

  private carryOut(id: string) {
    return executeDeletion(this.store, this.anchor, {
      tenant: TENANT as never,
      id,
      now: this.ctx().now,
    });
  }

  /** `daily` as a store has it: every column, `ver` too, by partition. */
  async daily(store: TenantStore = this.store): Promise<Any[]> {
    return store.read(async (tx) => {
      const t = await tx.query<{ t: string }>(
        `SELECT 'd_t2_v' || max(substr(tablename, 7)::int) AS t FROM pg_tables WHERE strpos(tablename, 'd_t2_v') = 1`,
      );
      return [
        ...(await tx.query<Any>(`SELECT * FROM "${t.rows[0]?.t}" ORDER BY partition_id`)).rows,
      ];
    });
  }

  /** The export's lines: the default one, or with what a pending deletion lists. */
  async exported(withPending: boolean): Promise<string[]> {
    const lines: string[] = [];
    await exportLog(
      this.store,
      this.ctx(),
      withPending ? { include_pending_deletion: true } : {},
      async (l) => {
        lines.push(l.replace(/\n$/, ""));
      },
    );
    return lines;
  }

  /** What differs from the store in each copy of it: nothing, where every one is as it is. */
  async checkCopies(): Promise<string[]> {
    const out: string[] = [];
    await this.scratch.reset();
    try {
      const r = await reconcileLog({ live: this.store, scratch: this.scratch.store });
      if (r.mismatches.length > 0) out.push(`replayed: ${JSON.stringify(r.mismatches)}`);
    } catch (e) {
      out.push(`replayed: ${(e as Error).message}`);
    }
    const was = written(await this.daily());
    for (const withPending of [false, true]) {
      const lines = await this.exported(withPending);
      await this.scratch.reset();
      const mode = withPending ? "imported, pending included" : "imported";
      try {
        await importIntoStaging({ staging: this.scratch.store, body: bodyOf(lines) });
        const is = written(await this.daily(this.scratch.store));
        if (is !== was) out.push(`${mode}: ${is}, not ${was}`);
      } catch (e) {
        out.push(`${mode}: ${(e as Error).message}`);
      }
    }
    return out;
  }
}
