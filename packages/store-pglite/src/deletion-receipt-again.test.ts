// A deletion's and a cancellation's receipt sent again (04-contract
// «A deletion's or a cancellation's receipt sent again»), one case for each
// part a deletion since can take: a row's version, its own carrying out and another deletion's; the
// count of the writes put in effect, which another deletion pending does not lower and one carried
// out may make unknown; what confirming a write would change; the order of the items superseded.
// What is not known is said so, and never told as none or gone. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendImportEvent,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  type ReadTx,
  readTail,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";
import { notToldAlike } from "./testing/sent-again.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;

const LUNCHES = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  fields: [
    { name: "amount", type: "text", required: true, description: "what it cost" },
    { name: "place", type: "text", description: "where" },
  ],
};

let s: ReusableStore;
let anchor: AnchorStore;
let dir: string;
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
const w = (ops: unknown[], evidence: string): Promise<Any> =>
  write(s.store, ctx(A), { sv: 1, evidence: [{ kind: "user_message", text: evidence }], ops });
const sourceId = async (text: string) =>
  (
    (await s.store.read((tx: ReadTx) =>
      tx.query(
        `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
         WHERE c.path = 'text' AND c.body LIKE $1`,
        [`%"${text}"%`] as never,
      ),
    )) as Any
  ).rows[0]?.source_id as string;

interface Sent {
  readonly id: string;
  readonly first: Any;
  readonly again: () => Promise<Any>;
}
/** Deletes the words `texts`; `again` sends the same confirmation. */
async function remove(...texts: string[]): Promise<Sent> {
  const { binding } = await previewDeletion(s.store, {
    sources: await Promise.all(texts.map(sourceId)),
  });
  const again = () =>
    confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: `dc_${texts.join("_")}`,
    }) as Promise<Any>;
  const first = await again();
  return { id: first.deletion.id, first, again };
}
async function cancel(d: Sent): Promise<Sent> {
  const again = () =>
    resolve(
      s.store,
      ctx(),
      { id: d.id, decision: "cancel" } as never,
      {
        anchor,
      } as never,
    ) as Promise<Any>;
  return { id: d.id, first: await again(), again };
}
const carryOut = (d: Sent) =>
  executeDeletion(s.store, anchor, {
    tenant: TENANT as never,
    id: d.id,
    now: ctx().now as never,
  });
/** The receipt sent again, nothing of it told otherwise than the first. */
async function sentAgain(d: Sent): Promise<Any> {
  const again = await d.again();
  expect(again.replayed).toBe(true);
  expect(notToldAlike(d.first, again)).toEqual([]);
  return again;
}

/** The event an import of the tenant's own export appends: one restore more. */
async function imported(): Promise<void> {
  const tail = await s.store.read(readTail);
  const now = ctx().now;
  await appendImportEvent(s.store, {
    user: USER as never,
    tenant: `tn_${"9".repeat(26)}` as never,
    now,
    node: `n_${"5".repeat(26)}` as never,
    manifest: {
      saveslot_export: 1,
      tenant_id: TENANT,
      event_format: 1,
      restore_count: 0,
      upto: tail?.seq,
      upto_hash: tail?.hash,
      events: tail?.seq,
      exported_at: now,
      pending_deletions: "placeholder",
    } as never,
  });
}

const plan = (from: string, to: string, set: object, entity?: string, ver?: string) => ({
  intent: entity === undefined ? "insert" : "update",
  table: "plans",
  ...(entity !== undefined ? { entity } : {}),
  ...(ver !== undefined ? { ver } : {}),
  valid_from: from,
  valid_to: to,
  set,
});

beforeAll(async () => {
  s = await openReusable("saveslot-receipt-again-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-receipt-again-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A]);
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "plans",
          kind: "base",
          description: "a plan over time",
          time: { type: "state", granularity: "date" },
          fields: [
            { name: "note", type: "text", description: "a note" },
            { name: "place", type: "text", description: "where" },
          ],
        },
        LUNCHES,
      ],
    },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the version of a row", () => {
  it(
    "the deletion gave it: still given once it is carried out",
    async () => {
      const r = await w([{ intent: "insert", table: "lunches", set: { amount: "12" } }], "lunch");
      const row = r.ops[0].target.row;
      await w([{ intent: "correct", table: "lunches", row, set: { place: "park" } }], "place");
      const d = await remove("place");
      expect(d.first.rows).toMatchObject([
        { result: "kept_fields_cleared", ver: expect.any(String) },
      ]);
      await sentAgain(d);
      await carryOut(d);
      const again = await sentAgain(d);
      expect(again.rows[0].ver).toBe(d.first.rows[0].ver);
      expect(again.omitted).not.toContain("deleted_content");
    },
    T,
  );

  it(
    "a row deleted whole: neither a version nor that it is not known",
    async () => {
      await w([{ intent: "insert", table: "lunches", set: { amount: "12" } }], "lunch");
      const d = await remove("lunch");
      await carryOut(d);
      const [row] = (await sentAgain(d)).rows;
      expect(row.result).toBe("deleted");
      expect(row).not.toHaveProperty("ver");
      expect(row).not.toHaveProperty("ver_unknown");
    },
    T,
  );

  it(
    "after a cancellation: given while a later deletion is pending and once that is cancelled, not known once it is carried out",
    async () => {
      const r = await w([{ intent: "insert", table: "lunches", set: { amount: "12" } }], "lunch");
      const row = r.ops[0].target.row;
      await w([{ intent: "correct", table: "lunches", row, set: { place: "park" } }], "place");
      const c = await cancel(await remove("place"));
      expect(c.first.cancelled.rows).toMatchObject([{ ver: expect.any(String) }]);
      const back = await cancel(await remove("place"));
      expect((await sentAgain(c)).cancelled.rows).toEqual(c.first.cancelled.rows);
      const later = await remove("place");
      expect((await sentAgain(c)).cancelled.rows).toEqual(c.first.cancelled.rows);
      await carryOut(later);
      for (const x of [c, back]) await sentAgain(x);
    },
    T,
  );
});

describe("the version of a row whose field goes back", () => {
  it(
    "its correction deleted: still given once it is carried out",
    async () => {
      const r = await w([{ intent: "insert", table: "lunches", set: { amount: "12" } }], "lunch");
      const row = r.ops[0].target.row;
      await w([{ intent: "correct", table: "lunches", row, set: { amount: "13" } }], "thirteen");
      const d = await remove("thirteen");
      expect(d.first.rows).toMatchObject([{ result: "fields_reverted", ver: expect.any(String) }]);
      await carryOut(d);
      expect((await sentAgain(d)).rows).toMatchObject([{ ver: d.first.rows[0].ver }]);
    },
    T,
  );

  it(
    "its correction deleted, the row revoked since: not among the rows",
    async () => {
      const r = await w([{ intent: "insert", table: "lunches", set: { amount: "12" } }], "lunch");
      const row = r.ops[0].target.row;
      await w([{ intent: "correct", table: "lunches", row, set: { amount: "13" } }], "thirteen");
      await w([{ intent: "revoke", table: "lunches", row }], "never mind");
      const d = await remove("thirteen");
      expect(d.first.rows).toEqual([]);
      await carryOut(d);
      await sentAgain(d);
    },
    T,
  );

  it(
    "after an import: the version of then, in the deletion's receipt and the cancellation's",
    async () => {
      const r = await w([{ intent: "insert", table: "lunches", set: { amount: "12" } }], "lunch");
      const row = r.ops[0].target.row;
      await w([{ intent: "correct", table: "lunches", row, set: { place: "park" } }], "place");
      const c = await remove("place");
      const back = await cancel(c);
      const d = await remove("place");
      await imported();
      expect((await sentAgain(d)).rows).toMatchObject([{ ver: d.first.rows[0].ver }]);
      expect((await sentAgain(back)).cancelled.rows).toEqual(back.first.cancelled.rows);
    },
    T,
  );
});

describe("the writes put in effect", () => {
  // One write is a candidate in an item for each of its two fields; the deletion clears the conflict
  // of one. The other item is refreshed or not, and the write is counted once, for the first.
  it(
    "a write of two fields, one in effect and the other still a candidate: one",
    async () => {
      const r = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "3", place: "p0" } }],
        "first",
      );
      const { row } = r.ops[0].target;
      const on = (set: object, more: object = {}) => ({
        intent: "update",
        table: "lunches",
        row,
        set,
        ...more,
      });
      const ver = r.ops[0].ver;
      await w([on({ amount: "5" })], "five");
      await w([on({ place: "park" })], "park");
      await w([on({ place: "bar" }, { ver })], "bar");
      await w([on({ amount: "9", place: "home" }, { ver })], "nine");
      const d = await remove("five", "bar");
      expect(d.first.now_effective_total).toBe(1);
      const again = await sentAgain(d);
      expect(again.now_effective_total).toBe(1);
      await carryOut(d);
      await sentAgain(d);
    },
    T,
  );

  it(
    "the same over time, where the item of the other field is refreshed for its days: one",
    async () => {
      const r = await w([plan("2026-11-05", "2026-11-11", { note: "3", place: "p0" })], "first");
      const entity = r.ops[0].target.entity as string;
      const ver = r.ops[0].ver as string;
      await w([plan("2026-11-05", "2026-11-09", { note: "5" }, entity)], "five");
      await w([plan("2026-11-05", "2026-11-11", { place: "park" }, entity)], "park");
      await w(
        [plan("2026-11-05", "2026-11-11", { note: "9", place: "home" }, entity, ver)],
        "nine",
      );
      const d = await remove("five");
      expect(d.first.now_effective_total).toBe(1);
      expect((await sentAgain(d)).now_effective_total).toBe(1);
    },
    T,
  );

  /** 3; then 5 on part of it; then a write of 9 there that saw only the 3: a candidate. */
  async function conflict() {
    const first = await w([plan("2026-11-05", "2026-11-11", { note: "3" })], "three");
    const entity = first.ops[0].target.entity as string;
    await w([plan("2026-11-05", "2026-11-09", { note: "5" }, entity)], "five");
    const r = await w(
      [plan("2026-11-05", "2026-11-09", { note: "9" }, entity, first.ops[0].ver)],
      "nine",
    );
    return { entity, ver: first.ops[0].ver as string, item: r.pending?.[0]?.id as string };
  }

  it(
    "as many while its words are pending deletion, and once the deletion itself is carried out",
    async () => {
      await conflict();
      const d = await remove("five");
      expect(d.first.now_effective_total).toBe(1);
      await sentAgain(d);
      const other = await remove("nine");
      const pending = await sentAgain(d);
      expect(pending.now_effective_total).toBe(d.first.now_effective_total);
      await cancel(other);
      await carryOut(d);
      const after = await sentAgain(d);
      expect(after.now_effective_total).toBe(d.first.now_effective_total);
    },
    T,
  );

  // What is restated is whether the entity is there, which an item numbers by `existence`, not `k`.
  it.each(["closed by the deletion", "overwritten before"])(
    "an awaiting undo of whether an entity is there, its item %s: one",
    async (item) => {
      const e = await w([plan("2026-11-01", "2026-12-01", { note: "x" })], "there");
      const entity = e.ops[0].target.entity as string;
      const on = { table: "plans", entity, valid_from: "2026-11-03", valid_to: "2026-11-05" };
      const v = await w([{ ...on, intent: "revoke", ver: e.ops[0].ver }], "gone for two days");
      const r = await w([{ table: "plans", entity, revert: { undo: v.seq } }], "not gone");
      const later = await w(
        [{ ...on, intent: "update", ver: r.ops[0].ver, set: { place: "park" } }],
        "a place since",
      );
      const u = await w([{ table: "plans", entity, revert: { undo: r.seq } }], "gone after all");
      expect(u.pending).toMatchObject([{ type: "awaiting_confirmation" }]);
      if (item === "overwritten before")
        await w([{ ...on, intent: "revoke", ver: later.ops[0].ver }], "gone again");
      const d = await remove("a place since");
      expect(d.first.superseded).toHaveLength(item === "overwritten before" ? 0 : 1);
      expect(d.first.now_effective_total).toBe(1);
      expect((await sentAgain(d)).now_effective_total).toBe(1);
      await carryOut(d);
      await sentAgain(d);
    },
    T,
  );

  it(
    "not known, and said so, once another deletion cleared what it is counted from",
    async () => {
      await conflict();
      const d = await remove("five");
      await carryOut(await remove("nine"));
      const again = await sentAgain(d);
      expect(again).not.toHaveProperty("now_effective_total");
      expect(again.omitted).toContain("deleted_content");
    },
    T,
  );
});

describe("a write whose item the drop of its table had closed", () => {
  it(
    "deleted again after a cancellation: its own carrying out takes nothing from the count",
    async () => {
      const first = await w([plan("2026-11-05", "2026-11-11", { note: "3" })], "three");
      const entity = first.ops[0].target.entity as string;
      const ver = first.ops[0].ver as string;
      await w([plan("2026-11-05", "2026-11-09", { note: "5" }, entity, ver)], "five");
      await w([plan("2026-11-05", "2026-11-09", { note: "9" }, entity, ver)], "nine");
      await cancel(await remove("five"));
      const draft = (await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          timezone: "UTC",
          base_version: 1,
          tables: [LUNCHES],
          drop_tables: ["plans"],
        },
      } as never)) as Any;
      if (draft.outcome === "pending")
        await resolve(s.store, ctx(), {
          id: draft.item.id,
          decision: "confirm",
          item_ver: draft.item.item_ver,
        } as never);
      const d = await remove("five");
      expect(d.first.now_effective_total).toBe(1);
      await sentAgain(d);
      await carryOut(d);
      expect((await sentAgain(d)).now_effective_total).toBe(1);
    },
    T,
  );
});

describe("the items a deletion opened and closed", () => {
  /** Two candidates, high impact, that turn awaiting confirmation once the words "five" go. */
  async function awaiting() {
    const first = await w([plan("2026-11-05", "2026-11-11", { note: "3" })], "three");
    const entity = first.ops[0].target.entity as string;
    const ver = first.ops[0].ver as string;
    await w([plan("2026-11-05", "2026-11-09", { note: "5" }, entity)], "five");
    await w([plan("2026-11-03", "2026-11-05", { note: "9" }, entity)], "nine early");
    await w([plan("2026-11-01", "2026-11-07", { note: "9" }, entity, ver)], "nine wide");
    await w([plan("2026-11-05", "2026-11-07", { note: "9" }, entity, ver)], "nine narrow");
  }

  it(
    "what confirming a write would change is given whole, or not at all and said so",
    async () => {
      await awaiting();
      const d = await remove("five");
      expect(d.first.now_awaiting.length).toBeGreaterThan(0);
      const whole = await sentAgain(d);
      expect(whole.now_awaiting).toEqual(d.first.now_awaiting);
      await remove("three");
      const again = await sentAgain(d);
      expect(again.now_awaiting.map((x: Any) => x.item)).toEqual(
        d.first.now_awaiting.map((x: Any) => x.item),
      );
      expect(again.now_awaiting.some((x: Any) => x.impact === undefined)).toBe(true);
      expect(again.omitted).toContain("deleted_content");
    },
    T,
  );

  it(
    "the items superseded, in the preview, the receipt and the receipt sent again: by ID",
    async () => {
      const ops = Array.from({ length: 6 }, (_, i) =>
        plan("2026-11-05", "2026-11-11", { note: `a${i}` }),
      );
      const first = await w(ops, "six");
      const each = (note: string, seen: boolean) =>
        first.ops.map((x: Any) =>
          plan("2026-11-05", "2026-11-11", { note }, x.target.entity, seen ? undefined : x.ver),
        );
      await w(each("b", true), "over them");
      await w(each("c", false), "beside them");
      const d = await remove("beside them");
      const ids = d.first.superseded.map((x: Any) => x.item);
      expect(ids).toHaveLength(6);
      expect(ids).toEqual([...ids].sort());
      expect((await sentAgain(d)).superseded).toEqual(d.first.superseded);
    },
    T,
  );
});

// The rows whose premises the deletion, or its cancellation, marks or clears (`premise_affected`):
// of the operation, so as the first receipt gave them, whatever marks the premises have since.
describe("the premises a deletion affects", () => {
  it.each([
    ["a value", "five"],
    ["an empty field", "a place, then none"],
  ])(
    "on %s: the same again, after the cancellation, a later deletion, and once carried out",
    async (_, words) => {
      const first = await w(
        [plan("2026-11-05", "2026-11-11", { note: "3", place: "park" })],
        "three",
      );
      const entity = first.ops[0].target.entity as string;
      const set = words === "five" ? { note: "5" } : { place: null };
      const on = await w([plan("2026-11-05", "2026-11-11", set, entity)], words);
      const ver = on.ops[0].ver as string;
      const field = words === "five" ? "note" : "place";
      await w(
        [
          {
            intent: "insert",
            table: "lunches",
            set: { amount: "12" },
            premises: [{ table: "plans", entity, ver, fields: [field] }],
          },
        ],
        "a lunch on it",
      );
      const d = await remove(words);
      expect(d.first.premise_affected.rows).toHaveLength(1);
      expect((await sentAgain(d)).premise_affected).toEqual(d.first.premise_affected);
      const c = await cancel(d);
      // Cancelled, the mark is taken off: counted, and no row newly marked.
      expect(c.first.cancelled.premise_affected).toMatchObject({ matched: 1, rows: [] });
      await sentAgain(d);
      await sentAgain(c);
      const later = await remove("three");
      for (const x of [d, c, later]) await sentAgain(x);
      await carryOut(later);
      for (const x of [d, c, later]) {
        const again = await sentAgain(x);
        expect((again.cancelled ?? again).premise_affected).toEqual(
          (x.first.cancelled ?? x.first).premise_affected,
        );
      }
    },
    T,
  );
});
