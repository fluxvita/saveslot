// A whole slot's deletion confirmed, the slot frozen for its grace period (04-contract §17
// `reads.list`, §15 paging): the read audit leaves out what was read of the frozen slot, and a
// paging position expires (`deletion_changed`) only when its read could cover that slot. Through
// the real write, read, schema and deletion paths. Fictional names and values.
//
// Cancelling a whole slot's deletion is not in this version yet: that a cancellation lists the
// reads again, and expires the covering positions once more, is not held here.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  issueConnection,
  type LinkedProvider,
  linkedProviders,
  loadRsql,
  previewDeletion,
  previewSlotDeletion,
  query,
  readsList,
  schemaDraft,
  sources,
  sql,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  slotDeletionEntriesForTests,
  unsupportedProvider,
} from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"9".repeat(26)}`;
const USER = `u_${"2".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const NOTES = {
  name: "notes",
  kind: "base",
  description: "one row per note",
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
};

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => `2026-12-01T09:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
type Visibility = { kind: "all" } | { kind: "scoped"; slots: { slot: string }[] };
const ctx = (actor = USER, visibility: Visibility = { kind: "all" }) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: null,
    visibility: visibility as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

// A whole slot's registry entry is accepted by the anchor stores in tests only (not in this
// version, ../../kernel/src/store/anchor-slot-entries.ts).
let accepting = false;
beforeAll(async () => {
  accepting = slotDeletionEntriesForTests(true);
  await loadRsql();
  s = await openReusable("saveslot-slot-deletion-grace-reads-");
}, T);
afterAll(async () => {
  slotDeletionEntriesForTests(accepting);
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-grace-reads-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  for (const slot of ["diary", "ledger"]) {
    await schemaDraft(s.store, ctx(), {
      document: { slot, base_version: null, timezone: "UTC", tables: [NOTES] },
    });
    // Three notes each, each said by the user (a source each).
    for (const n of [1, 2, 3])
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: `${slot} note ${n}` }],
        ops: [{ intent: "insert", table: `${slot}.notes`, set: { what: `${slot}-${n}` } }],
      });
  }
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const slotId = async (name: string) =>
  (
    await s.store.read(
      async (tx) =>
        (
          await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name])
        ).rows,
    )
  )[0]?.id as string;
/** Confirms the deletion of the whole slot `name`, freezing it. */
const freeze = async (name: string) => {
  const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: await slotId(name) });
  return confirmSlotDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${name}` });
};
/** The code and reason a read is refused with; "given" when it is not refused. */
const outcome = (p: Promise<unknown>) =>
  p.then(
    () => "given",
    (e: { code?: string; detail?: { reason?: string } }) => {
      if (e.code === undefined) throw e;
      return [e.code, e.detail?.reason];
    },
  );

describe("reads.list during a whole slot's grace period (04-contract §17)", () => {
  it(
    "leaves out a read of the frozen slot only, and what a read of both read of it",
    async () => {
      await query(s.store, ctx(), { table: "diary.notes" });
      await query(s.store, ctx(), { table: "ledger.notes" });
      await sql(s.store, ctx(), {
        sql: "SELECT what FROM diary.notes UNION ALL SELECT what FROM ledger.notes",
      });
      const tables = (r: Any) =>
        [...new Set((r.rows ?? []).map((x: Any) => x.target.table))].sort();
      const before = (await readsList(s.store, ctx(), {})) as Any;
      const mine = (r: Any) =>
        r.reads
          .filter((x: Any) => x.operation === "query" || x.operation === "sql")
          .map((x: Any) => ({
            operation: x.operation,
            slot: x.slot,
            table: x.table,
            tables: tables(x),
          }));
      expect(mine(before)).toEqual([
        {
          operation: "sql",
          slot: undefined,
          table: undefined,
          tables: ["diary.notes", "ledger.notes"],
        },
        { operation: "query", slot: "ledger", table: "ledger.notes", tables: ["ledger.notes"] },
        { operation: "query", slot: "diary", table: "diary.notes", tables: ["diary.notes"] },
      ]);
      const sqlBefore = before.reads.find((x: Any) => x.operation === "sql");
      expect(sqlBefore.rows_total).toBe(6);

      await freeze("diary");
      const after = (await readsList(s.store, ctx(), {})) as Any;
      expect(mine(after)).toEqual([
        { operation: "sql", slot: undefined, table: undefined, tables: ["ledger.notes"] },
        { operation: "query", slot: "ledger", table: "ledger.notes", tables: ["ledger.notes"] },
      ]);
      // The mixed read: its rows of the frozen slot not listed nor counted.
      const sqlAfter = after.reads.find((x: Any) => x.operation === "sql");
      expect(sqlAfter.rows_total).toBe(3);
      expect(sqlAfter.read).toBe(sqlBefore.read);
      // Nothing listed reads the frozen slot, and `total` counts what is listed.
      expect(JSON.stringify(after.reads)).not.toContain("diary");
      expect(after.total).toBe(after.reads.length);
      // The read of the frozen slot only (and the deletion's own preview of it) left out.
      const ids = new Set(after.reads.map((x: Any) => x.read));
      const gone = before.reads.filter((x: Any) => !ids.has(x.read));
      expect(gone.map((x: Any) => x.operation)).toEqual(["query"]);
      expect(gone[0].slot).toBe("diary");
      // Each reader's latest: the same reads left out.
      const latest = (await readsList(s.store, ctx(), { per_connection: 50 })) as Any;
      expect(latest.reads.map((x: Any) => x.read).sort()).toEqual([...ids].sort());
      expect(latest.total).toBe(after.reads.length);
      // The frozen slot named: not found.
      expect(await outcome(readsList(s.store, ctx(), { slot: "diary" }))).toEqual([
        "not_found",
        "slot",
      ]);
    },
    T,
  );
});

describe("reads.list during the grace period of a slot created with a linked table (04-contract §17)", () => {
  // A provider standing in for one: nights from a watch.
  const provider: LinkedProvider = {
    ...unsupportedProvider(),
    resolve: async () => ({
      outcome: "resolved",
      resolution: {
        fields: [
          { name: "start_at", type: "zoned_datetime", description: "when the night began" },
          { name: "minutes", type: "integer", description: "how long it lasted" },
        ],
        time: { type: "event", field: "start_at" },
        structure_version: "1",
      },
    }),
    read: async () => ({
      outcome: "rows",
      rows: [{ start_at: "2026-11-30T23:00:00+00:00[UTC]", minutes: "420" }],
      filtered: [],
    }),
  };
  const linked = linkedProviders({ channels: provider });

  it(
    "leaves out a read of its linked table, and the linked table from a read of both slots, on every page",
    async () => {
      // The linked table is in the slot's first version: the creating switch writes no catalog
      // row for it (it has no physical table).
      await schemaDraft(
        s.store,
        ctx(),
        {
          document: {
            slot: "watch",
            base_version: null,
            timezone: "UTC",
            tables: [
              NOTES,
              {
                name: "sleep",
                kind: "linked",
                description: "nights, from the watch",
                link: { provider: "channels", target: "watch/sleep" },
              },
            ],
          },
        },
        { linked },
      );
      const alone = (await query(s.store, ctx(), { table: "watch.sleep" }, undefined, {
        linked,
      })) as Any;
      expect(alone.total).toBe(1);
      const mixed = (await sql(
        s.store,
        ctx(),
        { sql: "SELECT n.what, w.minutes FROM ledger.notes AS n CROSS JOIN watch.sleep AS w" },
        { linked },
      )) as Any;
      expect(mixed.rows).toHaveLength(3);
      const before = (await readsList(s.store, ctx(), {})) as Any;
      const linkedRead = before.reads.find(
        (x: Any) => x.operation === "query" && x.table === "watch.sleep",
      );
      expect(linkedRead).toBeDefined();
      const mixedRead = before.reads.find((x: Any) => x.operation === "sql");
      expect(JSON.stringify(mixedRead)).toContain("watch.sleep");

      await freeze("watch");
      // A read after the confirmation: a later page of `reads.list` is checked against the state
      // its first page's last record read, which would otherwise predate the deletion.
      await query(s.store, ctx(), { table: "ledger.notes" });
      /** Every read listed, page by page, one a page. */
      const paged = async () => {
        const all: Any[] = [];
        let page = (await readsList(s.store, ctx(), { limit: 1 })) as Any;
        const total = page.total;
        for (;;) {
          all.push(...page.reads);
          if (page.next_position === undefined) break;
          page = (await readsList(s.store, ctx(), {
            limit: 1,
            position: page.next_position,
          })) as Any;
        }
        return { total, reads: all };
      };
      const after = await paged();
      const latest = (await readsList(s.store, ctx(), { per_connection: 50 })) as Any;
      for (const r of [after, latest]) {
        const ids = r.reads.map((x: Any) => x.read);
        expect(ids).not.toContain(linkedRead.read);
        expect(r.total).toBe(r.reads.length);
        // Nothing listed names the frozen slot, by its name or by a raw table ID.
        const text = JSON.stringify(r.reads);
        expect(text).not.toContain("watch");
        expect(text).not.toMatch(/"t\d+"/);
        // The read of both slots stays, with what it read of the other slot only.
        const m = r.reads.find((x: Any) => x.read === mixedRead.read);
        expect(m).toBeDefined();
        expect(JSON.stringify(m)).toContain("ledger.notes");
      }
      // Two pages of one: the read of both slots and the later one; the read of the frozen slot's
      // linked table left out.
      expect(before.reads).toHaveLength(2);
      expect(after.reads).toHaveLength(2);
    },
    T,
  );
});

describe("a paging position across a whole slot's deletion confirmed (04-contract §15)", () => {
  /** Pages once, freezes `diary`, and pages on with the position. */
  const across = async (read: (p: Record<string, unknown>) => Promise<unknown>, params: Any) => {
    const first = (await read(params)) as Any;
    expect(first.next_position).toEqual(expect.any(String));
    await freeze("diary");
    return outcome(read({ ...params, position: first.next_position }));
  };

  it(
    "a connection whose range is the other slot only: its next page goes on",
    async () => {
      const ledger = await slotId("ledger");
      const c = await issueConnection(s.store, ctx(), {
        name: "desk",
        slots: [ledger as never],
        via: "token",
      });
      const as = () => ctx(c.id, { kind: "scoped", slots: [{ slot: ledger }] });
      expect(await across((p) => query(s.store, as(), p), { table: "notes", limit: 1 })).toBe(
        "given",
      );
    },
    T,
  );

  it(
    "a connection whose range is the other slot only, its read confined to no slot: its next page goes on",
    async () => {
      // Its range alone keeps the deletion from it: a sources list without a slot filter could
      // cover any slot, but not one outside the caller's range (04-contract §15).
      const ledger = await slotId("ledger");
      const c = await issueConnection(s.store, ctx(), {
        name: "desk",
        slots: [ledger as never],
        via: "token",
      });
      const as = () => ctx(c.id, { kind: "scoped", slots: [{ slot: ledger }] });
      expect(await across((p) => sources(s.store, as(), p), { limit: 1 })).toBe("given");
    },
    T,
  );

  it(
    "a connection whose range has the frozen slot, its read confined to no slot: handle_expired (deletion_changed)",
    async () => {
      // Its range includes the frozen slot, and a sources list without a slot filter could cover
      // it (04-contract §15): the whole slot's deletion expires its position.
      const both = [await slotId("diary"), await slotId("ledger")].sort();
      const c = await issueConnection(s.store, ctx(), {
        name: "desk",
        slots: both as never,
        via: "token",
      });
      const as = () => ctx(c.id, { kind: "scoped", slots: both.map((slot) => ({ slot })) });
      expect(await across((p) => sources(s.store, as(), p), { limit: 1 })).toEqual([
        "handle_expired",
        "deletion_changed",
      ]);
    },
    T,
  );

  it(
    "a user listing sources with no slot filter: handle_expired (deletion_changed)",
    async () => {
      expect(await across((p) => sources(s.store, ctx(), p), { limit: 1 })).toEqual([
        "handle_expired",
        "deletion_changed",
      ]);
    },
    T,
  );

  it(
    "a user's reads confined to the other slot (a table, a slot filter, SQL naming it): go on",
    async () => {
      // Restricted SQL reads the tables as they are now: any operation since its first page
      // expires its position (`expired`, 04-contract §15), the deletion's confirmation too. Not
      // as a deletion changed (`deletion_changed`, checked before it): the deletion is not one it
      // could see.
      const pages = [
        [(p: Any) => query(s.store, ctx(), p), { table: "ledger.notes", limit: 1 }, "given"],
        [(p: Any) => sources(s.store, ctx(), p), { slot: "ledger", limit: 1 }, "given"],
        [
          (p: Any) => sql(s.store, ctx(), p),
          { sql: "SELECT what FROM ledger.notes ORDER BY what", max_rows: 1 },
          ["handle_expired", "expired"],
        ],
      ] as const;
      const firsts: Any[] = [];
      for (const [read, params] of pages) {
        const first = (await read(params)) as Any;
        expect(first.next_position).toEqual(expect.any(String));
        firsts.push(first);
      }
      await freeze("diary");
      for (const [i, [read, params, expected]] of pages.entries())
        expect(await outcome(read({ ...params, position: firsts[i].next_position }))).toEqual(
          expected,
        );
    },
    T,
  );

  it(
    "a privacy deletion confirmed in the other slot still expires them",
    async () => {
      const first = (await query(s.store, ctx(), { table: "ledger.notes", limit: 1 })) as Any;
      const source = await s.store.read(async (tx) => {
        const r = await tx.query<{ source_id: string }>(
          `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
           WHERE c.path = 'text' AND c.body LIKE '%ledger note 3%'`,
        );
        return r.rows[0]?.source_id as string;
      });
      const { binding } = await previewDeletion(s.store, { sources: [source] });
      await confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_privacy_0001" });
      expect(
        await outcome(
          query(s.store, ctx(), {
            table: "ledger.notes",
            limit: 1,
            position: first.next_position,
          }),
        ),
      ).toEqual(["handle_expired", "deletion_changed"]);
    },
    T,
  );
});
