// A replay in one call of `applyEvents` where a write's head is asked for after a deletion's
// confirmation and its cancellation (apply/apply.ts `headEventOf`): the head kept since the write was
// applied is dropped at each deletion event, so what asks for it after one reads it from the log as
// the log then gives it, a block the confirmation held included. One write with both ends on a state
// table, its words deleted and the deletion cancelled: the confirmation and the cancellation each
// read the interval its head recorded (`ops/<i>/valid`). Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  query,
  reconcileLog,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, expect, it } from "vitest";
import type { PgliteTenantStore } from "./backend.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const PLANS = {
  name: "plans",
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [{ name: "x", type: "text", required: true, description: "one line" }],
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let second = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++second * 1000).toISOString(),
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-head-after-deletion-");
  scratch = await openReusable("saveslot-head-after-deletion-scratch-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-head-after-deletion-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
}, T);

/** The reads of event `seq` alone (`readEvents(tx, seq, seq)`) that `fn` sends through `store`. */
async function readsOfEvent(store: PgliteTenantStore, seq: number, fn: () => Promise<unknown>) {
  let reads = 0;
  const counted = (tx: Any): Any =>
    new Proxy(tx, {
      get(target, key, receiver) {
        const v = Reflect.get(target, key, receiver);
        if (key !== "query") return typeof v === "function" ? v.bind(target) : v;
        return (sql: string, params?: unknown[], ...rest: unknown[]) => {
          if (
            /^\s*SELECT seq, header FROM log_events WHERE seq BETWEEN/.test(sql) &&
            Number(params?.[0]) === seq &&
            Number(params?.[1]) === seq
          )
            reads++;
          return v.call(target, sql, params, ...rest);
        };
      },
    });
  const own = { write: store.write, read: store.read };
  const writable = store as unknown as Record<keyof typeof own, Any>;
  writable.write = (f: Any) => own.write.call(store, (tx: Any) => f(counted(tx)));
  writable.read = (f: Any) => own.read.call(store, (tx: Any) => f(counted(tx)));
  try {
    await fn();
  } finally {
    Object.assign(writable, own);
  }
  return reads;
}

const said = (text: string) => [{ kind: "user_message", text }];
const rowsOf = async () =>
  (
    (await query(s.store, ctx(), {
      table: "plans",
      valid_during: ["2026-01-01", null],
    } as never)) as Any
  ).rows
    .map((r: Any) => [r.valid_from, r.valid_to ?? null, r.values.x])
    .sort();

it(
  "a corroboration's words deleted and the deletion cancelled, replayed in one call",
  async () => {
    await s.reset();
    await createTenant(s.store, ctx());
    await schemaDraft(s.store, ctx(), {
      document: { slot: "home", base_version: null, timezone: "UTC", tables: [PLANS] },
    });
    // One write on the entity, so that the deletion and its cancellation ask for its head alone.
    const written = (await write(s.store, ctx(), {
      sv: 1,
      evidence: said("PLAN-A-SAID"),
      ops: [
        {
          table: "plans",
          intent: "insert",
          valid_from: "2026-11-03",
          valid_to: "2026-11-06",
          set: { x: "a" },
        },
      ],
    } as never)) as Any;
    expect(written.status).toBe("saved");
    const head = await s.store.read(async (tx) =>
      Number(
        (
          await tx.query<{ seq: unknown }>(
            "SELECT max(seq) AS seq FROM log_events WHERE type = 'write.head'",
          )
        ).rows[0]?.seq,
      ),
    );
    const was = await rowsOf();

    const source = await s.store.read(
      async (tx) =>
        (
          await tx.query<{ source_id: string }>(
            `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
             WHERE c.path = 'text' AND c.body LIKE '%PLAN-A-SAID%'`,
          )
        ).rows[0]?.source_id as string,
    );
    const { binding } = await previewDeletion(s.store, { sources: [source] });
    const d = (await confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_1" })) as Any;
    const id = d.deletion.id as string;
    await cancelDeletion(s.store, anchor, ctx() as never, {
      id,
      request: { content: JSON.stringify({ id, decision: "cancel" }) },
    });
    expect(await rowsOf()).toEqual(was);

    // The whole log replayed into an empty store in one batch, so in one call of `applyEvents`.
    await scratch.reset();
    let mismatches: unknown;
    const reads = await readsOfEvent(scratch.store, head, async () => {
      mismatches = (await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches;
    });
    expect(mismatches).toEqual([]);
    // The write's head, applied in that call and asked for after the deletion's events, is read
    // from the log there, not taken as the call kept it before the confirmation.
    expect(reads).toBeGreaterThan(0);
  },
  T,
);
