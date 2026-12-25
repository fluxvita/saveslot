// A whole slot's deletion against an oracle that does not use it (09-event-format «Deleting a whole slot»;
// 02-architecture «Events after physical erasure», K12): two slots, S and K, written in a random interleaving
// (inserts, updates, revocations, sometimes a schema change of S), sometimes an earlier whole-slot
// deletion of S confirmed and cancelled in between (S written on after it; by the operations, or
// its events appended by hand), sometimes a deletion by
// source in S, carried out at its due time before S is confirmed, or while S is frozen, or pending
// until S's tombstone carries it out with S; then S confirmed and executed, K written before and
// after, and sometimes a slot of S's name created and written after the tombstone. The oracle is the
// same log without any event of S, copied into an empty store and given to apply as it is (no
// skipped slots, no tombstone of S), with the numbering floor S left added by hand. Checked:
// - an earlier deletion confirmed and cancelled by the operations leaves every materialized table
//   but `deletions`, the request keys and the tables' latest operation, and every business table,
//   as before its confirmation;
// - in the grace period, an export holds every data block of S as a placeholder, its metadata as
//   it is;
// - every materialized table but `deletions`, and every business and derived table, row for row
//   the same live and in the oracle; `deletions` holds exactly the rows the tombstone's metadata
//   names (this deletion executed, each one it lists in the state listed, closed by it);
// - the catalog lists no S; a slot created next gets the same table numbers in both, above S's;
// - the log replayed from an empty store gives the live state (log.reconcile).
// S's tombstone is written by hand, or by the kernel's due execution (`executeSlotDeletion`), whose
// tombstone must be the one written by hand, byte for byte in its blocks, and which carries out the
// pending deletion by source with S; sometimes its drop first does not get its lock (55P03), and
// that run must change nothing, live or in the materialized state, before the next one carries it
// out.
// Not generated here: reads (read records), rules and derived tables in S.
// Fictional IDs and data.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendOperation,
  applyEvents,
  cancelDeletion,
  cancelSlotDeletion,
  catalog,
  confirmDeletion as confirmPrivacy,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  eventsOf,
  executeDeletion,
  executeSlotDeletion,
  isMetaBlock,
  KERNEL_TABLES,
  type NewEvent,
  previewDeletion,
  previewSlotDeletion,
  type RestoreError,
  readEvents,
  readTail,
  reconcileDeletionRegistry,
  reconcileLog,
  resolve,
  restoreTenant,
  schemaDraft,
  type TenantStore,
  wholeSlotTombstones,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insertRows } from "./testing/copy-log.fixture.ts";
import { confirmDeletion } from "./testing/deletion.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 600_000;
const RUNS = propRuns(10);
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const DEL = `pi_${"A".repeat(16)}`;
/** An earlier whole-slot deletion of S, cancelled. */
const DEL_EARLIER = `pi_${"C".repeat(16)}`;
/** A deletion by source in S. */
const DEL_SOURCE = `pi_${"D".repeat(16)}`;
const DUE = "2026-11-12T03:00:00.000Z";
/** The due time the deletion fixture gives a deletion by source. */
const SOURCE_DUE = "2026-12-31T00:00:00.000Z";
// biome-ignore lint/suspicious/noExplicitAny: receipts read loosely in a test
type Any = any;

const table = (name: string) => ({
  name,
  kind: "base",
  description: `the ${name}`,
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
});
/** A keyed state table: an entity of it has a row in `entity_keys`. */
const PEOPLE = {
  name: "people",
  kind: "base",
  description: "the people met",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "who", type: "text", required: true, description: "who" },
    { name: "note", type: "text", description: "a note" },
  ],
  entity_key: ["who"],
};
const doc = (slot: string, base: number | null, ...tables: string[]) => ({
  slot,
  base_version: base,
  timezone: "Asia/Shanghai",
  tables: tables.map(table),
});

let live: ReusableStore;
let oracle: ReusableStore;
let replay: ReusableStore;
let anchorDir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => {
  minute++;
  return `2026-11-05T${String(3 + Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00.000Z`;
};
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

beforeAll(async () => {
  live = await openReusable("saveslot-slot-deletion-prop-live-");
  oracle = await openReusable("saveslot-slot-deletion-prop-oracle-");
  replay = await openReusable("saveslot-slot-deletion-prop-replay-");
  anchorDir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-prop-anchor-"));
  anchor = openFileAnchorStore(join(anchorDir, "anchor.json"));
}, T);
afterAll(async () => {
  await live?.close();
  await oracle?.close();
  await replay?.close();
  if (anchorDir !== undefined) rmSync(anchorDir, { recursive: true, force: true });
}, T);

type Step = {
  readonly slot: "S" | "K";
  readonly kind: "insert" | "update" | "revoke";
  readonly n: number;
};
const step: fc.Arbitrary<Step> = fc.record({
  slot: fc.constantFrom("S" as const, "K" as const),
  kind: fc.constantFrom("insert" as const, "update" as const, "revoke" as const),
  n: fc.nat(1000),
});
const scenario = fc.record({
  steps: fc.array(step, { minLength: 1, maxLength: 12 }),
  /** Where S's schema changes (a table added), if it does. */
  change: fc.option(fc.nat(12), { nil: undefined }),
  /** K's writes in S's grace period and after its tombstone. */
  grace: fc.nat(2),
  after: fc.nat(2),
  /** Before which step an earlier whole-slot deletion of S is confirmed and cancelled, if one is. */
  cancelled: fc.option(fc.nat(12), { nil: undefined }),
  /** Whether it is by the operations (`previewSlotDeletion`, `confirmSlotDeletion`, `cancelSlotDeletion`). */
  operations: fc.boolean(),
  /**
   * With it by the operations: a row of S with an open conflict, and a privacy deletion of one of
   * the conflict's three sources confirmed before the whole slot's deletion or after its
   * cancellation, then cancelled or left pending (S's tombstone carries it out).
   */
  onConflict: fc.option(
    fc.record({
      source: fc.constantFrom(0, 1, 2),
      when: fc.constantFrom("before" as const, "after" as const),
      cancel: fc.boolean(),
    }),
    { nil: undefined },
  ),
  /**
   * A deletion by source in S, if one is: carried out at its due time before S is confirmed
   * (`executed`), while S is frozen (`frozen`), or pending until S's tombstone (`pending`).
   */
  bySource: fc.option(fc.constantFrom("pending" as const, "executed" as const, "frozen" as const), {
    nil: undefined,
  }),
  /** Whether a slot of S's name is created and written after the tombstone. */
  sameName: fc.boolean(),
  /** S's tombstone written by hand, or by the kernel's due execution. */
  by: fc.constantFrom("hand" as const, "kernel" as const),
  /** With the kernel's: its drop first not getting its lock, the run deferred. */
  held: fc.boolean(),
});

/**
 * The store with its bounded statements (`Tx.execBounded`, the drop of a slot's tables) failing as
 * PostgreSQL's do when another process holds a lock past the wait: SQLSTATE 55P03.
 */
const heldDrop = (store: TenantStore): TenantStore =>
  new Proxy(store, {
    get(target, k) {
      if (k === "write")
        return <R>(fn: (tx: never) => Promise<R>) =>
          target.write((tx) =>
            fn(
              new Proxy(tx, {
                get(t, m) {
                  if (m === "execBounded")
                    return async (statements: readonly string[]) => {
                      // The lock on the slot's row, before the drop, is had.
                      if (!statements.some((x) => x.startsWith("DROP TABLE"))) {
                        for (const sql of statements) await t.exec(sql);
                        return;
                      }
                      throw Object.assign(new Error("canceling statement due to lock timeout"), {
                        sqlState: "55P03",
                      });
                    };
                  const v = Reflect.get(t, m);
                  return typeof v === "function" ? v.bind(t) : v;
                },
              }) as never,
            ),
          );
      const v = Reflect.get(target, k);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as TenantStore;

const rowsOf = async <R>(st: ReusableStore, sql: string, params: unknown[] = []) =>
  st.store.read(async (tx) => (await tx.query<R>(sql, params as never)).rows);

/**
 * The materialized tables compared, and every business and derived table, row for row; `without`:
 * kernel tables left out besides `deletions`.
 */
async function state(
  st: ReusableStore,
  without: readonly string[] = [],
): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  const kernel = KERNEL_TABLES.filter(
    (t) =>
      t.class === "materialized" &&
      t.reconciled !== undefined &&
      t.reconciled !== false &&
      t.name !== "deletions" &&
      !without.includes(t.name),
  ).map((t) => t.name);
  const business = (
    await rowsOf<{ name: string }>(
      st,
      `SELECT tablename AS name FROM pg_tables WHERE schemaname = current_schema()
       AND (tablename LIKE 't\\_%' OR tablename LIKE 'd\\_%') ORDER BY tablename`,
    )
  ).map((x) => x.name);
  for (const name of [...kernel, ...business]) {
    const rows = await rowsOf<Record<string, unknown>>(st, `SELECT * FROM "${name}"`);
    out[name] = rows
      .map((r) => {
        const { profile: _p, samples: _s, ...rest } = r;
        return JSON.stringify(name === "catalog" ? rest : r, (_, v) =>
          typeof v === "bigint" ? String(v) : v,
        );
      })
      .sort();
  }
  return out;
}

type Scenario = typeof scenario extends fc.Arbitrary<infer X> ? X : never;

/** A deletion by source carried out at its due time, by its own tombstone. */
const carryOut = async (id: string): Promise<number> => {
  const r = await executeDeletion(live.store, anchor, { tenant: TENANT as never, id, now: now() });
  expect(r?.seq).toBeGreaterThan(0);
  return Number(r?.seq);
};

async function run(sc: Scenario) {
  await live.reset();
  await oracle.reset();
  await replay.reset();
  // A register of its own for each run: the operations write the earlier deletion's entry.
  rmSync(anchorDir, { recursive: true, force: true });
  anchorDir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-prop-anchor-"));
  anchor = openFileAnchorStore(join(anchorDir, "anchor.json"));
  minute = 0;
  await createTenant(live.store, ctx());
  // Each slot also has a keyed state table with one entity, so that `entity_keys` holds a row of
  // each: S's goes with S (its table retired by the switch below as well), K's stays.
  const withPeople = (d: ReturnType<typeof doc>) => ({ ...d, tables: [...d.tables, PEOPLE] });
  await schemaDraft(live.store, ctx(), { document: withPeople(doc("diary", null, "notes")) });
  await schemaDraft(live.store, ctx(), { document: withPeople(doc("ledger", null, "spend")) });
  for (const slot of ["diary", "ledger"]) {
    const r = (await write(live.store, ctx(), {
      sv: 1,
      ops: [
        {
          intent: "update",
          table: `${slot}.people`,
          entity_key: { who: `Ada of ${slot}` },
          set: { note: "met" },
          valid_from: "2026-10-01",
        },
      ],
    })) as Any;
    expect(r.status).toBe("saved");
  }
  const id = async (name: string) =>
    (await rowsOf<{ id: string }>(live, "SELECT id FROM slots WHERE name = $1", [name]))[0]
      ?.id as string;
  const S = await id("diary");
  const tables: Record<"S" | "K", string> = { S: "diary.notes", K: "ledger.spend" };
  const held: Record<"S" | "K", { row: string; ver: string; said: string }[]> = { S: [], K: [] };
  let said = 0;
  const w = (params: unknown): Promise<Any> => write(live.store, ctx(), params);
  const evidence = (slot: string, n: number) => {
    const text = `${slot} said ${n} (${++said})`;
    return { text, evidence: [{ kind: "user_message", text }] };
  };
  const apply = async (slot: "S" | "K", kind: Step["kind"], n: number) => {
    const rows = held[slot];
    const pick = rows.length === 0 ? undefined : rows[n % rows.length];
    if (kind === "insert" || pick === undefined) {
      const e = evidence(slot, n);
      const r = await w({
        sv: 1,
        evidence: e.evidence,
        ops: [{ intent: "insert", table: tables[slot], set: { what: `w${n}` } }],
      });
      if (r.status === "saved") {
        rows.push({ row: r.ops[0].target.row, ver: r.ops[0].ver, said: e.text });
        if (slot === "S") sRows++;
      }
      return;
    }
    if (kind === "update") {
      const r = await w({
        sv: 1,
        evidence: evidence(slot, n).evidence,
        ops: [
          {
            intent: "update",
            table: tables[slot],
            row: pick.row,
            ver: pick.ver,
            set: { what: `u${n}` },
          },
        ],
      });
      if (r.status === "saved") pick.ver = r.ops[0].ver;
      return;
    }
    const r = await w({
      sv: 1,
      ops: [{ intent: "revoke", table: tables[slot], row: pick.row, ver: pick.ver }],
    });
    if (r.status === "saved") rows.splice(rows.indexOf(pick), 1);
  };
  let changed = false;
  let sRows = 0;
  const append = (events: NewEvent[], actor = USER) =>
    live.store.write(async (tx) => {
      const op = await appendOperation(tx, { actor: actor as never, now: now() as never, events });
      await applyEvents(tx, eventsOf(op));
      return op.events[0]?.seq as number;
    });
  const ctxBlock = () => {
    const t = now();
    return { now: t, today: t.slice(0, 10), ruleset_version: 1, policy_version: 1 };
  };
  /** The other deletions of S, in the order confirmed, as S's tombstone lists them. */
  const listed: { deletion: string; kind: string; seq: number; due_at: string; state: string }[] =
    [];
  for (const [i, x] of sc.steps.entries()) {
    // Before one of the steps, whichever the number falls on: always, when there is one.
    if (sc.cancelled !== undefined && sc.cancelled % sc.steps.length === i) {
      // An earlier whole-slot deletion of S, confirmed and cancelled: S is written on after it.
      if (sc.operations) {
        // A conflict on a row of S, and a privacy deletion of one of its sources, confirmed before
        // the whole slot's deletion or after its cancellation: as if there had been none.
        const k = sc.onConflict;
        let privacy: { id: string; conflict: string; was: string } | undefined;
        const conflictState = async (item: string) =>
          (
            await rowsOf<{ state: string }>(live, "SELECT state FROM pending_items WHERE id = $1", [
              item,
            ])
          )[0]?.state as string;
        const said = k === undefined ? [] : [0, 1, 2].map((j) => `S conflict ${j} (${++said_})`);
        let conflict: string | undefined;
        if (k !== undefined) {
          const a = await w({
            sv: 1,
            evidence: [{ kind: "user_message", text: said[0] }],
            ops: [{ intent: "insert", table: tables.S, set: { what: "c0" } }],
          });
          const at = { row: a.ops[0].target.row, ver: a.ops[0].ver };
          await w({
            sv: 1,
            evidence: [{ kind: "user_message", text: said[1] }],
            ops: [{ intent: "update", table: tables.S, ...at, set: { what: "c1" } }],
          });
          const c = await w({
            sv: 1,
            evidence: [{ kind: "user_message", text: said[2] }],
            ops: [{ intent: "update", table: tables.S, ...at, set: { what: "c2" } }],
          });
          expect(c.status).toBe("pending");
          conflict = c.pending[0].id as string;
        }
        const confirmOne = async () => {
          if (k === undefined || conflict === undefined) return;
          const text = said[k.source] as string;
          const source = (
            await rowsOf<{ source_id: string }>(
              live,
              `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
               WHERE c.path = 'text' AND position($1 in c.body) > 0`,
              [text],
            )
          )[0]?.source_id as string;
          const was = await conflictState(conflict);
          const { binding } = await previewDeletion(live.store, { sources: [source] });
          const r = (await confirmPrivacy(live.store, anchor, ctx(), {
            binding,
            handle: `dc_${text}`,
          })) as Any;
          privacy = { id: r.deletion.id, conflict, was };
          const [row] = await rowsOf<{ confirmed_seq: unknown; due_at: string }>(
            live,
            "SELECT confirmed_seq, due_at FROM deletions WHERE id = $1",
            [r.deletion.id],
          );
          listed.push({
            deletion: r.deletion.id,
            kind: "privacy",
            seq: Number(row?.confirmed_seq),
            due_at: row?.due_at as string,
            state: k.cancel ? "cancelled" : "executed",
          });
        };
        if (k?.when === "before") await confirmOne();
        // By the operations, under the fixed ID: the slot back as it was before the confirmation.
        const before = await asBefore();
        const c = ctx();
        const { binding } = await previewSlotDeletion(live.store, c, { slot_id: S });
        const made = await confirmSlotDeletion(live.store, anchor, c, {
          binding: { ...binding, deletion: DEL_EARLIER },
          handle: "dc_earlier",
        });
        const back = await cancelSlotDeletion(live.store, anchor, ctx(), { deletion: DEL_EARLIER });
        expect(back).toMatchObject({
          deletion: DEL_EARLIER,
          slot: { slot_id: S, name: "diary" },
          items_restored_total: made.items_closed_total,
        });
        expect(await asBefore()).toEqual(before);
        // After a privacy deletion confirmed before it: listed in the order confirmed.
        listed.push({
          deletion: DEL_EARLIER,
          kind: "slot",
          seq: made.seq,
          due_at: made.deletion.expires_at,
          state: "cancelled",
        });
        if (k?.when === "after") await confirmOne();
        if (k !== undefined && privacy !== undefined) {
          const p = privacy as { id: string; conflict: string; was: string };
          if (k.cancel) {
            // Cancelled through resolve: the conflict as it was before the privacy deletion.
            const r = (await resolve(live.store, ctx(), { id: p.id, decision: "cancel" } as never, {
              anchor,
            })) as Any;
            expect(r).toMatchObject({ decision: "cancel", status: "resolved" });
            expect(await conflictState(p.conflict)).toBe(p.was);
          }
          withConflict++;
        }
        cancelled++;
        byOperations++;
      } else {
        const next = ((await live.store.read((tx) => readTail(tx)))?.seq ?? 0) + 1;
        const seq = await append([
          {
            type: "deletion.confirmed",
            v: 2,
            slot: S as never,
            blocks: {
              ctx: ctxBlock(),
              target: {
                deletion: DEL_EARLIER,
                kind: "slot",
                due_at: DUE,
                sources: [],
                origin: "request",
                upto: next,
              },
              positions: [],
              max_ids: { table: null, rule: null },
              deletions: [],
            },
          },
        ]);
        await append([
          {
            type: "deletion.cancelled",
            slot: S as never,
            blocks: { ctx: ctxBlock(), target: { deletion: DEL_EARLIER, origin: "request" } },
          },
        ]);
        listed.push({
          deletion: DEL_EARLIER,
          kind: "slot",
          seq,
          due_at: DUE,
          state: "cancelled",
        });
        cancelled++;
      }
    }
    if (sc.change === i && !changed) {
      await schemaDraft(live.store, ctx(), { document: doc("diary", 1, "notes", "moods") });
      changed = true;
    }
    // After S's change its writes carry the version they read, and a write naming a table by the
    // version it carries is accepted (04-contract §1): none of them may fail.
    await apply(x.slot, x.kind, x.n);
  }
  // The highest table number S used: its versions' compiled tables, read before they are cleared.
  const used = (
    await rowsOf<{ table_id: string }>(
      live,
      "SELECT DISTINCT table_id FROM catalog WHERE slot_id = $1",
      [S],
    )
  )
    .map((x) => x.table_id)
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const maxTable = used.at(-1) ?? null;
  const first = held.S[0];
  /** The tombstone of the deletion by source, when it is carried out on its own. */
  let sourceTombstone: number | undefined;
  if (sc.bySource && first !== undefined) {
    // A deletion by source of the words that inserted one of S's rows. Pending when S is
    // confirmed, S's tombstone executes it with S; carried out before, or while S is frozen, by its
    // own tombstone (03-deletion «The version table when a deletion is executed»: its stretches and versions, in S's tables).
    // Every way, S's confirmation lists it and S's tombstone lists it as executed.
    const source = (
      await rowsOf<{ seq: unknown }>(
        live,
        `SELECT c.seq FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.type = 'source.recorded' AND c.path = 'text' AND position($1 in c.body) > 0`,
        [first.said],
      )
    ).map((x) => Number(x.seq));
    const compiled = (
      await rowsOf<{ body: string }>(
        live,
        `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
         WHERE v.state = 'current' AND v.slot_id = $1`,
        [S],
      )
    ).map((x) => (JSON.parse(x.body).tables as Any[]).find((t) => t.name === "notes"))[0];
    expect(source).toHaveLength(1);
    const made = await confirmDeletion(live.store, {
      slot: S,
      table: compiled,
      row: first.row,
      sources: source,
      id: DEL_SOURCE,
      actor: USER,
      now: now(),
    });
    listed.push({
      deletion: DEL_SOURCE,
      kind: "privacy",
      seq: made.self,
      due_at: SOURCE_DUE,
      state: "executed",
    });
    if (sc.bySource === "executed") sourceTombstone = await carryOut(DEL_SOURCE);
    bySource++;
  }
  const next = ((await live.store.read((tx) => readTail(tx)))?.seq ?? 0) + 1;
  const confirmed = await append([
    {
      type: "deletion.confirmed",
      v: 2,
      slot: S as never,
      blocks: {
        ctx: ctxBlock(),
        target: {
          deletion: DEL,
          kind: "slot",
          due_at: DUE,
          sources: [],
          origin: "request",
          upto: next,
        },
        positions: [],
        max_ids: { table: maxTable, rule: null },
        deletions: listed.map((d) => ({ deletion: d.deletion, kind: d.kind })),
      },
    },
  ]);
  if (sc.bySource === "frozen" && first !== undefined) sourceTombstone = await carryOut(DEL_SOURCE);
  for (let i = 0; i < sc.grace; i++) await apply("K", "insert", 500 + i);
  // In the grace period an export holds none of S's content: every data block of its events up to
  // the confirmation a placeholder, its metadata as it is.
  const lines: string[] = [];
  await live.store.read((tx) =>
    writeExport(tx, { exportedAt: now() as never }, async (l) => {
      lines.push(l);
    }),
  );
  const ofS = lines
    .slice(1)
    .map((l) => JSON.parse(l) as Any)
    .filter((x) => x.h.slot === S);
  expect(ofS.length).toBeGreaterThan(0);
  // A block the deletion by source cleared before (its tombstone in the log) is written removed.
  const form = (b: Any) =>
    "pending_deletion" in b
      ? "placeholder"
      : "removed_by" in b
        ? `removed by ${b.removed_by}`
        : "as it is";
  let removed = 0;
  for (const x of ofS)
    for (const [path, b] of Object.entries((x.c ?? {}) as Record<string, Any>)) {
      const cleared = sourceTombstone !== undefined && b.removed_by === sourceTombstone;
      if (cleared) removed++;
      expect({ seq: x.h.seq, path, form: form(b) }).toEqual({
        seq: x.h.seq,
        path,
        form: isMetaBlock(x.h.type, path)
          ? "as it is"
          : cleared
            ? `removed by ${sourceTombstone}`
            : "placeholder",
      });
    }
  expect(removed > 0).toBe(sourceTombstone !== undefined);
  const blocks = {
    target: { deletion: DEL, reason: "expiry", upto: confirmed },
    positions: [],
    confirmed: { seq: confirmed, due_at: DUE },
    max_ids: { table: maxTable, rule: null },
    ...Object.fromEntries(listed.map((d, k) => [`deletions/${k}`, d])),
  };
  if (sc.by === "hand") {
    await append(
      [
        {
          type: "deletion.executed",
          v: 2,
          slot: S as never,
          trigger: "deletion_expiry",
          blocks: blocks as never,
        },
      ],
      "system",
    );
  } else {
    const run = { tenant: TENANT as never, id: DEL, now: now(), ifDueBy: DUE };
    const tail = async () => (await live.store.read((tx) => readTail(tx)))?.seq ?? 0;
    if (sc.held) {
      // Rolled back whole: the log and every table as they were, the deletion still pending.
      const before = { tail: await tail(), state: await state(live) };
      expect(await executeSlotDeletion(heldDrop(live.store), anchor, run)).toEqual({
        execution: "deferred",
        why: "drop_waited",
      });
      expect({ tail: await tail(), state: await state(live) }).toEqual(before);
      heldFirst++;
    }
    const seq = (await tail()) + 1;
    // The privacy deletions it lists still pending: carried out with S, in the order listed.
    const pending = new Set(
      (
        await rowsOf<{ id: string }>(
          live,
          "SELECT id FROM deletions WHERE kind = 'privacy' AND state = 'pending'",
        )
      ).map((x) => x.id),
    );
    expect(await executeSlotDeletion(live.store, anchor, run)).toEqual({
      execution: "executed",
      seq,
      alsoExecuted: listed.filter((d) => pending.has(d.deletion)).map((d) => d.deletion),
    });
    const [ev] = await live.store.read((tx) => readEvents(tx, seq as never, seq as never));
    expect({
      type: ev?.header["type"],
      v: ev?.header["v"],
      actor: ev?.header["actor"],
      trigger: ev?.header["trigger"],
      slot: ev?.header["slot"],
      blocks: Object.fromEntries([...(ev?.blocks ?? [])].map(([p, b]) => [p, (b as Any).value])),
    }).toEqual({
      type: "deletion.executed",
      v: 2,
      actor: "system",
      trigger: "deletion_expiry",
      slot: S,
      blocks,
    });
    byKernel++;
  }
  for (let i = 0; i < sc.after; i++) await apply("K", "update", 700 + i);
  if (sc.sameName) {
    // A slot of S's name: another slot, written as any; the oracle has its events too.
    await schemaDraft(live.store, ctx(), { document: doc("diary", null, "notes") });
    const again = await w({
      sv: 1,
      ops: [{ intent: "insert", table: "diary.notes", set: { what: "again" } }],
    });
    expect(again.status).toBe("saved");
    const ids = await rowsOf<{ id: string }>(live, "SELECT id FROM slots WHERE name = 'diary'");
    expect(ids.map((x) => x.id)).not.toContain(S);
    expect(ids).toHaveLength(1);
  }

  // The oracle: the log without S's events, into an empty store, applied as it is; the floor.
  const logRows = await live.store.read(async (tx) => ({
    events: (
      await tx.query<Record<string, unknown>>(
        "SELECT * FROM log_events WHERE slot IS DISTINCT FROM $1 ORDER BY seq",
        [S],
      )
    ).rows,
    content: (
      await tx.query<Record<string, unknown>>(
        `SELECT c.* FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.slot IS DISTINCT FROM $1`,
        [S],
      )
    ).rows,
  }));
  await oracle.store.write(async (tx) => {
    for (const [name, rows] of [
      ["log_events", logRows.events],
      ["log_content", logRows.content],
    ] as const)
      for (const r of rows) {
        const cols = Object.keys(r);
        await tx.query(
          `INSERT INTO ${name} (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
          Object.values(r) as never,
        );
      }
    const tail = (await readTail(tx))?.seq ?? 0;
    await applyEvents(tx, await readEvents(tx, 1 as never, tail as never));
    await tx.query(
      "INSERT INTO deleted_slot_ids (slot_id, max_table, max_rule) VALUES ($1, $2, NULL)",
      [S, maxTable],
    );
  });

  expect(await state(live)).toEqual(await state(oracle));
  // The deletions: exactly the rows the tombstone's metadata names.
  expect(
    await rowsOf(
      live,
      "SELECT id, kind, state, confirmed_seq::int AS seq, due_at, slot_id, closed_by FROM deletions ORDER BY id",
    ),
  ).toEqual(
    [
      { id: DEL, kind: "slot", state: "executed", seq: confirmed, due_at: DUE, closed_by: null },
      ...listed.map((d) => ({
        id: d.deletion,
        kind: d.kind,
        state: d.state,
        seq: d.seq,
        due_at: d.due_at,
        closed_by: DEL,
      })),
    ]
      .map((d) => ({ ...d, slot_id: S }))
      .sort((a, b) => (a.id < b.id ? -1 : 1)),
  );
  expect(JSON.stringify(await catalog(live.store, ctx(), {}))).not.toContain(S);
  expect((await reconcileLog({ live: live.store, scratch: replay.store })).mismatches).toEqual([]);

  // A slot created next gets the same numbers on both, above every number S used.
  const garden = doc("garden", null, "plants");
  await schemaDraft(live.store, ctx(), { document: garden });
  await schemaDraft(oracle.store, ctx(), { document: garden });
  const plants = async (st: ReusableStore) =>
    (
      await rowsOf<{ table_id: string }>(
        st,
        "SELECT c.table_id FROM catalog c JOIN slots s ON s.id = c.slot_id WHERE s.name = 'garden'",
      )
    ).map((x) => x.table_id);
  if (sRows > 0) withData++;
  samples++;
  const got = await plants(live);
  expect(got).toEqual(await plants(oracle));
  if (maxTable !== null)
    expect(Number(got[0]?.slice(1))).toBeGreaterThan(Number(maxTable.slice(1)));
}

let samples = 0;
let withData = 0;
let cancelled = 0;
let byOperations = 0;
let withConflict = 0;
let said_ = 0;
let bySource = 0;
let byKernel = 0;
let heldFirst = 0;
/**
 * What a whole slot's deletion confirmed and cancelled by the operations changes for good: the
 * request keys of its two operations, and the latest operation of each of the slot's tables, which
 * the cancellation is (../../kernel/src/store/table-activity.ts).
 */
const AS_BEFORE_BUT = ["request_keys", "table_activity"];
/**
 * The state compared across a whole slot's deletion confirmed and cancelled: as `state`, but those
 * tables, and an item's `version_op`, which the confirmation's `item.superseded` and the
 * cancellation's `restored_items` each move (the item's version changed twice).
 */
const asBefore = async () => {
  const x = await state(live, AS_BEFORE_BUT);
  x["pending_items"] = (x["pending_items"] ?? [])
    .map((r) => JSON.stringify({ ...JSON.parse(r), version_op: null }))
    .sort();
  return x;
};

describe("a whole slot's deletion against the log without the slot (oracle)", () => {
  it(
    "the other slot, every table and the numbers given next are as if the slot had never been written",
    async () => {
      const seed = SEED ?? Math.floor(Math.random() * 2 ** 31);
      console.log(`seed ${seed}`);
      // Every kind at once, in every run: S written before and after an earlier deletion of it
      // was cancelled, a deletion by source in it (pending, carried out before S is confirmed,
      // carried out while S is frozen: one example each), a slot of its name after.
      const every: Scenario = {
        steps: [
          { slot: "S", kind: "insert", n: 1 },
          { slot: "K", kind: "insert", n: 2 },
          { slot: "S", kind: "insert", n: 3 },
          { slot: "S", kind: "update", n: 0 },
        ],
        change: 3,
        grace: 1,
        after: 1,
        cancelled: 2,
        operations: false,
        onConflict: undefined,
        bySource: "pending",
        sameName: true,
        by: "hand",
        held: false,
      };
      const ways = [
        ...(["pending", "executed", "frozen"] as const).flatMap((bySource) => [
          [{ ...every, bySource }],
          // Carried out by the kernel's due execution; once its drop first held.
          [{ ...every, bySource, by: "kernel" as const, held: bySource === "pending" }],
        ]),
        // The earlier deletion by the operations; with a privacy deletion on a conflicted row of S,
        // confirmed before it and cancelled, or after it and left to S's tombstone.
        [{ ...every, operations: true }],
        [
          {
            ...every,
            operations: true,
            onConflict: { source: 1, when: "before" as const, cancel: true },
          },
        ],
        [
          {
            ...every,
            operations: true,
            by: "kernel" as const,
            onConflict: { source: 1, when: "after" as const, cancel: false },
          },
        ],
      ];
      await fc.assert(fc.asyncProperty(scenario, run), {
        examples: ways as [Scenario][],
        numRuns: RUNS,
        seed,
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      });
      // Only a guard against the generator degrading as a whole: most samples delete a slot with
      // rows in it.
      expect({
        share: withData / samples >= 0.5 ? "at least 0.5" : withData / samples,
      }).toEqual({ share: "at least 0.5" });
      console.log(
        `samples ${samples}: ${cancelled} cancelled first (${byOperations} by the operations, ${withConflict} with a conflict), ${bySource} by source, ${byKernel} by the kernel (${heldFirst} held first)`,
      );
      // The fixed examples made each at least once.
      if (!process.env["PROP_PATH"])
        expect(
          Math.min(cancelled, byOperations, withConflict, bySource, byKernel, heldFirst),
        ).toBeGreaterThan(0);
    },
    T,
  );
});

// A whole slot's deletion made up at a restore (03-deletion «An entry for a whole-slot deletion»,
// "Other deletions in the same slot, and the order of the backfill"; 02-architecture §8): a
// history of S by the operations, at random (notes written, privacy deletions of them confirmed,
// withdrawn or carried out, whole-slot deletions of S confirmed, withdrawn or carried out; S
// sometimes made only after the backup), a backup cut at a random point of it, then the restore
// flow over the backup with the live register. Sometimes the last whole-slot deletion's entry is
// left `intent` (its process went down). Checked, for every restore that is not refused for a
// privacy deletion's shape this version refuses (`deletion_again_not_implemented`, counted):
// - each whole-slot and privacy deletion of the register is in the restored log in the state the
//   register has it, or absent with the "absent at restore" mark;
// - S is there, frozen by the deletion the register has pending, as live; gone where live it is;
//   and no data block of S up to an executed whole-slot deletion's `upto` holds a body;
// - the next opening reconciles quietly; the restored log replays from empty the same;
// - with `stop`, the restore stopped after that write and taken up again appends what the run not
//   stopped appended, and leaves the same register.
// No refusal but that one is expected: every history here is one live could have had.

const action = fc.record({
  kind: fc.constantFrom(
    "write" as const,
    "write" as const,
    "privacy" as const,
    "cancelPrivacy" as const,
    "executePrivacy" as const,
    "whole" as const,
    "cancelWhole" as const,
    "executeWhole" as const,
  ),
  n: fc.nat(50),
});
const restoreScenario = fc.record({
  actions: fc.array(action, { minLength: 1, maxLength: 12 }),
  /** Where the backup is cut, as an index into the actions (past the end: after the last). */
  cut: fc.nat(13),
  /** S made after the backup, not in the restored log at all. */
  late: fc.boolean(),
  /** The last whole-slot deletion still pending left `intent` in the register. */
  intent: fc.boolean(),
  /** Stop the restore after this write once it began, and take it up again. */
  stop: fc.option(fc.integer({ min: 1, max: 8 }), { nil: undefined }),
});
type RestoreScenario = typeof restoreScenario extends fc.Arbitrary<infer X> ? X : never;

let restoreSamples = 0;
let restored = 0;
let refusedShape = 0;
const madeUp = { confirmed: 0, executed: 0, cancelled: 0, marked: 0, absent: 0, also: 0 };
let stoppedAndTakenUp = 0;

async function runRestore(sc: RestoreScenario) {
  restoreSamples++;
  await live.reset();
  await oracle.reset();
  await replay.reset();
  rmSync(anchorDir, { recursive: true, force: true });
  anchorDir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-prop-anchor-"));
  const path = join(anchorDir, "anchor.json");
  anchor = openFileAnchorStore(path);
  minute = 0;
  await createTenant(live.store, ctx());
  await schemaDraft(live.store, ctx(), { document: doc("ledger", null, "spend") });
  await write(live.store, ctx(), {
    sv: 1,
    ops: [{ intent: "insert", table: "ledger.spend", set: { what: "coffee" } }],
  });
  const makeS = () => schemaDraft(live.store, ctx(), { document: doc("diary", null, "notes") });
  if (!sc.late) await makeS();
  let backup:
    | {
        upto: number;
        events: readonly Record<string, unknown>[];
        content: readonly Record<string, unknown>[];
      }
    | undefined;
  const takeBackup = async () => {
    const upto = (await live.store.read((tx) => readTail(tx)))?.seq ?? 0;
    backup = await live.store.read(async (tx) => ({
      upto,
      events: (await tx.query("SELECT * FROM log_events WHERE seq <= $1 ORDER BY seq", [upto]))
        .rows,
      content: (
        await tx.query("SELECT * FROM log_content WHERE seq <= $1 ORDER BY seq, path", [upto])
      ).rows,
    }));
  };
  if (sc.late) {
    await takeBackup();
    await makeS();
  }
  const slotS = (await rowsOf<{ id: string }>(live, "SELECT id FROM slots WHERE name = 'diary'"))[0]
    ?.id as string;
  // The model: S's notes said (each deleted at most once), its privacy deletions, whole ones.
  const notes: { said: string; deleted: boolean }[] = [];
  const privacy: { id: string; state: string }[] = [];
  const wholes: { id: string; state: string }[] = [];
  let gone = false;
  const frozen = () => wholes.some((x) => x.state === "pending");
  let said = 0;
  for (const [i, a] of sc.actions.entries()) {
    if (!sc.late && i === sc.cut) await takeBackup();
    if (gone) continue;
    if (a.kind === "write" && !frozen()) {
      const text = `the diary said ${a.n} (${++said})`;
      await write(live.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text }],
        ops: [{ intent: "insert", table: "diary.notes", set: { what: `n${said}` } }],
      });
      notes.push({ said: text, deleted: false });
    } else if (a.kind === "privacy" && !frozen()) {
      const left = notes.filter((x) => !x.deleted);
      const pick = left[a.n % Math.max(left.length, 1)];
      if (pick === undefined) continue;
      pick.deleted = true;
      const source = (
        await rowsOf<{ source_id: string }>(
          live,
          `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${pick.said}%`],
        )
      )[0]?.source_id as string;
      try {
        const { binding } = await previewDeletion(live.store, { sources: [source] });
        const r = await confirmPrivacy(live.store, anchor, ctx(), {
          binding,
          handle: `dc_p${++said}`,
        });
        privacy.push({ id: r.deletion.id, state: "pending" });
      } catch (e) {
        if ((e as { code?: string }).code !== "not_in_this_version") throw e;
      }
    } else if (a.kind === "cancelPrivacy" && !frozen()) {
      const p = privacy.filter((x) => x.state === "pending")[a.n % 3];
      if (p === undefined) continue;
      try {
        await cancelDeletion(live.store, anchor, ctx(), {
          id: p.id,
          request: { content: `cancel ${p.id}` },
        });
        p.state = "cancelled";
      } catch (e) {
        if ((e as { code?: string }).code !== "not_in_this_version") throw e;
      }
    } else if (a.kind === "executePrivacy") {
      const p = privacy.filter((x) => x.state === "pending")[a.n % 3];
      if (p === undefined) continue;
      await executeDeletion(live.store, anchor, { tenant: TENANT as never, id: p.id, now: now() });
      p.state = "executed";
    } else if (a.kind === "whole" && !frozen()) {
      const { binding } = await previewSlotDeletion(live.store, ctx(), { slot_id: slotS });
      const r = await confirmSlotDeletion(live.store, anchor, ctx(), {
        binding,
        handle: `dc_w${++said}`,
      });
      wholes.push({ id: r.deletion.id, state: "pending" });
    } else if (a.kind === "cancelWhole" && frozen()) {
      const w = wholes.find((x) => x.state === "pending") as { id: string; state: string };
      await cancelSlotDeletion(live.store, anchor, ctx(), { deletion: w.id });
      w.state = "cancelled";
    } else if (a.kind === "executeWhole" && frozen()) {
      const w = wholes.find((x) => x.state === "pending") as { id: string; state: string };
      expect(
        (
          await executeSlotDeletion(live.store, anchor, {
            tenant: TENANT as never,
            id: w.id,
            now: now(),
          })
        )?.execution,
      ).toBe("executed");
      w.state = "executed";
      for (const p of privacy) if (p.state === "pending") p.state = "executed";
      gone = true;
    }
  }
  if (backup === undefined) await takeBackup();
  const pendingWhole = wholes.find((x) => x.state === "pending");
  if (sc.intent && pendingWhole !== undefined) {
    const e = (await anchor.read(TENANT as never)).deletions.find(
      (x) => x.deletion === pendingWhole.id,
    );
    if (e !== undefined) await anchor.putDeletion(TENANT as never, { ...e, state: "intent" });
  }
  const end = (await live.store.read((tx) => readTail(tx)))?.seq ?? 0;
  await anchor.advanceHighWater(TENANT as never, end);
  const taken = backup as NonNullable<typeof backup>;
  const putBack = async () => {
    await oracle.reset();
    await oracle.store.write(async (tx) => {
      await insertRows(tx, "log_events", taken.events);
      await insertRows(tx, "log_content", taken.content);
      await applyEvents(tx, await readEvents(tx, 1, taken.upto), {
        deletedSlots: await wholeSlotTombstones(tx),
      });
    });
    return oracle.store;
  };
  const at = "2026-11-20T10:00:00.000Z";
  const appended = async (store: TenantStore) => {
    const tail = (await store.read((tx) => readTail(tx)))?.seq ?? 0;
    return (await store.read((tx) => readEvents(tx, taken.upto + 1, tail))).map((e) => [
      e.seq,
      e.header["type"],
      e.header["trigger"] ?? null,
      e.blocks.get("target")?.state === "present"
        ? ((e.blocks.get("target") as { value: Any }).value.deletion ?? null)
        : null,
    ]);
  };
  const kept = existsSync(path) ? readFileSync(path) : undefined;
  const store = await putBack();
  let r: Awaited<ReturnType<typeof restoreTenant>>;
  try {
    r = await restoreTenant({ store, anchor, tenant: TENANT as never, now: at as never });
  } catch (e) {
    // A privacy deletion's shape this version refuses, whatever the whole slot's steps.
    expect({
      e,
      code: (e as RestoreError).code,
      before: (e as RestoreError).beforeWriting,
    }).toEqual({ e, code: "deletion_again_not_implemented", before: true });
    refusedShape++;
    return;
  }
  restored++;
  for (const x of r.deletions.slots) {
    madeUp[x.did]++;
    if (!x.slotInLog) madeUp.absent++;
    if ((x.alsoExecuted ?? []).length > 0) madeUp.also++;
  }
  const want = { events: await appended(store), anchor: await anchor.read(TENANT as never) };
  // Each deletion of the register as the restored log has it, or marked absent.
  const logged = new Map(
    (
      await store.read((tx) =>
        tx.query<{ id: string; state: string }>("SELECT id, state FROM deletions"),
      )
    ).rows.map((x) => [x.id, x.state]),
  );
  // Made up in a log without S: its tombstone, and those it lists, marked unless carried out live.
  const tombstone = sc.late && wholes.some((x) => x.state !== "cancelled");
  const carriedOut = new Set(
    [...wholes, ...privacy].filter((x) => x.state === "executed").map((x) => x.id),
  );
  for (const e of want.anchor.deletions) {
    if (tombstone && e.state === "executed")
      expect({ id: e.deletion, marked: e.absentAtRestore !== undefined }).toEqual({
        id: e.deletion,
        marked: !carriedOut.has(e.deletion),
      });
    if (e.absentAtRestore !== undefined) {
      expect({ id: e.deletion, log: logged.get(e.deletion) }).toEqual({
        id: e.deletion,
        log: tombstone && e.state === "executed" ? "executed" : undefined,
      });
      continue;
    }
    expect({ id: e.deletion, log: logged.get(e.deletion) }).toEqual({
      id: e.deletion,
      log: e.state === "intent" ? "pending" : e.state,
    });
  }
  // S as live: gone, frozen by the pending one, or open; never there when the backup is older
  // than it (a restore makes up deletions, not the slot).
  const sNow = async (st: TenantStore) =>
    (
      await st.read((tx) =>
        tx.query<{ frozen_by: string | null }>("SELECT frozen_by FROM slots WHERE id = $1", [
          slotS,
        ]),
      )
    ).rows;
  expect(await sNow(store)).toEqual(sc.late ? [] : await sNow(live.store));
  // Nothing of S up to an executed whole-slot deletion's `upto` holds a body.
  for (const w of wholes.filter((x) => x.state === "executed")) {
    const confirmed = (
      await store.read((tx) =>
        tx.query<{ confirmed_seq: unknown }>("SELECT confirmed_seq FROM deletions WHERE id = $1", [
          w.id,
        ]),
      )
    ).rows[0]?.confirmed_seq;
    const [c] = await store.read((tx) => readEvents(tx, Number(confirmed), Number(confirmed)));
    const upto = (c?.blocks.get("target") as { value: Any } | undefined)?.value.upto as number;
    const held = (
      await store.read((tx) =>
        tx.query<{ type: string; path: string }>(
          `SELECT e.type, c.path FROM log_events e JOIN log_content c ON c.seq = e.seq
           WHERE e.slot = $1 AND e.seq <= $2 AND c.body IS NOT NULL`,
          [slotS, upto],
        ),
      )
    ).rows.filter((x) => !isMetaBlock(x.type, x.path));
    expect(held).toEqual([]);
  }
  // The next opening reconciles quietly; the restored log replays the same.
  expect(await reconcileDeletionRegistry({ store, anchor, tenant: TENANT as never })).toEqual({
    kind: "agrees",
    corrected: [],
    connections: [],
  });
  await replay.reset();
  expect((await reconcileLog({ live: store, scratch: replay.store })).mismatches).toEqual([]);
  if (sc.stop === undefined) return;
  // Stopped after a write once it began, taken up again: the same.
  if (kept !== undefined) writeFileSync(path, kept);
  else rmSync(path, { force: true });
  anchor = openFileAnchorStore(path);
  const again = await putBack();
  let begun = false;
  let writes = 0;
  const STOP = "stopped";
  const tick = () => {
    if (begun && ++writes === sc.stop) throw new Error(STOP);
  };
  const a = new Proxy(anchor, {
    get(target, key) {
      const v = Reflect.get(target, key) as unknown;
      if (key === "beginRestore")
        return async (...x: Parameters<AnchorStore["beginRestore"]>) => {
          const b = await target.beginRestore(...x);
          begun = true;
          return b;
        };
      if (key === "putDeletion")
        return async (...x: Parameters<AnchorStore["putDeletion"]>) => {
          await target.putDeletion(...x);
          tick();
        };
      return typeof v === "function" ? (v as (...y: unknown[]) => unknown).bind(target) : v;
    },
  });
  const st = new Proxy(again, {
    get(target, key) {
      const v = Reflect.get(target, key) as unknown;
      if (key === "write")
        return async (...x: Parameters<TenantStore["write"]>) => {
          const b = await target.write(...x);
          tick();
          return b;
        };
      return typeof v === "function" ? (v as (...y: unknown[]) => unknown).bind(target) : v;
    },
  });
  try {
    await restoreTenant({ store: st, anchor: a, tenant: TENANT as never, now: at as never });
  } catch (e) {
    if (!(e instanceof Error && e.message === STOP)) throw e;
    stoppedAndTakenUp++;
    const r2 = await restoreTenant({
      store: again,
      anchor,
      tenant: TENANT as never,
      now: at as never,
    });
    expect(r2.resumed).toBe(true);
  }
  expect({ events: await appended(again), anchor: await anchor.read(TENANT as never) }).toEqual(
    want,
  );
}

describe("a whole slot's deletion made up at a restore, by the register", () => {
  it(
    "the restored log has every deletion as the register, S as live, nothing of S left past an executed upto; a quiet opening, the same replay, and the same after a stop",
    async () => {
      const seed = SEED ?? Math.floor(Math.random() * 2 ** 31);
      console.log(`seed ${seed}`);
      const A = (kind: Any, n = 0) => ({ kind, n });
      const ways: RestoreScenario[] = [
        // Privacy deletions, one carried out, then the slot confirmed; the backup before them all.
        {
          actions: [
            A("write"),
            A("write"),
            A("privacy", 0),
            A("privacy", 0),
            A("executePrivacy", 1),
            A("whole"),
          ],
          cut: 2,
          late: false,
          intent: false,
          stop: 3,
        },
        // The same carried out whole, the backup before its execution, and before its confirmation.
        ...[3, 4].map((cut) => ({
          actions: [A("write"), A("write"), A("privacy", 0), A("whole"), A("executeWhole")],
          cut,
          late: false,
          intent: false,
          stop: 2,
        })),
        // An earlier one withdrawn after the backup, a later one carried out.
        {
          actions: [
            A("write"),
            A("whole"),
            A("cancelWhole"),
            A("write"),
            A("whole"),
            A("executeWhole"),
          ],
          cut: 2,
          late: false,
          intent: false,
          stop: 4,
        },
        // S made after the backup: pending left intent, and carried out.
        {
          actions: [A("write"), A("privacy", 0), A("whole")],
          cut: 0,
          late: true,
          intent: true,
          stop: undefined,
        },
        {
          actions: [A("write"), A("whole"), A("cancelWhole")],
          cut: 0,
          late: true,
          intent: false,
          stop: 1,
        },
        // The same really carried out, a privacy deletion before the slot and one with it: no mark.
        {
          actions: [
            A("write"),
            A("write"),
            A("privacy", 0),
            A("privacy", 0),
            A("executePrivacy", 0),
            A("whole"),
            A("executeWhole"),
          ],
          cut: 0,
          late: true,
          intent: false,
          stop: 2,
        },
        // Privacy deletions listed by a whole-slot deletion, all withdrawn after the backup cut in
        // its grace period: its withdrawal first.
        {
          actions: [
            A("write"),
            A("write"),
            A("privacy", 0),
            A("privacy", 0),
            A("whole"),
            A("cancelWhole"),
            A("cancelPrivacy", 0),
            A("cancelPrivacy", 0),
          ],
          cut: 5,
          late: false,
          intent: false,
          stop: 3,
        },
        // Seed 4057: an earlier one withdrawn, a later one pending, the backup older than S.
        {
          actions: [A("whole"), A("cancelWhole"), A("whole"), A("write")],
          cut: 0,
          late: true,
          intent: false,
          stop: undefined,
        },
      ];
      await fc.assert(fc.asyncProperty(restoreScenario, runRestore), {
        examples: ways.map((w) => [w]) as [RestoreScenario][],
        numRuns: RUNS,
        seed,
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      });
      console.log(
        `samples ${restoreSamples}: ${restored} restored, ${refusedShape} refused for a privacy deletion's shape; whole slots made up ${JSON.stringify(madeUp)}; ${stoppedAndTakenUp} stopped and taken up`,
      );
      // The fixed examples made each kind at least once.
      if (!process.env["PROP_PATH"])
        expect(
          Math.min(
            madeUp.confirmed,
            madeUp.executed,
            madeUp.cancelled,
            madeUp.marked,
            madeUp.absent,
            madeUp.also,
            stoppedAndTakenUp,
          ),
        ).toBeGreaterThan(0);
    },
    T,
  );
});
