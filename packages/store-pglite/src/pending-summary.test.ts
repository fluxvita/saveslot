// `pending` with `summary` (04-contract «pending»; 04-contract-types §4.8 `PendingListResult`):
// each listed item's line without a value: the fields of an awaiting item's proposal, of a
// conflict item's unit, of a flagged item's `duplicate_keys` group (none for a whole row revoked), by their names in the item's version and in the table's order; a schema change's number
// of changes, all of them; a deletion's totals. Closed items too; not a read of the item; within
// the caller's range. And what a deletion's details name (`DeletionDetail.sources`, `rows`, at most
// 50 each, IDs only), a rename's name before it (`SchemaChange.from`), and the sources a source
// produced (`SourcesGetResult.produced`, at most 50, with `produced_total`). Fictional names; the
// value below is written so that its absence can be checked.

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
  schemaDraft,
  sources,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"4".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const OTHER = `ci_${"2".repeat(26)}`;
/** A value and a text written in the data, never to be given by a summary or a deletion's details. */
const SECRET = "Zanzibar-7731";
const SAID = "Quokka-4409 said so";

const LUNCHES = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  // Listed against the table's order: a summary gives the table's.
  duplicate_keys: [["place", "amount"]],
  fields: [
    { name: "amount", type: "text", required: true, description: "what it cost" },
    { name: "place", type: "text", description: "where" },
    { name: "note", type: "text", description: "a note" },
  ],
};
const VISITS = {
  name: "visits",
  kind: "base",
  description: "a visit to a lunch",
  time: { type: "none" },
  fields: [
    { name: "what", type: "text", required: true, description: "what" },
    {
      name: "lunch",
      type: "ref",
      description: "its lunch",
      ref: { table: "lunches", target: "row" },
    },
  ],
};

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () =>
  new Date(Date.parse("2026-11-10T08:00:00.000Z") + 60_000 * ++minute).toISOString();
const ctx = (o: { actor?: string; visibility?: unknown } = {}) =>
  createOpsContext({
    tenant: TENANT,
    actor: o.actor ?? USER,
    trigger: null,
    task: "w",
    visibility: (o.visibility ?? { kind: "all" }) as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let n = 0;
const w = (ops: unknown[], o: { actor?: string; said?: string } = {}): Promise<Any> =>
  write(s.store, ctx(o), {
    sv: 1,
    ...(o.said !== undefined ? { evidence: [{ kind: "user_message", text: o.said }] } : {}),
    idempotency_key: `k-${++n}`,
    ops,
  });
const list = (params: Record<string, unknown>, o: Parameters<typeof ctx>[0] = {}): Promise<Any> =>
  pending(s.store, ctx(o), params);
const detail = (id: string): Promise<Any> => pending(s.store, ctx(), { id });
const decide = async (id: string, decision: string) =>
  resolve(s.store, ctx(), { id, decision, item_ver: (await detail(id)).item_ver } as never, {
    anchor,
  });
const read = <R>(fn: (tx: ReadTx) => Promise<R>) => s.store.read(fn);
const sourceOf = (said: string) =>
  read(async (tx) => {
    const r = await tx.query<{ source_id: string }>(
      `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
       WHERE c.path = 'text' AND c.body LIKE $1 ORDER BY so.seq`,
      [`%${said}%`],
    );
    return r.rows.map((x) => x.source_id);
  });
/** The current version's table and field IDs, by name. */
const compiled = () =>
  read(async (tx) => {
    const r = await tx.query<{ body: string; slot_id: string }>(
      `SELECT c.body, v.slot_id FROM schema_versions v
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled' WHERE v.state = 'current'`,
    );
    const x = r.rows[0] as { body: string; slot_id: string };
    return { slot: x.slot_id, ...(JSON.parse(x.body) as Any) };
  });
const target = (r: Any) => r.ops[0].target as { row: string };
const ver = (r: Any) => r.ops[0].ver as string;
const itemOf = (r: Any, type: string) => (r.pending as Any[]).find((x) => x.type === type)?.id;
const byId = (items: Any[], id: string) => items.find((x) => x.id === id);

beforeAll(async () => {
  s = await openReusable("saveslot-pending-summary-", { buffered: true });
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  readBufferOf(s.store).take();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-pending-summary-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [OTHER]);
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [LUNCHES, VISITS] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** One item of each kind a write opens, on `lunches`; their IDs. */
async function items() {
  // A conflict on `amount`: two updates from the same version.
  const a = await w([
    { intent: "insert", table: "lunches", set: { amount: SECRET, place: "pier" } },
  ]);
  const row = target(a).row;
  await w([{ intent: "update", table: "lunches", row, ver: ver(a), set: { amount: "11" } }], {
    actor: OTHER,
  });
  const c = await w([
    { intent: "update", table: "lunches", row, ver: ver(a), set: { amount: "12" } },
  ]);
  const conflict = itemOf(c, "conflict");
  // A conflict on existence: a stale revoke.
  const b = await w([{ intent: "insert", table: "lunches", set: { amount: "20", note: SECRET } }]);
  const row2 = target(b).row;
  await w([{ intent: "update", table: "lunches", row: row2, ver: ver(b), set: { note: "x" } }], {
    actor: OTHER,
  });
  const r = await w([{ intent: "revoke", table: "lunches", row: row2, ver: ver(b) }]);
  const existence = itemOf(r, "conflict");
  // An awaiting item on `note`: an undo that takes a later write back with it.
  const d = await w([{ intent: "insert", table: "lunches", set: { amount: "30", note: "1" } }]);
  const row3 = target(d).row;
  const x = await w([
    { intent: "update", table: "lunches", row: row3, ver: ver(d), set: { note: SECRET } },
  ]);
  await w([{ intent: "update", table: "lunches", row: row3, ver: ver(x), set: { note: "3" } }], {
    actor: OTHER,
  });
  const u = await w([
    { table: "lunches", row: row3, revert: { undo: x.seq, include_later: true } },
  ]);
  const awaiting = itemOf(u, "awaiting_confirmation");
  // An awaiting revoke: a lunch a visit still refers to.
  const e = await w([{ intent: "insert", table: "lunches", set: { amount: "40" } }]);
  const row4 = target(e).row;
  await w([{ intent: "insert", table: "visits", set: { what: SECRET, lunch: row4 } }]);
  const v = await w([{ intent: "revoke", table: "lunches", row: row4, ver: ver(e) }]);
  const revoke = itemOf(v, "awaiting_confirmation");
  // A flagged duplicate: the same place and amount again.
  await w([{ intent: "insert", table: "lunches", set: { amount: "50", place: SECRET } }]);
  const f = await w([{ intent: "insert", table: "lunches", set: { amount: "50", place: SECRET } }]);
  const flagged = itemOf(f, "flagged");
  for (const id of [conflict, existence, awaiting, revoke, flagged]) expect(id).toBeDefined();
  return { conflict, existence, awaiting, revoke, flagged };
}

describe("pending with summary", () => {
  it(
    "each kind's fields by name in the table's order, none for a whole row revoked; never a value",
    async () => {
      const x = await items();
      const r = await list({ summary: true });
      const summaryOf = (id: string) => byId(r.items, id)?.summary;
      expect(summaryOf(x.conflict)).toEqual({ fields: ["amount"] });
      expect(summaryOf(x.existence)).toEqual({ fields: [] });
      expect(summaryOf(x.awaiting)).toEqual({ fields: ["note"] });
      // A whole row revoked: no field, and never "*".
      expect(summaryOf(x.revoke)).toEqual({ fields: [] });
      // The group is ["place", "amount"]: in the table's order.
      expect(summaryOf(x.flagged)).toEqual({ fields: ["amount", "place"] });
      // No value anywhere in the list, though every item is about one.
      expect(JSON.stringify(r)).not.toContain(SECRET);
    },
    T,
  );

  it(
    "not asked for, or false: no summary; not a boolean: malformed",
    async () => {
      await items();
      for (const params of [{}, { summary: false }]) {
        const r = await list(params);
        expect(r.items.length).toBeGreaterThan(0);
        for (const i of r.items) expect(i).not.toHaveProperty("summary");
      }
      await expect(list({ summary: "true" })).rejects.toMatchObject({
        code: "invalid_argument",
        detail: { reason: "malformed", param: "summary" },
      });
    },
    T,
  );

  it(
    "closed items keep their summary (status resolved, superseded, all)",
    async () => {
      const x = await items();
      await decide(x.conflict, "keep_effective");
      await decide(x.flagged, "keep");
      const resolved = await list({ status: "resolved", summary: true });
      expect(byId(resolved.items, x.conflict)?.summary).toEqual({ fields: ["amount"] });
      expect(byId(resolved.items, x.flagged)?.summary).toEqual({ fields: ["amount", "place"] });
      const all = await list({ status: "all", summary: true });
      for (const i of all.items) expect(i.summary).toBeDefined();
      expect(JSON.stringify(all)).not.toContain(SECRET);
    },
    T,
  );

  it(
    "is not a read of the item: the list records no item version; the details do",
    async () => {
      const x = await items();
      readBufferOf(s.store).take();
      await list({ summary: true });
      expect(readBufferOf(s.store).entries().at(-1)?.lastRead).toEqual([]);
      const d = await detail(x.conflict);
      expect(readBufferOf(s.store).entries().at(-1)?.lastRead).toEqual([
        expect.objectContaining({ kind: "item", target: x.conflict }),
      ]);
      expect(d.item_ver).toBeDefined();
    },
    T,
  );

  it(
    "a schema change's number of changes: every change the draft records",
    async () => {
      await w([{ intent: "insert", table: "lunches", set: { amount: "1", note: "n" } }]);
      const c = await compiled();
      const lunches = c.tables.find((t: Any) => t.name === "lunches");
      const field = (name: string) => lunches.fields.find((f: Any) => f.name === name).id;
      // A rename, a dropped field and a new description: the drop waits for confirmation.
      const r: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [
            {
              ...LUNCHES,
              id: lunches.id,
              description: "one row per lunch out",
              duplicate_keys: [["spot", "amount"]],
              fields: [
                { ...LUNCHES.fields[0], id: field("amount") },
                { ...LUNCHES.fields[1], id: field("place"), name: "spot" },
              ],
              drop_fields: ["note"],
            },
          ],
        },
      });
      expect(r.outcome).toBe("pending");
      const recorded = await read(async (tx) => {
        const q = await tx.query<{ body: string }>(
          `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'changes'
           WHERE e.type = 'schema.compiled' ORDER BY e.seq DESC LIMIT 1`,
        );
        return (JSON.parse(q.rows[0]?.body as string) as unknown[]).length;
      });
      expect(recorded).toBeGreaterThanOrEqual(3);
      const l = await list({ type: "schema_change", summary: true });
      expect(l.items).toEqual([
        expect.objectContaining({ id: r.item.id, summary: { changes: recorded } }),
      ]);
      expect((await detail(r.item.id)).changes).toHaveLength(recorded);
    },
    T,
  );

  it(
    "a deletion's totals, as its details give them",
    async () => {
      await w([{ intent: "insert", table: "lunches", set: { amount: SECRET } }], { said: SAID });
      const { binding } = await previewDeletion(s.store, { sources: await sourceOf(SAID) });
      const receipt: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: "dc_1",
      });
      const l = await list({ type: "deletion", summary: true });
      const d = await detail(receipt.deletion.id);
      expect(l.items).toEqual([
        expect.objectContaining({ id: receipt.deletion.id, summary: { totals: d.totals } }),
      ]);
      expect(d.totals).toEqual({ sources: 1, rows: 1, derived: 0 });
      expect(JSON.stringify(l)).not.toContain(SECRET);
    },
    T,
  );

  it(
    "within the caller's range: items on its tables, their fields there; a deletion and a schema change only with the whole slot",
    async () => {
      const x = await items();
      await w([{ intent: "insert", table: "lunches", set: { amount: "9" } }], { said: SAID });
      const { binding } = await previewDeletion(s.store, { sources: await sourceOf(SAID) });
      const receipt: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: "dc_2",
      });
      const c = await compiled();
      const table = (name: string) => c.tables.find((t: Any) => t.name === name).id;
      // Visits only: no lunch's item, no deletion.
      const visitsOnly = {
        kind: "scoped",
        slots: [{ slot: c.slot, tables: [{ table: table("visits") }] }],
      };
      expect((await list({ summary: true }, { visibility: visitsOnly })).items).toEqual([]);
      // Lunches only: its items with their fields, every one a field of lunches; no deletion.
      const lunchesOnly = {
        kind: "scoped",
        slots: [{ slot: c.slot, tables: [{ table: table("lunches") }] }],
      };
      const seen = await list({ status: "all", summary: true }, { visibility: lunchesOnly });
      const names = new Set(LUNCHES.fields.map((f) => f.name));
      expect(seen.items.map((i: Any) => i.id).sort()).toEqual(Object.values(x).sort());
      for (const i of seen.items) for (const f of i.summary.fields) expect(names.has(f)).toBe(true);
      expect(byId(seen.items, receipt.deletion.id)).toBeUndefined();
      // The whole slot: the deletion with its totals.
      const whole = await list(
        { summary: true },
        { visibility: { kind: "scoped", slots: [{ slot: c.slot }] } },
      );
      expect(byId(whole.items, receipt.deletion.id)?.summary).toEqual({
        totals: { sources: 1, rows: 1, derived: 0 },
      });
    },
    T,
  );
  it(
    "a flagged item closed by revoking its row: still the fields of the duplicate keys it hit",
    async () => {
      const x = await items();
      const r: Any = await decide(x.flagged, "revoke");
      expect(r.status).toBe("resolved");
      const d = await detail(x.flagged);
      expect(d.resolution).toMatchObject({ decision: "revoke" });
      const l = await list({ status: "resolved", type: "flagged", summary: true });
      expect(byId(l.items, x.flagged)?.summary).toEqual({ fields: ["amount", "place"] });
      expect(JSON.stringify(l)).not.toContain(SECRET);
    },
    T,
  );
});

describe("a deletion's details: what it deletes, by IDs", () => {
  it(
    "rows within the caller's range: a table dropped since is judged by its ID, and a range without it lists none of its rows",
    async () => {
      // One source behind a lunch and a visit; deleted and carried out, then visits dropped.
      await w(
        [
          { intent: "insert", table: "lunches", set: { amount: SECRET } },
          { intent: "insert", table: "visits", set: { what: SECRET } },
        ],
        { said: SAID },
      );
      const { binding } = await previewDeletion(s.store, { sources: await sourceOf(SAID) });
      const receipt: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: "dc_r",
      });
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: receipt.deletion.id,
        now: "2026-11-12T08:00:00.000Z",
      });
      const before = await compiled();
      const tableId = (name: string) => before.tables.find((t: Any) => t.name === name).id;
      const lunches = before.tables.find((t: Any) => t.name === "lunches");
      const field = (name: string) => lunches.fields.find((f: Any) => f.name === name).id;
      const draft: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [
            {
              ...LUNCHES,
              id: lunches.id,
              fields: LUNCHES.fields.map((f) => ({ ...f, id: field(f.name) })),
            },
          ],
          drop_tables: ["visits"],
        },
      });
      if (draft.outcome === "pending") await decide(draft.item.id, "confirm");
      expect((await compiled()).tables.map((t: Any) => t.name)).toEqual(["lunches"]);
      const read = (visibility: unknown): Promise<Any> =>
        pending(s.store, ctx({ visibility }), { id: receipt.deletion.id });
      // Every table: both rows, visits by its name before the drop.
      const all = await read({ kind: "all" });
      expect(all.rows.map((r: Any) => r.table).sort()).toEqual(["home.lunches", "home.visits"]);
      // A range of lunches only (the whole slot now): the lunch's row, not the visit's.
      const scoped = await read({
        kind: "scoped",
        slots: [{ slot: before.slot, tables: [{ table: tableId("lunches") }] }],
      });
      expect(scoped.rows.map((r: Any) => r.table)).toEqual(["home.lunches"]);
      const visit = all.rows.find((r: Any) => r.table === "home.visits");
      expect(JSON.stringify(scoped)).not.toContain(visit.row);
      expect(JSON.stringify(scoped)).not.toContain("visits");
      // A range naming visits by its ID: listed, as before the drop.
      const both = await read({
        kind: "scoped",
        slots: [
          {
            slot: before.slot,
            tables: [{ table: tableId("lunches") }, { table: tableId("visits") }],
          },
        ],
      });
      expect(both.rows).toEqual(all.rows);
    },
    T,
  );

  /** The confirmation's rows as its event lists them, `results/<k>/target` by `k` as a number. */
  const listedRows = (confirmedSeq: number) =>
    read(async (tx) => {
      const r = await tx.query<{ path: string; body: string }>(
        `SELECT path, body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'`,
        [confirmedSeq],
      );
      return r.rows
        .map((x) => ({ k: Number(x.path.split("/")[1]), row: (JSON.parse(x.body) as Any).row }))
        .sort((a, b) => a.k - b.k)
        .map((x) => x.row as string);
    });

  it(
    "rows: the first 50 by k as a number (k = 2 before k = 10), all in totals; the same once executed; never the deleted text or values",
    async () => {
      const ops = Array.from({ length: 55 }, (_, i) => ({
        intent: "insert",
        table: "lunches",
        set: { amount: `${SECRET}-${i}` },
      }));
      await w(ops, { said: SAID });
      const source = await sourceOf(SAID);
      const { binding } = await previewDeletion(s.store, { sources: source });
      const receipt: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: "dc_3",
      });
      const d = await detail(receipt.deletion.id);
      const all = await listedRows(receipt.seq);
      expect(all).toHaveLength(55);
      expect(d.totals.rows).toBe(55);
      expect(d.sources).toEqual(source);
      expect(d.rows).toEqual(all.slice(0, 50).map((row) => ({ table: "home.lunches", row })));
      expect(JSON.stringify(d)).not.toContain(SECRET);
      expect(JSON.stringify(d)).not.toContain("Quokka");
      // Carried out: the same, by IDs.
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: receipt.deletion.id,
        now: "2026-11-12T08:00:00.000Z",
      });
      const done = await detail(receipt.deletion.id);
      expect(done.status).toBe("resolved");
      expect(done.sources).toEqual(source);
      expect(done.rows).toEqual(d.rows);
      // Not read for a list.
      const l = await list({ status: "all" });
      expect(byId(l.items, receipt.deletion.id)).not.toHaveProperty("rows");
      expect(byId(l.items, receipt.deletion.id)).not.toHaveProperty("sources");
    },
    T,
  );

  it(
    "sources: the first 50 in the order of the confirmation's target; the same once cancelled",
    async () => {
      for (let i = 0; i < 55; i++)
        await w([{ intent: "insert", table: "lunches", set: { amount: `${i}` } }], {
          said: `${SAID} ${i}`,
        });
      const all = await sourceOf(SAID);
      expect(all).toHaveLength(55);
      // Asked for in another order than they were written.
      const asked = [...all].reverse();
      const { binding } = await previewDeletion(s.store, { sources: asked });
      const receipt: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: "dc_4",
      });
      const target = await read(async (tx) => {
        const r = await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'target'",
          [receipt.seq],
        );
        const seqs = (JSON.parse(r.rows[0]?.body as string) as { sources: number[] }).sources;
        const m = await tx.query<{ seq: unknown; source_id: string }>(
          "SELECT seq, source_id FROM sources",
        );
        const idOf = new Map(m.rows.map((x) => [Number(x.seq), x.source_id]));
        return seqs.map((q) => idOf.get(q) as string);
      });
      const d = await detail(receipt.deletion.id);
      expect(d.totals.sources).toBe(55);
      expect(d.sources).toEqual(target.slice(0, 50));
      expect(d.rows).toHaveLength(50);
      await resolve(s.store, ctx(), { id: receipt.deletion.id, decision: "cancel" }, { anchor });
      const cancelled = await detail(receipt.deletion.id);
      expect(cancelled.status).toBe("resolved");
      expect(cancelled.sources).toEqual(d.sources);
      expect(cancelled.rows).toEqual(d.rows);
    },
    T,
  );
});

describe("a rename's name before it (SchemaChange.from)", () => {
  it(
    "rename_slot, rename_table and rename_field: the names in the version the draft was written on; in the receipt and the item's details, before and after the switch",
    async () => {
      await w([{ intent: "insert", table: "lunches", set: { amount: "1" } }], { actor: OTHER });
      const c = await compiled();
      const lunches = c.tables.find((t: Any) => t.name === "lunches");
      const field = (name: string) => lunches.fields.find((f: Any) => f.name === name).id;
      const r: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          rename_to: "house",
          tables: [
            {
              ...LUNCHES,
              id: lunches.id,
              name: "meals",
              duplicate_keys: [["spot", "amount"]],
              fields: [
                { ...LUNCHES.fields[0], id: field("amount") },
                { ...LUNCHES.fields[1], id: field("place"), name: "spot" },
                { ...LUNCHES.fields[2], id: field("note") },
              ],
            },
          ],
        },
      });
      const renames = (changes: Any[]) =>
        changes
          .filter((x) => String(x.change).startsWith("rename_"))
          .map((x) => ({ change: x.change, target: x.target, from: x.from }))
          .sort((a, b) => a.change.localeCompare(b.change));
      const expected = [
        { change: "rename_field", target: { table: "meals", field: "spot" }, from: "place" },
        { change: "rename_slot", target: { slot: true, name: "house" }, from: "home" },
        { change: "rename_table", target: { table: "meals" }, from: "lunches" },
      ];
      expect(renames(r.changes)).toEqual(expected);
      // Other changes carry none.
      for (const x of r.changes)
        if (!String(x.change).startsWith("rename_")) expect(x).not.toHaveProperty("from");
      // Waiting for confirmation: the item's details say the same, before and after the switch
      // (then from the draft's base version, not the version before the item's).
      expect(r.outcome).toBe("pending");
      expect(renames((await detail(r.item.id)).changes)).toEqual(expected);
      expect((await decide(r.item.id, "confirm")).schema).toMatchObject({ switched: true });
      expect(renames((await detail(r.item.id)).changes)).toEqual(expected);
    },
    T,
  );
});

describe("sources get: produced at most 50, with produced_total", () => {
  it(
    "the first 50 entries by operation, the total of them; a table dropped since not counted",
    async () => {
      const ops = Array.from({ length: 55 }, (_, i) => ({
        intent: "insert",
        table: "lunches",
        set: { amount: `${i}` },
      }));
      await w(ops, { said: SAID });
      const [id] = await sourceOf(SAID);
      const r: Any = await sources(s.store, ctx(), { mode: "get", id });
      expect(r.produced).toHaveLength(50);
      expect(r.produced_total).toBe(55);
      // By operation, then by row: the first 50 of them.
      const rows = (r.produced as Any[]).map((x) => x.target.row as string);
      expect(rows).toEqual([...rows].sort());
      for (const x of r.produced) expect(x.seq).toBe(r.produced[0].seq);
      // A second write citing the same source on visits, by its reference: listed after.
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "source_ref", id }],
        ops: [{ intent: "insert", table: "visits", set: { what: "v" } }],
      });
      const more: Any = await sources(s.store, ctx(), { mode: "get", id });
      expect(more.produced_total).toBe(56);
      expect(more.produced).toEqual(r.produced);
      // visits dropped: its entry no longer counted.
      const c = await compiled();
      const lunches = c.tables.find((t: Any) => t.name === "lunches");
      const field = (name: string) => lunches.fields.find((f: Any) => f.name === name).id;
      const draft: Any = await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [
            {
              ...LUNCHES,
              id: lunches.id,
              fields: LUNCHES.fields.map((f) => ({ ...f, id: field(f.name) })),
            },
          ],
          drop_tables: ["visits"],
        },
      });
      expect(draft.outcome).toBe("pending");
      expect((await decide(draft.item.id, "confirm")).schema).toMatchObject({ switched: true });
      const after: Any = await sources(s.store, ctx(), { mode: "get", id });
      expect(after.produced_total).toBe(55);
    },
    T,
  );
});
