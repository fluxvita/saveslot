// The pending deletions a migration's build reads once (kernel pending/pending-targets.ts
// `pinPendingTargets`): a build over many entities reads them once, not once per entity; and what a
// transaction read is that transaction's only, so a later one sees a deletion confirmed after it.
// Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  type ReadTx,
  resolve,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { pinPendingTargets, readPendingTargets } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"9".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the budget over time",
  time: { type: "state", granularity: "date" },
  fields: [{ name: "amount", type: "decimal", required: true, description: "a", scale: 2 }],
};
/** A table the switch leaves alone, for a deletion after it. */
const NOTES = {
  name: "notes",
  kind: "base",
  description: "notes",
  time: { type: "none" },
  fields: [{ name: "text", type: "text", required: true, description: "t" }],
};
/** The statement that reads the pending deletions (`readPendingTargets`). */
const PENDING = "FROM deletions WHERE state = 'pending'";

let s: ReusableStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-pending-pin-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);

it(
  "a build over many entities reads the pending deletions once; a transaction after it sees a deletion confirmed since",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "saveslot-pending-pin-anchor-"));
    try {
      const anchor = openFileAnchorStore(join(dir, "anchor.json"));
      await createTenant(s.store, ctx());
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: null,
          timezone: "UTC",
          tables: [BUDGET, NOTES],
        },
      });
      // Six entities, each on its own words.
      const entities: string[] = [];
      for (let i = 0; i < 6; i++) {
        const r: Any = await write(s.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text: `budget ${i}` }],
          ops: [
            {
              table: "budget",
              intent: "insert",
              valid_from: "2026-10-01",
              set: { amount: String(i + 1) },
            },
          ],
        } as never);
        entities.push(r.ops[0].target.entity as string);
      }
      const [first] = entities as [string];
      const noted = async (text: string): Promise<string> => {
        const r: Any = await write(s.store, ctx(), {
          sv: 1,
          evidence: [{ kind: "user_message", text }],
          ops: [{ table: "notes", intent: "insert", set: { text: "one" } }],
        } as never);
        return r.ops[0].target.row;
      };
      const noteRow = await noted("a note");
      const otherRow = await noted("another one");
      const sourceOf = async (text: string) =>
        (
          await s.store.read((tx) =>
            tx.query<{ source_id: string }>(
              "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
              [`%${text}"%`],
            ),
          )
        ).rows[0]?.source_id as string;
      const del = async (text: string, handle: string) => {
        const { binding } = (await previewDeletion(s.store, {
          sources: [await sourceOf(text)],
        })) as Any;
        await confirmDeletion(s.store, anchor, ctx(), { binding, handle });
      };
      const tableOf = async (row: string) =>
        (
          await s.store.read((tx) =>
            tx.query<{ t: string }>(
              "SELECT target_table AS t FROM log_events WHERE type = 'write.base' AND target_row = $1 LIMIT 1",
              [row],
            ),
          )
        ).rows[0]?.t as string;
      /** What a transaction that pins the pending deletions reads of `row`. */
      const pinnedOn = async (row: string) => {
        const table = await tableOf(row);
        return s.store.read(async (tx: ReadTx) => {
          pinPendingTargets(tx);
          return (await readPendingTargets(tx)).on(table, row)?.deletions.length ?? 0;
        });
      };
      // Of a row the switch leaves alone: one on a table it rebuilds holds the switch up.
      await del("a note", "dc_first");
      expect(await pinnedOn(noteRow)).toBe(1);
      expect(await pinnedOn(otherRow)).toBe(0);
      expect(await pinnedOn(first)).toBe(0);

      // The build, its statements counted: one read of the pending deletions for six entities
      // (and one before it, in the confirmation's own transaction).
      let reads = 0;
      // Every other member as the transaction's own (bound to it: it keeps private state).
      const counted = (tx: Any) =>
        new Proxy(tx, {
          get(t, k) {
            if (k === "query")
              return (sql: string, params?: unknown[]) => {
                if (sql.includes(PENDING)) reads++;
                return t.query(sql, params);
              };
            const v = Reflect.get(t, k, t);
            return typeof v === "function" ? v.bind(t) : v;
          },
        });
      const store: TenantStore = Object.assign(Object.create(s.store) as TenantStore, {
        write: <R>(fn: (tx: never) => Promise<R>) =>
          s.store.write((tx) => fn(counted(tx) as never)),
      });
      const d: Any = await schemaDraft(store, ctx(), {
        document: {
          slot: "home",
          base_version: 1,
          timezone: "UTC",
          tables: [
            NOTES,
            {
              ...BUDGET,
              fields: [
                ...BUDGET.fields,
                {
                  name: "owner",
                  type: "text",
                  required: true,
                  description: "whose",
                  backfill: { const: "me" },
                },
              ],
            },
          ],
        },
      });
      reads = 0;
      const done: Any = await resolve(store, ctx(), {
        id: d.item.id,
        decision: "confirm",
        item_ver: d.item.item_ver,
      } as never);
      expect(done.schema).toEqual({ switched: true, sv: 2, source_deletion_lost: ["budget"] });
      expect(reads).toBe(2);

      // A deletion confirmed after the build (of a row the switch left alone: a deletion on a row
      // holding a schema constant is refused in this version): a transaction after it sees it.
      await del("another one", "dc_note");
      expect(await pinnedOn(otherRow)).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  T,
);
