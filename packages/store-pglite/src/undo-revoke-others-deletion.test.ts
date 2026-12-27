// A privacy deletion on a slot whose policy has `undo_revoke_others: user_confirms` (decision record
// undo-of-another-writer-by-policy.md §4): `other_writer` judged again on the state after the
// deletion, the two refusals, and what a connection did that removes another principal's values
// only after the deletion, listed apart. Through the real write and deletion paths. Fictional IDs
// and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  type DeletionBinding,
  executeDeletion,
  pending,
  policySet,
  previewDeletion,
  query,
  type ReadTx,
  readTail,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
const C = `ci_${"4".repeat(26)}`;

/** A table no ref field points to. */
const NOTES = {
  name: "notes",
  kind: "base",
  description: "one row per note",
  time: { type: "none" },
  fields: [
    { name: "title", type: "text", required: true, description: "what" },
    { name: "body", type: "text", description: "more" },
  ],
};
/** A table `meetings.person` refers to. */
const PEOPLE = {
  name: "people",
  kind: "base",
  description: "a person",
  time: { type: "none" },
  fields: [
    { name: "name", type: "text", required: true, description: "who" },
    { name: "phone", type: "text", description: "how to call" },
  ],
};
const MEETINGS = {
  name: "meetings",
  kind: "base",
  description: "a meeting",
  time: { type: "none" },
  fields: [
    { name: "topic", type: "text", required: true, description: "what about" },
    {
      name: "person",
      type: "ref",
      description: "with whom",
      ref: { table: "people", target: "row" },
    },
  ],
};

/** A state table: values over time. */
const PLANS = {
  name: "plans",
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "title", type: "text", required: true, description: "what" },
    { name: "body", type: "text", description: "more" },
  ],
};
/** An event table. */
const VISITS = {
  name: "visits",
  kind: "base",
  description: "a visit",
  time: { type: "event", field: "date" },
  fields: [
    { name: "date", type: "date", required: true, description: "when" },
    { name: "title", type: "text", required: true, description: "what" },
    { name: "body", type: "text", description: "more" },
  ],
};

/** Rows the same by title: a second one opens a `flagged` item. */
const NAMED = {
  name: "named",
  kind: "base",
  description: "named rows",
  time: { type: "none" },
  duplicate_keys: [["title"]],
  fields: [
    { name: "title", type: "text", required: true, description: "a name" },
    { name: "body", type: "text", description: "more" },
  ],
};

let s: ReusableStore;
let scratch: ReusableStore;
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
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const w = (actor: string, ops: unknown[], evidence: string): Promise<Any> =>
  write(s.store, ctx(actor), {
    sv: 1,
    evidence: [{ kind: "user_message", text: evidence }],
    ops,
  });
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const sourceId = (text: string) =>
  s.store.read(async (tx: ReadTx) => {
    const r = await tx.query<{ source_id: string }>(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    );
    return r.rows[0]?.source_id as string;
  });
const thrown = async (f: () => Promise<unknown>): Promise<Any> => {
  try {
    await f();
  } catch (e) {
    return e;
  }
  return undefined;
};
const preview = async (...texts: string[]) =>
  previewDeletion(s.store, { sources: await Promise.all(texts.map(sourceId)) });
const confirm = (binding: DeletionBinding) =>
  confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_test" });
/** A deletion refused as a whole, recording nothing. */
const refusedAs = async (texts: string[], kind: string) => {
  const at = await tail();
  const e = await thrown(() => preview(...texts));
  expect([e?.code, e?.detail?.reason, e?.detail?.kind]).toEqual([
    "internal",
    "not_implemented",
    kind,
  ]);
  expect(await tail()).toBe(at);
  return e;
};
const confirming = () =>
  policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" });
const row = (r: Any) => r.ops[0]?.target?.row as string;
const ver = (r: Any) => r.ops[0]?.ver as string;
const itemOf = (r: Any) => r.pending?.[0]?.id as string | undefined;
const itemState = (id: string) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ state: string }>("SELECT state FROM pending_items WHERE id = $1", [
      id,
    ]);
    return r.rows[0]?.state;
  });
/** The reason of the `item.superseded` that closed an item. */
const supersededAs = (id: string) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ body: string }>(
      `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
       WHERE e.type = 'item.superseded' AND c.path = 'target' AND c.body LIKE $1`,
      [`%${id}%`],
    );
    const b = r.rows[0]?.body;
    return b === undefined ? undefined : (JSON.parse(b) as { reason: string }).reason;
  });
const rows = async (table: string): Promise<Any[]> =>
  ((await query(s.store, ctx(), { table })) as Any).rows;
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};

beforeAll(async () => {
  s = await openReusable("saveslot-undo-others-del-");
  scratch = await openReusable("saveslot-undo-others-del-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-undo-others-del-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A, B, C]);
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [NOTES, PEOPLE, MEETINGS, NAMED, PLANS, VISITS],
    },
  });
  await confirming();
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** A note A wrote, its body then changed by B; A revokes it: awaiting, `other_writer`. */
async function revokeOfB(
  table = "notes",
  fields: Record<string, string> = { title: "plan", body: "draft" },
) {
  const a = await w(A, [{ intent: "insert", table, set: fields }], "A wrote it");
  const id = row(a);
  const key = Object.keys(fields)[1] as string;
  const b = await w(
    B,
    [{ intent: "update", table, row: id, ver: ver(a), set: { [key]: "final" } }],
    "B changed it",
  );
  const r = await w(A, [{ intent: "revoke", table, row: id, ver: ver(b) }], "A revokes it");
  expect(r.pending[0]?.reason ?? r.pending[0]?.cause).toBeDefined();
  return { a, b, r, id, item: itemOf(r) as string };
}

describe("other_writer judged again in the replay (§4)", () => {
  it(
    "B's write deleted: A's revoke removes only A's values now and takes effect at its own number; the item is superseded",
    async () => {
      const { id, item } = await revokeOfB();
      expect(item).toBeDefined();
      const p = await preview("B changed it");
      expect(p.preview.now_effective.map((x: Any) => x.item)).toEqual([item]);
      expect(p.preview.now_removes_others).toBeUndefined();
      await confirm(p.binding);
      expect(await itemState(item)).not.toBe("open");
      expect((await rows("notes")).some((x) => x.row === id)).toBe(false);
      await replaysTheSame();
    },
    T,
  );

  it(
    "in one request A overwrites B's value and revokes the row; deleting another write of A's on the row leaves the revoke awaiting",
    async () => {
      const a = await w(
        A,
        [{ intent: "insert", table: "notes", set: { title: "plan" } }],
        "A wrote it",
      );
      const id = row(a);
      const b = await w(
        B,
        [{ intent: "update", table: "notes", row: id, ver: ver(a), set: { body: "final" } }],
        "B wrote the body",
      );
      const a2 = await w(
        A,
        [{ intent: "update", table: "notes", row: id, ver: ver(b), set: { title: "plan 2" } }],
        "A renamed it",
      );
      const both = await w(
        A,
        [
          { intent: "update", table: "notes", row: id, ver: ver(a2), set: { body: "mine" } },
          { intent: "revoke", table: "notes", row: id },
        ],
        "A takes it over and drops it",
      );
      const item = itemOf(both) as string;
      expect(item).toBeDefined();
      const p = await preview("A renamed it");
      expect(p.preview.now_effective).toEqual([]);
      await confirm(p.binding);
      expect(await itemState(item)).toBe("open");
      // Still awaiting for other_writer; in the deletion's grace period no decision is offered.
      const d = (await pending(s.store, ctx(A), { id: item })) as Any;
      expect(d).toMatchObject({ reason: "other_writer", decisions: [] });
      expect(d.blocked?.reason).toBe("pending_deletion");
      await replaysTheSame();
    },
    T,
  );
});

describe("an awaiting undo in the replay (§4)", () => {
  /** A's note, B's body, A's rename; A undoes B's write: awaiting, `other_writer`. */
  async function undoOfB() {
    const a = await w(
      A,
      [{ intent: "insert", table: "notes", set: { title: "plan" } }],
      "A wrote it",
    );
    const id = row(a);
    const b = await w(
      B,
      [{ intent: "update", table: "notes", row: id, ver: ver(a), set: { body: "final" } }],
      "B changed it",
    );
    const a2 = await w(
      A,
      [{ intent: "update", table: "notes", row: id, ver: ver(b), set: { title: "plan 2" } }],
      "A renamed it",
    );
    const u = await w(
      A,
      [{ table: "notes", row: id, ver: ver(a2), revert: { undo: b.seq } }],
      "A takes B's change back",
    );
    expect(u.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
    return { id, item: itemOf(u) as string };
  }

  it(
    "the write it takes back deleted: the deletion goes ahead and the item closes (`deleted`, as every item a deletion closes)",
    async () => {
      const { id, item } = await undoOfB();
      const p = await preview("B changed it");
      expect(p.preview.now_effective).toEqual([]);
      await confirm(p.binding);
      expect(await itemState(item)).not.toBe("open");
      expect(await supersededAs(item)).toBe("deleted");
      expect((await rows("notes")).find((x) => x.row === id)?.values.body ?? null).toBeNull();
      await replaysTheSame();
    },
    T,
  );

  it.each([
    ["notes", {}],
    ["plans", { valid_from: "2026-11-01" }],
    ["visits", { date: "2026-11-01" }],
  ] as const)(
    "with include_later, the only later write of another's deleted (%s): the undo takes effect at its own number and its item closes",
    async (table, first) => {
      const inserted = "valid_from" in first ? first : {};
      const set = "date" in first ? first : {};
      // A state table's rows are entities.
      const by = table === "plans" ? "entity" : "row";
      const a = await w(
        A,
        [{ intent: "insert", table, ...inserted, set: { ...set, title: "plan", body: "A's" } }],
        "A wrote it",
      );
      const id = a.ops[0]?.target?.[by] as string;
      const on = { table, [by]: id };
      const a2 = await w(
        A,
        [{ intent: "update", ...on, ver: ver(a), ...inserted, set: { body: "A's 2" } }],
        "A rewrote the body",
      );
      const b = await w(
        B,
        [{ intent: "update", ...on, ver: ver(a2), ...inserted, set: { body: "B's" } }],
        "B changed it",
      );
      const u = await w(
        A,
        [{ ...on, ver: ver(b), revert: { undo: a2.seq, include_later: true } }],
        "A takes its rewrite back with what came after",
      );
      const item = itemOf(u) as string;
      expect(item).toBeDefined();
      const p = await preview("B changed it");
      await confirm(p.binding);
      expect(await itemState(item)).not.toBe("open");
      expect(await supersededAs(item)).toBe("deleted");
      const now = (await rows(table)).filter((x) => x[by] === id);
      expect(now.length).toBeGreaterThan(0);
      expect(now.map((x) => x.values.body)).toEqual(now.map(() => "A's"));
      await replaysTheSame();
    },
    T,
  );

  it(
    "another write of A's on the row deleted: the undo still removes B's value and stays awaiting",
    async () => {
      const { item } = await undoOfB();
      const p = await preview("A renamed it");
      await confirm(p.binding);
      expect(await itemState(item)).toBe("open");
      const d = (await pending(s.store, ctx(A), { id: item })) as Any;
      expect(d).toMatchObject({ reason: "other_writer" });
      await replaysTheSame();
    },
    T,
  );
});

describe("judged by the policy the proposing write was made under (§4)", () => {
  const applying = () => policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "apply" });

  /** A's note, B's body; the user renames it; A, not having seen that, revokes: a candidate. */
  async function staleRevokeOfB() {
    const a = await w(
      A,
      [{ intent: "insert", table: "notes", set: { title: "plan", body: "draft" } }],
      "A wrote it",
    );
    const id = row(a);
    const b = await w(
      B,
      [{ intent: "update", table: "notes", row: id, ver: ver(a), set: { body: "final" } }],
      "B changed it",
    );
    await w(
      USER,
      [{ intent: "update", table: "notes", row: id, ver: ver(b), set: { title: "plan 2" } }],
      "the user renamed it",
    );
    const r = await w(
      A,
      [{ intent: "revoke", table: "notes", row: id, ver: ver(b) }],
      "A revokes it",
    );
    expect(r.pending).toEqual([expect.objectContaining({ type: "conflict" })]);
    return { id };
  }

  it(
    "a revoke candidate written under user_confirms, its conflict cleared while it removes B's value: refused (awaiting_not_a_write)",
    async () => {
      await staleRevokeOfB();
      await refusedAs(["the user renamed it"], "awaiting_not_a_write");
    },
    T,
  );

  it(
    "the same candidate written under apply, the key turned on later: it takes effect, as written",
    async () => {
      await applying();
      const { id } = await staleRevokeOfB();
      await confirming();
      const p = await preview("the user renamed it");
      await confirm(p.binding);
      expect((await rows("notes")).some((x) => x.row === id)).toBe(false);
      await replaysTheSame();
    },
    T,
  );

  it(
    "an undo of B's write proposed under user_confirms, the key turned off later: still awaiting after an unrelated deletion",
    async () => {
      const a = await w(
        A,
        [{ intent: "insert", table: "notes", set: { title: "plan" } }],
        "A wrote it",
      );
      const id = row(a);
      const b = await w(
        B,
        [{ intent: "update", table: "notes", row: id, ver: ver(a), set: { body: "final" } }],
        "B changed it",
      );
      const a2 = await w(
        A,
        [{ intent: "update", table: "notes", row: id, ver: ver(b), set: { title: "plan 2" } }],
        "A renamed it",
      );
      const u = await w(
        A,
        [{ table: "notes", row: id, ver: ver(a2), revert: { undo: b.seq } }],
        "A takes B's change back",
      );
      const item = itemOf(u) as string;
      expect(u.pending).toEqual([expect.objectContaining({ reason: "other_writer" })]);
      await applying();
      const p = await preview("A renamed it");
      await confirm(p.binding);
      expect(await itemState(item)).toBe("open");
      await replaysTheSame();
    },
    T,
  );
});

describe("a deletion refused as a whole (§4)", () => {
  it(
    "on a table referred to, A's awaiting revoke would take effect: revoke_awaiting_now_effective naming its item; after a reject the same deletion goes through",
    async () => {
      const { item } = await revokeOfB("people", { name: "Ana", phone: "1" });
      const e = await refusedAs(["B changed it"], "revoke_awaiting_now_effective");
      expect(e?.detail?.item).toBe(item);
      const d = (await pending(s.store, ctx(A), { id: item })) as Any;
      await resolve(s.store, ctx(A), { id: item, decision: "reject", item_ver: d.item_ver });
      const p = await preview("B changed it");
      await confirm(p.binding);
      await replaysTheSame();
    },
    T,
  );

  it(
    "two open items on the row: the refusal names the item of the revoke refused, not the later one",
    async () => {
      const { item, r, id } = await revokeOfB("people", { name: "Ana", phone: "1" });
      const c = await w(
        C,
        [{ intent: "revoke", table: "people", row: id, ver: ver(r) }],
        "C revokes it too",
      );
      const later = itemOf(c);
      expect(later).toBeDefined();
      expect(later).not.toBe(item);
      const e = await refusedAs(["B changed it"], "revoke_awaiting_now_effective");
      expect(e?.detail?.item).toBe(item);
    },
    T,
  );

  it(
    "on a table referred to, B's words the row's only source: the row goes, the item closes, no refusal",
    async () => {
      const b = await w(
        B,
        [{ intent: "insert", table: "people", set: { name: "Bo" } }],
        "B added Bo",
      );
      const id = row(b);
      const r = await w(
        A,
        [{ intent: "revoke", table: "people", row: id, ver: ver(b) }],
        "A drops Bo",
      );
      const item = itemOf(r) as string;
      expect(item).toBeDefined();
      const p = await preview("B added Bo");
      await confirm(p.binding);
      expect(await itemState(item)).not.toBe("open");
      await replaysTheSame();
    },
    T,
  );
});

describe("listed apart: now_removes_others (§4)", () => {
  it(
    "A revoked a row whose body B wrote and A then overwrote (only A's values, in effect at once); A's overwrite deleted: the revoke now removes B's body, as recorded, listed with B",
    async () => {
      const a = await w(
        A,
        [{ intent: "insert", table: "notes", set: { title: "plan" } }],
        "A wrote it",
      );
      const id = row(a);
      const b = await w(
        B,
        [{ intent: "update", table: "notes", row: id, ver: ver(a), set: { body: "B's" } }],
        "B wrote the body",
      );
      const a2 = await w(
        A,
        [{ intent: "update", table: "notes", row: id, ver: ver(b), set: { body: "A's" } }],
        "A rewrote the body",
      );
      const r = await w(
        A,
        [{ intent: "revoke", table: "notes", row: id, ver: ver(a2) }],
        "A drops it",
      );
      expect(itemOf(r)).toBeUndefined();
      const p = await preview("A rewrote the body");
      expect(p.preview.now_removes_others).toEqual([
        {
          seq: r.ops[0].seq ?? expect.any(Number),
          target: { table: "notes", row: id },
          writers: [expect.objectContaining({ id: B })],
        },
      ]);
      expect(p.preview.now_removes_others_total).toBe(1);
      const done = (await confirm(p.binding)) as Any;
      expect(done.now_removes_others).toEqual(p.preview.now_removes_others);
      expect((await rows("notes")).some((x) => x.row === id)).toBe(false);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a second deletion while the first is pending: the revoke removed B's body already before it, so it is not listed again",
    async () => {
      const a = await w(
        A,
        [{ intent: "insert", table: "notes", set: { title: "plan" } }],
        "A wrote it",
      );
      const id = row(a);
      const b = await w(
        B,
        [{ intent: "update", table: "notes", row: id, ver: ver(a), set: { body: "B's" } }],
        "B wrote the body",
      );
      const a2 = await w(
        A,
        [{ intent: "update", table: "notes", row: id, ver: ver(b), set: { body: "A's" } }],
        "A rewrote the body",
      );
      const a3 = await w(
        A,
        [{ intent: "update", table: "notes", row: id, ver: ver(a2), set: { title: "plan 2" } }],
        "A renamed it",
      );
      const r = await w(
        A,
        [{ intent: "revoke", table: "notes", row: id, ver: ver(a3) }],
        "A drops it",
      );
      expect(itemOf(r)).toBeUndefined();
      const first = await preview("A rewrote the body");
      expect(first.preview.now_removes_others).toHaveLength(1);
      await confirm(first.binding);
      const second = await preview("A renamed it");
      expect(second.preview.now_removes_others).toBeUndefined();
    },
    T,
  );

  it(
    "the same done by the user: not listed",
    async () => {
      const a = await w(
        A,
        [{ intent: "insert", table: "notes", set: { title: "plan" } }],
        "A wrote it",
      );
      const id = row(a);
      const b = await w(
        B,
        [{ intent: "update", table: "notes", row: id, ver: ver(a), set: { body: "B's" } }],
        "B wrote the body",
      );
      const a2 = await w(
        A,
        [{ intent: "update", table: "notes", row: id, ver: ver(b), set: { body: "A's" } }],
        "A rewrote the body",
      );
      await w(USER, [{ intent: "revoke", table: "notes", row: id, ver: ver(a2) }], "drop it");
      const p = await preview("A rewrote the body");
      expect(p.preview.now_removes_others).toBeUndefined();
    },
    T,
  );

  it(
    "A's revoke of a flagged row, removing only A's values then; A's overwrite deleted: listed with its item and decision, and B",
    async () => {
      await w(A, [{ intent: "insert", table: "named", set: { title: "plan" } }], "A's first plan");
      const a = await w(
        A,
        [{ intent: "insert", table: "named", set: { title: "plan" } }],
        "A's second plan",
      );
      const id = row(a);
      const flagged = itemOf(a) as string;
      expect(flagged).toBeDefined();
      const b = await w(
        B,
        [{ intent: "update", table: "named", row: id, ver: ver(a), set: { body: "B's" } }],
        "B wrote the body",
      );
      await w(
        A,
        [{ intent: "update", table: "named", row: id, ver: ver(b), set: { body: "A's" } }],
        "A rewrote the body",
      );
      const d = (await pending(s.store, ctx(A), { id: flagged })) as Any;
      await resolve(s.store, ctx(A), { id: flagged, decision: "revoke", item_ver: d.item_ver });
      const p = await preview("A rewrote the body");
      expect(p.preview.now_removes_others).toEqual([
        expect.objectContaining({
          target: { table: "named", row: id },
          item: flagged,
          decision: "revoke",
          writers: [expect.objectContaining({ id: B })],
        }),
      ]);
    },
    T,
  );
});

describe("a cancellation judges other_writer again, as the deletion did (§4)", () => {
  const cancel = (id: string): Promise<Any> =>
    resolve(s.store, ctx(), { id, decision: "cancel" }, { anchor }) as Promise<Any>;
  /** A note A wrote, its body by B, its title then changed by A ("A renamed it"). */
  async function renamed() {
    const a = await w(
      A,
      [{ intent: "insert", table: "notes", set: { title: "plan" } }],
      "A wrote it",
    );
    const id = row(a);
    const b = await w(
      B,
      [{ intent: "update", table: "notes", row: id, ver: ver(a), set: { body: "final" } }],
      "B wrote the body",
    );
    const a2 = await w(
      A,
      [{ intent: "update", table: "notes", row: id, ver: ver(b), set: { title: "plan 2" } }],
      "A renamed it",
    );
    return { id, b, a2 };
  }
  const values = async (id: string) =>
    (await rows("notes")).find((x) => x.row === id)?.values as Record<string, unknown> | undefined;
  /** The item is open and its `confirm` a user session's only. */
  const stillTheUsers = async (item: string) => {
    expect(await itemState(item)).toBe("open");
    expect(await pending(s.store, ctx(A), { id: item })).toMatchObject({
      user_session_only: ["confirm"],
    });
  };

  /**
   * The item still lists what confirming it would remove, B's body among it, with its writer: the
   * cancellation's item events carry what the replay judged it removes (decision record §3).
   */
  const listsBsBody = async (item: string) => {
    const d = (await pending(s.store, ctx(A), { id: item })) as Any;
    expect(d.impact.overwritten).toContainEqual(
      expect.objectContaining({
        field: "body",
        value: "final",
        actor: expect.objectContaining({ id: B }),
      }),
    );
    return d;
  };

  it(
    "A's awaiting undo of B's write: the deletion keeps it awaiting, the cancellation too; B's value stays",
    async () => {
      const { id, b } = await renamed();
      const u = await w(
        A,
        [{ table: "notes", row: id, revert: { undo: b.seq } }],
        "A undoes B's body",
      );
      const item = itemOf(u) as string;
      expect(u.pending[0].reason).toBe("other_writer");
      expect(await values(id)).toMatchObject({ title: "plan 2", body: "final" });
      const p = await preview("A renamed it");
      const receipt = await confirm(p.binding);
      expect(await values(id)).toMatchObject({ title: "plan", body: "final" });
      // Awaiting still; in the grace period no decision is offered (blocked: pending_deletion).
      expect(await itemState(item)).toBe("open");
      const out = await cancel(receipt.deletion.id);
      expect(out.status).toBe("resolved");
      expect(await values(id)).toMatchObject({ title: "plan 2", body: "final" });
      await stillTheUsers(item);
      await replaysTheSame();
    },
    T,
  );

  it(
    "A's awaiting revoke of the row B wrote to: the deletion keeps it awaiting; the cancellation goes through, the revoke still awaiting",
    async () => {
      const { id, a2 } = await renamed();
      const r = await w(
        A,
        [{ intent: "revoke", table: "notes", row: id, ver: ver(a2) }],
        "A revokes it",
      );
      const item = itemOf(r) as string;
      expect(r.pending[0].reason).toBe("other_writer");
      const p = await preview("A renamed it");
      const receipt = await confirm(p.binding);
      // Awaiting still; in the grace period no decision is offered (blocked: pending_deletion).
      expect(await itemState(item)).toBe("open");
      const out = await cancel(receipt.deletion.id);
      expect(out.status).toBe("resolved");
      expect(await values(id)).toMatchObject({ title: "plan 2", body: "final" });
      await stillTheUsers(item);
      const d = await listsBsBody(item);
      expect(d.impact.overwritten).toContainEqual(
        expect.objectContaining({
          field: "title",
          value: "plan 2",
          actor: expect.objectContaining({ id: A }),
        }),
      );
      await replaysTheSame();
    },
    T,
  );

  it(
    "B's words deleted, A's revoke took effect and its item was superseded: the cancellation restores the row and the item, still the user's to confirm",
    async () => {
      const { id, item } = await revokeOfB();
      const p = await preview("B changed it");
      const receipt = await confirm(p.binding);
      expect(await values(id)).toBeUndefined();
      expect(await itemState(item)).not.toBe("open");
      const out = await cancel(receipt.deletion.id);
      expect(out.status).toBe("resolved");
      expect(await values(id)).toMatchObject({ title: "plan", body: "final" });
      await stillTheUsers(item);
      await listsBsBody(item);
      await replaysTheSame();
    },
    T,
  );
});

describe("an undo of what a confirmation put in effect, in the replay (§2.1)", () => {
  const confirmByUser = (r: Any): Promise<Any> =>
    resolve(s.store, ctx(), {
      id: r.pending[0].id,
      decision: "confirm",
      item_ver: r.pending[0].item_ver,
    }) as Promise<Any>;

  it(
    "A undoes its undo the user confirmed; deleting another write of A's on the row leaves it awaiting",
    async () => {
      const a = await w(
        A,
        [{ intent: "insert", table: "notes", set: { title: "plan", body: "x" } }],
        "A wrote it",
      );
      const id = row(a);
      const a2 = await w(
        A,
        [{ intent: "update", table: "notes", row: id, ver: ver(a), set: { body: "y" } }],
        "A changed the body",
      );
      const a3 = await w(
        A,
        [{ intent: "update", table: "notes", row: id, ver: ver(a2), set: { body: "z" } }],
        "A changed it again",
      );
      const u = await w(
        A,
        [{ table: "notes", row: id, ver: ver(a3), revert: { undo: a2.seq, include_later: true } }],
        "A undoes its change",
      );
      expect(u.pending[0].reason).toBe("undo_includes_later");
      await confirmByUser(u);
      const a4 = await w(
        A,
        [{ intent: "update", table: "notes", row: id, set: { title: "plan 2" } }],
        "A renamed it",
      );
      expect(itemOf(a4)).toBeUndefined();
      const again = await w(
        A,
        [{ table: "notes", row: id, revert: { undo: u.seq } }],
        "A undoes it",
      );
      const item = itemOf(again) as string;
      expect(again.pending[0].reason).toBe("other_writer");
      const p = await preview("A renamed it");
      expect(p.preview.now_effective).toEqual([]);
      await confirm(p.binding);
      expect(await itemState(item)).toBe("open");
      await replaysTheSame();
    },
    T,
  );

  it(
    "A's undo of B's write, confirmed by the user, undone by a third connection; deleting A's rename leaves it awaiting",
    async () => {
      const { id, b } = await (async () => {
        const a = await w(
          A,
          [{ intent: "insert", table: "notes", set: { title: "plan" } }],
          "A wrote it",
        );
        const b = await w(
          B,
          [{ intent: "update", table: "notes", row: row(a), ver: ver(a), set: { body: "final" } }],
          "B wrote the body",
        );
        return { id: row(a), b };
      })();
      const u = await w(A, [{ table: "notes", row: id, revert: { undo: b.seq } }], "A undoes B");
      expect(u.pending[0].reason).toBe("other_writer");
      await confirmByUser(u);
      await w(
        A,
        [{ intent: "update", table: "notes", row: id, set: { title: "plan 2" } }],
        "A renamed it",
      );
      const c = await w(C, [{ table: "notes", row: id, revert: { undo: u.seq } }], "C undoes it");
      const item = itemOf(c) as string;
      expect(c.pending[0].reason).toBe("other_writer");
      const p = await preview("A renamed it");
      expect(p.preview.now_effective).toEqual([]);
      await confirm(p.binding);
      expect(await itemState(item)).toBe("open");
      await replaysTheSame();
    },
    T,
  );
});

describe("an awaiting undo on a row the replay revokes before it", () => {
  it(
    "A's revoke takes effect at its own number; A's later undo has nothing left in effect to take back and closes with the deletion",
    async () => {
      const a = await w(
        A,
        [{ intent: "insert", table: "notes", set: { title: "plan", body: "draft" } }],
        "A wrote it",
      );
      const id = row(a);
      const a2 = await w(
        A,
        [{ intent: "update", table: "notes", row: id, ver: ver(a), set: { title: "plan 2" } }],
        "A renamed it",
      );
      const b = await w(
        B,
        [{ intent: "update", table: "notes", row: id, ver: ver(a2), set: { title: "plan 3" } }],
        "B changed it",
      );
      const r = await w(
        A,
        [{ intent: "revoke", table: "notes", row: id, ver: ver(b) }],
        "A revokes it",
      );
      const revokeItem = itemOf(r) as string;
      expect(r.pending[0].reason).toBe("other_writer");
      const u = await w(
        A,
        [{ table: "notes", row: id, revert: { undo: a2.seq, include_later: true } }],
        "A undoes its rename",
      );
      const undoItem = itemOf(u) as string;
      expect(u.pending[0].reason).toBe("other_writer");
      const p = await preview("B changed it");
      expect(p.preview.now_effective.map((x: Any) => x.item)).toEqual([revokeItem]);
      expect(p.preview.superseded).toContainEqual(
        expect.objectContaining({ item: undoItem, reason: "deleted" }),
      );
      await confirm(p.binding);
      expect(await itemState(undoItem)).not.toBe("open");
      expect((await rows("notes")).some((x) => x.row === id)).toBe(false);
      await replaysTheSame();
    },
    T,
  );
});

describe("a decision without a required field where there is no value: whether undoing the revoke is offered", () => {
  const applying = () => policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "apply" });
  const put = (actor: string, entity: string, o: Record<string, unknown>, said: string) =>
    w(actor, [{ table: "plans", entity, ...o }], said);
  /** The title from 10-01 and again from 10-25, the body from 10-15, and C's stale body: an item. */
  async function disputed() {
    const a = await w(
      A,
      [
        {
          intent: "insert",
          table: "plans",
          valid_from: "2026-10-01",
          valid_to: "2026-10-25",
          set: { title: "plan", body: "m" },
        },
      ],
      "the plan at first",
    );
    const entity = a.ops[0].target.entity as string;
    const later = { intent: "update", valid_from: "2026-10-25", valid_to: "open" };
    const a2 = await put(
      A,
      entity,
      { ...later, ver: ver(a), set: { title: "plan 2", body: "m" } },
      "the plan later",
    );
    const from = { intent: "update", valid_from: "2026-10-15", valid_to: "2026-10-30" };
    const b = await put(A, entity, { ...from, ver: ver(a2), set: { body: "n" } }, "the body moved");
    if (b.pending?.[0] !== undefined) throw new Error("the second write awaits");
    const c = await put(
      C,
      entity,
      { ...from, ver: ver(a2), set: { body: "z" } },
      "C saw it before",
    );
    expect(c.pending[0].type).toBe("conflict");
    return { entity, b, item: itemOf(c) as string };
  }
  const revokeBy = (actor: string, x: { entity: string; b: Any }) =>
    put(
      actor,
      x.entity,
      { intent: "revoke", ver: ver(x.b), valid_from: "2026-10-17", valid_to: "2026-10-20" },
      "not on those days",
    );
  const takeAs = async (actor: string, item: string, at: Any = ctx(actor)) => {
    const d = (await pending(s.store, ctx(actor), { id: item })) as Any;
    return thrown(() =>
      resolve(s.store, at, { id: item, decision: "take_candidate", item_ver: d.item_ver }),
    );
  };
  const days = (from: string, to: string, last: string) => ({
    table: "home.plans",
    field: "title",
    code: "required_in_gap",
    valid: { valid_from: from, valid_to: to, valid_to_inclusive: last },
  });
  const gap = days("2026-10-17", "2026-10-20", "2026-10-19");

  it(
    "another connection's revoke, whose undo waits for the user: not offered to a connection, offered to the user",
    async () => {
      await applying();
      const x = await disputed();
      const r = await revokeBy(B, x);
      // Where any connection's undo takes effect, it is offered.
      const free = await takeAs(A, x.item);
      expect(free.detail).toEqual({
        reason: "write",
        decision: "take_candidate",
        details: [{ ...gap, revoked_by: r.seq }],
      });
      expect(free.message).toContain("undo the revoke");
      await confirming();
      const held = await takeAs(A, x.item);
      expect(held.code).toBe("validation_failed");
      expect(held.detail.details).toEqual([gap]);
      expect(held.message).not.toContain("undo");
      expect(held.message).toContain("keep_effective");
      expect((await takeAs(USER, x.item)).detail.details).toEqual([{ ...gap, revoked_by: r.seq }]);
      // As said: A's undo of it awaits the user, B's own does not.
      expect((await takeAs(B, x.item)).detail.details).toEqual([{ ...gap, revoked_by: r.seq }]);
      const u = await w(
        A,
        [{ table: "plans", entity: x.entity, revert: { undo: r.seq } }],
        "A takes it back",
      );
      expect(u.pending[0]).toMatchObject({ type: "awaiting_confirmation" });
    },
    T,
  );

  it(
    "a revoke a pending deletion lists: the decision is refused for the deletion; carried out, the revoke is not there",
    async () => {
      await applying();
      const x = await disputed();
      await revokeBy(B, x);
      const p = await preview("not on those days");
      const done = (await confirm(p.binding)) as Any;
      const during = await takeAs(USER, x.item);
      expect([during.code, during.detail.reason]).toEqual([
        "invalid_argument",
        "pending_deletion_target",
      ]);
      expect(JSON.stringify(during.detail)).not.toContain("revoked_by");
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: done.deletion.id,
        now: "2026-11-20T00:00:00.000Z" as never,
      });
      const late = createOpsContext({ ...ctx(), now: "2026-11-20T01:00:00.000Z" } as never);
      expect(await takeAs(USER, x.item, late)).toBeUndefined();
    },
    T,
  );

  it(
    "days left without a value by a deletion: no revoke is named, and nothing of what was deleted",
    async () => {
      await applying();
      const x = await disputed();
      const p = await preview("the plan at first");
      const done = (await confirm(p.binding)) as Any;
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: done.deletion.id,
        now: "2026-11-20T00:00:00.000Z" as never,
      });
      const late = createOpsContext({ ...ctx(), now: "2026-11-20T01:00:00.000Z" } as never);
      const e = await takeAs(USER, x.item, late);
      expect(e.detail).toEqual({
        reason: "write",
        decision: "take_candidate",
        details: [days("2026-10-15", "2026-10-25", "2026-10-24")],
      });
      expect(e.message).not.toContain("undo");
      expect(await itemState(x.item)).toBe("open");
    },
    T,
  );

  it(
    "deleting what gave the title under a confirmed write: previewed, confirmed and withdrawn, the confirmation as recorded",
    async () => {
      await applying();
      const a = await w(
        USER,
        [
          {
            intent: "insert",
            table: "plans",
            valid_from: "2026-10-01",
            valid_to: "2026-10-10",
            set: { title: "plan", body: "a" },
          },
        ],
        "the plan at first",
      );
      const entity = a.ops[0].target.entity as string;
      const over = (v: Any, from: string, set: Record<string, string>, said: string) =>
        put(
          USER,
          entity,
          { intent: "update", ver: ver(v), valid_from: from, valid_to: "open", set },
          said,
        );
      const b = await over(a, "2026-10-10", { title: "plan 2", body: "a" }, "the plan later");
      const c = await over(b, "2026-10-15", { body: "x" }, "the body moved");
      const d = await over(c, "2026-10-05", { body: "z" }, "from the fifth on");
      expect(d.pending[0].type).toBe("awaiting_confirmation");
      const id = itemOf(d) as string;
      const { item_ver } = (await pending(s.store, ctx(), { id })) as Any;
      await resolve(s.store, ctx(), { id, decision: "confirm", item_ver });
      const read = async () =>
        (
          (await query(s.store, ctx(), {
            table: "plans",
            valid_during: ["2026-01-01", null],
          } as never)) as Any
        ).rows.map((r: Any) => [r.valid_from, r.valid_to, r.values.title, r.values.body]);
      const before = await read();
      const p = await preview("the plan at first");
      const done = (await confirm(p.binding)) as Any;
      expect(await read()).toEqual([["2026-10-10", null, "plan 2", "z"]]);
      await replaysTheSame();
      const item = (await pending(s.store, ctx(), { id: done.deletion.id })) as Any;
      await resolve(
        s.store,
        ctx(),
        { id: done.deletion.id, decision: "cancel", item_ver: item.item_ver },
        { anchor },
      );
      expect(await read()).toEqual(before);
      await replaysTheSame();
    },
    T,
  );
});
