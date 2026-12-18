// A deleted write's dates are not left readable in an item's entries once the deletion is carried
// out (09-event-format §3.5, §5.8). A conflict item's scope can end where another write's stretch
// starts, its candidate written to the next change: its deps name the candidate only, and deleting
// the other write restates the candidate's own span (its end came from that write), so the scope is
// listed with it, and the item's refresh gives a scope without that end (#1131). Fictional IDs and
// values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  type ReadTx,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
const C = `ci_${"4".repeat(26)}`;

const PLANS = {
  name: "plans",
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "title", type: "text", required: true, description: "what" },
    { name: "note", type: "text", description: "an aside" },
  ],
};

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const ctx = (actor: string = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
const w = (actor: string, ops: unknown[], evidence: string): Promise<Any> =>
  write(s.store, ctx(actor), {
    sv: 1,
    evidence: [{ kind: "user_message", text: evidence }],
    ops,
  });
const sourceId = (text: string) =>
  s.store.read(async (tx: ReadTx) => {
    const r = await tx.query<{ source_id: string }>(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    );
    return r.rows[0]?.source_id as string;
  });
/** The unremoved `scope_valid` blocks, as `<seq> <path>` with their spans. */
const scopes = () =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        "SELECT seq, path, body FROM log_content WHERE removed_by IS NULL AND path = 'scope_valid' ORDER BY seq",
      )
    ).rows.map((x: Any) => ({ at: `${Number(x.seq)} ${x.path}`, spans: JSON.parse(x.body).spans })),
  );
/** Unremoved blocks anywhere holding `text`. */
const anyHolding = (text: string) =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        "SELECT seq, path FROM log_content WHERE removed_by IS NULL AND body LIKE $1",
        [`%${text}%`],
      )
    ).rows.map((x: Any) => `${Number(x.seq)} ${x.path}`),
  );
const deleteAndListed = async (text: string) => {
  const p: Any = await previewDeletion(s.store, { sources: [await sourceId(text)] });
  const c: Any = await confirmDeletion(s.store, anchor, ctx(), {
    binding: p.binding,
    handle: "dc_test",
  });
  const positions = await s.store.read(async (tx) => {
    const r = await tx.query<{ body: string }>(
      "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions' ORDER BY c.seq DESC LIMIT 1",
    );
    return (JSON.parse(r.rows[0]?.body ?? "[]") as Any[]).map((x) => `${x.seq} ${x.path}`);
  });
  return { id: c.deletion.id as string, positions };
};
const execute = (id: string) =>
  executeDeletion(s.store, anchor, {
    tenant: TENANT as never,
    id,
    now: "2026-11-30T09:00:00.000Z" as never,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-item-ends-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-item-ends-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [PLANS] },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const D = `ci_${"5".repeat(26)}`;

it(
  "a conflict's candidate ending where another write starts; that write deleted, the scope keeps none of its dates",
  async () => {
    // A from 09-01; C, having seen A, from 11-01; B, having seen C, on [10-01, 10-20); D, having
    // seen C but not B, from 09-15 to the next change, 11-01 (C's start): a conflict with B, whose
    // scope ends at C's start.
    const a = await w(
      A,
      [{ intent: "insert", table: "plans", valid_from: "2026-09-01", set: { title: "aval" } }],
      "A from september",
    );
    const on = { table: "plans", entity: a.ops[0].target.entity as string };
    const c = await w(
      C,
      [
        {
          intent: "update",
          ...on,
          ver: a.ops[0].ver,
          valid_from: "2026-11-01",
          set: { title: "cval" },
        },
      ],
      "C from november",
    );
    await w(
      B,
      [
        {
          intent: "update",
          ...on,
          ver: c.ops[0].ver,
          valid_from: "2026-10-01",
          valid_to: "2026-10-20",
          set: { title: "bval" },
        },
      ],
      "B for october",
    );
    const d = await w(
      D,
      [
        {
          intent: "update",
          ...on,
          ver: c.ops[0].ver,
          valid_from: "2026-09-15",
          set: { title: "dval" },
        },
      ],
      "D from mid september",
    );
    expect(d.pending?.[0]?.type).toBe("conflict");
    const [scope] = await scopes();
    expect(scope?.spans).toEqual([{ from: "2026-09-15", to: "2026-11-01" }]);
    // Deleting C's words: D's span, whose end came from C, is restated, and the scope with it.
    const del = await deleteAndListed("C from november");
    const dBase = d.seq + 2;
    expect(del.positions).toEqual(
      expect.arrayContaining([`${dBase} span/f1/0`, scope?.at as string]),
    );
    await execute(del.id);
    // Carried out: the item, refreshed, has a scope from 09-15 with no end, and C's start is
    // nowhere.
    expect((await scopes()).map((x) => x.spans)).toEqual([[{ from: "2026-09-15" }]]);
    expect(await anyHolding("2026-11-01")).toEqual([]);
  },
  T,
);
