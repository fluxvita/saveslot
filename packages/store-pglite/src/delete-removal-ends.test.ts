// Where the ends of a removal entry and of an undo's scope come from (09 §5.8; #1119, #1129): the
// histories the rule was worked out on, each written by this version and as releases before 0.5.1
// wrote it. For each, which blocks a deletion lists, and that nothing it deleted stays readable in
// them once it is carried out. Fictional names and values.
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
  pending,
  policySet,
  previewDeletion,
  query,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  registerActors,
  removalOwnDepsOnlyForTests,
  writeBackRegistrarsOffForTests,
} from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { removalBlocksAsBefore } from "./testing/earlier-removal-blocks.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 180_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
const C = `ci_${"4".repeat(26)}`;
let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let h = 0;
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
const q = (sql: string, p: unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query(sql, p as never)).rows as Any[]);
const w = (actor: string, op: unknown, text: string): Promise<Any> =>
  write(s.store, ctx(actor), {
    sv: 1,
    evidence: [{ kind: "user_message", text }],
    ops: [op],
  } as never);
const src = async (text: string) =>
  (
    await q(
      "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND (c.body::jsonb ->> 'text') = $1",
      [text],
    )
  )[0].source_id as string;
const _lastPositions = async () => {
  const r = await q(
    "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions' ORDER BY c.seq DESC LIMIT 1",
  );
  return (JSON.parse(r[0]?.body ?? "[]") as Any[]).map((x) => `${x.seq} ${x.path}`);
};
const schema = (fields: string[]) =>
  schemaDraft(s.store, ctx(), {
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
          fields: fields.map((f) => ({ name: f, type: "text", description: f })),
        },
      ],
    },
  });
beforeAll(async () => {
  s = await openReusable("saveslot-zz-h-");
  scratch = await openReusable("saveslot-zz-h-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-zz-h-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A, B, C, D]);
}, T);
afterEach(() => {
  removalOwnDepsOnlyForTests(false);
  writeBackRegistrarsOffForTests(false);
  rmSync(dir, { recursive: true, force: true });
});

const item = (r: Any) => r?.pending?.[0]?.id as string | undefined;
const wn = (actor: string, ops: unknown[], text: string): Promise<Any> =>
  write(s.store, ctx(actor), { sv: 1, evidence: [{ kind: "user_message", text }], ops } as never);
const base = async (fields: string[]) => {
  await schema(fields);
  await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" });
};
const OPEN = "open";
/** Deletes `text`'s source; the impact entries and scopes it lists, as `<path>` (seq dropped). */
const deleteListing = async (text: string) => {
  const pv: Any = await previewDeletion(s.store, { sources: [await src(text)] });
  const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
    binding: pv.binding,
    handle: `dc_${++h}`,
  });
  const r = await q(
    "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions' ORDER BY c.seq DESC LIMIT 1",
  );
  const all = (JSON.parse(r[0]?.body ?? "[]") as Any[]).map((x) => `${x.seq} ${x.path}`);
  const entries = all.filter((p) => / (impact\/\d+|scope_valid)$/.test(p));
  return { d, entries, listed: entries.map((p) => p.slice(p.indexOf(" ") + 1)) };
};
const execute = (d: Any) =>
  executeDeletion(s.store, anchor, {
    tenant: TENANT as never,
    id: d.deletion.id,
    now: "2026-11-30T09:00:00.000Z" as never,
  });
/** Unremoved impact entries and scopes holding `text`, as `<seq> <path>`. */
const entriesHolding = async (text: string, field?: string) =>
  (
    await q(
      `SELECT c.seq, c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
       WHERE e.type LIKE 'item.%' AND c.removed_by IS NULL AND c.body LIKE $1
         AND (c.path ~ '^impact/' OR c.path = 'scope_valid')`,
      [`%${text}%`],
    )
  )
    .filter(
      (x) =>
        field === undefined ||
        x.path === "scope_valid" ||
        String(x.body).includes(`"field":"${field}"`),
    )
    .map((x) => `${Number(x.seq)} ${x.path}`);
const replaysTheSame = async () => {
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
};
const formats = [true, false] as const;
const fmt = (old: boolean) => (old ? "earlier-version blocks" : "this version's blocks");

// H1: a title stretch cut by a revoke of [10-15, 10-20) (a value <-> no value boundary at 10-15);
// D's notes item on [09-10, 10-15) ends on the same date. Deleting D lists no entry: an item on
// another field says nothing about where a title stretch ends. Deleting the revoke lists them.
async function h1(old: boolean) {
  await base(["title", "notes"]);
  removalBlocksAsBefore(old);
  const a = await w(
    A,
    {
      intent: "insert",
      table: "plans",
      valid_from: "2026-09-01",
      valid_to: OPEN,
      set: { title: "aval" },
    },
    "src-a",
  );
  const on = { table: "plans", entity: a.ops[0].target.entity };
  const d = await w(
    C,
    {
      intent: "update",
      ...on,
      ver: a.ops[0].ver,
      valid_from: "2026-09-10",
      valid_to: "2026-10-15",
      set: { notes: "dnote" },
    },
    "src-d",
  );
  const b = await w(
    B,
    {
      intent: "update",
      ...on,
      ver: d.ops[0].ver,
      valid_from: "2026-10-01",
      valid_to: OPEN,
      set: { title: "bval" },
    },
    "src-b",
  );
  const g = await wn(
    USER,
    [
      {
        intent: "revoke",
        ...on,
        ver: b.ops[0].ver,
        valid_from: "2026-10-15",
        valid_to: "2026-10-20",
      },
    ],
    "src-g",
  );
  const u = await wn(A, [{ ...on, ver: g.ops[0].ver, revert: { undo: b.seq } }], "src-u");
  removalOwnDepsOnlyForTests(false);
  expect(item(u)).toBeDefined();
}
for (const old of formats) {
  it(
    `H1, ${fmt(old)}: deleting a notes write that ends on a title cut lists no entry`,
    async () => {
      await h1(old);
      expect((await deleteListing("src-d")).listed).toEqual([]);
    },
    T,
  );
  it(
    `H1, ${fmt(old)}: deleting the revoke that cuts lists the entries, and its end goes`,
    async () => {
      await h1(old);
      const { d, listed } = await deleteListing("src-g");
      expect(listed.filter((p) => p.startsWith("impact/")).length).toBeGreaterThan(0);
      await execute(d);
      expect(await entriesHolding("2026-10-20", "f1")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );
}

// H2: the undone request has two title items end to end ([10-01, 10-20), [10-20, 11-01)); C cuts
// [10-20, 10-25). The first stretch ends at 10-20, its item's own end, but the operation goes on
// underneath: C is where it is cut. Deleting C lists the title entries.
for (const old of formats)
  it(
    `H2, ${fmt(old)}: a cut where the undone operation goes on underneath is C's`,
    async () => {
      await base(["title", "notes"]);
      removalBlocksAsBefore(old);
      const a = await w(
        A,
        {
          intent: "insert",
          table: "plans",
          valid_from: "2026-09-01",
          valid_to: OPEN,
          set: { title: "aval" },
        },
        "src-a",
      );
      const on = { table: "plans", entity: a.ops[0].target.entity };
      const b = await wn(
        B,
        [
          {
            intent: "update",
            ...on,
            ver: a.ops[0].ver,
            valid_from: "2026-10-01",
            valid_to: "2026-10-20",
            set: { title: "bval" },
          },
          {
            intent: "update",
            ...on,
            ver: a.ops[0].ver,
            valid_from: "2026-10-20",
            valid_to: "2026-11-01",
            set: { title: "bvaltwo" },
          },
        ],
        "src-b",
      );
      const t = await wn(
        C,
        [
          {
            intent: "update",
            ...on,
            ver: b.ops.at(-1).ver,
            valid_from: "2026-10-20",
            valid_to: "2026-10-25",
            set: { title: "tval" },
          },
        ],
        "src-t",
      );
      const u = await wn(A, [{ ...on, ver: t.ops[0].ver, revert: { undo: b.seq } }], "src-u");
      removalOwnDepsOnlyForTests(false);
      expect(item(u)).toBeDefined();
      const { d, listed } = await deleteListing("src-t");
      expect(listed.filter((p) => p.startsWith("impact/")).length).toBeGreaterThanOrEqual(2);
      await execute(d);
      expect(await entriesHolding("2026-10-25", "f1")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

// H3 after: the scope's end is title's own (10-10); the undone notes item [10-05, 10-20) is wholly
// covered by C's notes write, made after the undo. C keeps it out of the scope: deleting C lists
// the scope.
for (const old of formats)
  it(
    `H3, ${fmt(old)}: a later write that keeps a taken item out of the scope is its source`,
    async () => {
      await base(["title", "notes"]);
      removalBlocksAsBefore(old);
      const a = await w(
        A,
        {
          intent: "insert",
          table: "plans",
          valid_from: "2026-09-01",
          valid_to: OPEN,
          set: { title: "aval" },
        },
        "src-a",
      );
      const on = { table: "plans", entity: a.ops[0].target.entity };
      const b = await wn(
        B,
        [
          {
            intent: "update",
            ...on,
            ver: a.ops[0].ver,
            valid_from: "2026-10-01",
            valid_to: "2026-10-10",
            set: { title: "bval" },
          },
          {
            intent: "update",
            ...on,
            ver: a.ops[0].ver,
            valid_from: "2026-10-05",
            valid_to: "2026-10-20",
            set: { notes: "bnote" },
          },
        ],
        "src-b",
      );
      const bver = b.ops.at(-1).ver;
      const u = await wn(A, [{ ...on, ver: bver, revert: { undo: b.seq } }], "src-u");
      await wn(
        C,
        [
          {
            intent: "update",
            ...on,
            ver: bver,
            valid_from: "2026-10-05",
            valid_to: "2026-10-20",
            set: { notes: "cnote" },
          },
        ],
        "src-t",
      );
      removalOwnDepsOnlyForTests(false);
      expect(item(u)).toBeDefined();
      expect((await deleteListing("src-t")).listed).toContain("scope_valid");
    },
    T,
  );

// H4b: a revoke g of [10-10, 10-20); A undoes B (awaits); C fills notes on [10-12, 10-15); the user
// undoes g, restoring around C's fill. The refreshed scope and title stretches stop at 10-12 and
// 10-15: the restore's write-backs bound what g still covers. Deleting C lists the scope, and its
// dates go.
for (const old of formats)
  it(
    `H4b, ${fmt(old)}: the write-backs of the revert that registers a coverer are the scope's sources`,
    async () => {
      await base(["title", "notes"]);
      removalBlocksAsBefore(old);
      const a = await w(
        A,
        {
          intent: "insert",
          table: "plans",
          valid_from: "2026-09-01",
          valid_to: OPEN,
          set: { title: "aval" },
        },
        "src-a",
      );
      const on = { table: "plans", entity: a.ops[0].target.entity };
      const b = await w(
        B,
        {
          intent: "update",
          ...on,
          ver: a.ops[0].ver,
          valid_from: "2026-10-01",
          valid_to: OPEN,
          set: { title: "bval" },
        },
        "src-b",
      );
      const g = await wn(
        USER,
        [
          {
            intent: "revoke",
            ...on,
            ver: b.ops[0].ver,
            valid_from: "2026-10-10",
            valid_to: "2026-10-20",
          },
        ],
        "src-g",
      );
      const u = await wn(A, [{ ...on, ver: g.ops[0].ver, revert: { undo: b.seq } }], "src-u");
      const c = await wn(
        C,
        [
          {
            intent: "update",
            ...on,
            ver: g.ops[0].ver,
            valid_from: "2026-10-12",
            valid_to: "2026-10-15",
            set: { notes: "cnote" },
          },
        ],
        "src-t",
      );
      await wn(USER, [{ ...on, ver: c.ops[0].ver, revert: { undo: g.seq } }], "src-ug");
      removalOwnDepsOnlyForTests(false);
      expect(item(u)).toBeDefined();
      const { d, listed } = await deleteListing("src-t");
      expect(listed).toContain("scope_valid");
      await execute(d);
      expect(await entriesHolding("2026-10-12", "f1")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

// H5: B writes title from 10-01 and notes on [10-15, 10-20); A undoes B; then C writes title on
// [10-15, 10-20). C cuts the refreshed title stretches, but not the scope: notes' write-back fills
// that stretch. Deleting C lists the entries, not the scope.
for (const old of formats)
  it(
    `H5, ${fmt(old)}: a cover wholly inside the scope is not its source`,
    async () => {
      await base(["title", "notes"]);
      removalBlocksAsBefore(old);
      const a = await w(
        A,
        {
          intent: "insert",
          table: "plans",
          valid_from: "2026-09-01",
          valid_to: OPEN,
          set: { title: "aval" },
        },
        "src-a",
      );
      const on = { table: "plans", entity: a.ops[0].target.entity };
      const b = await wn(
        B,
        [
          {
            intent: "update",
            ...on,
            ver: a.ops[0].ver,
            valid_from: "2026-10-01",
            valid_to: OPEN,
            set: { title: "bval" },
          },
          {
            intent: "update",
            ...on,
            ver: a.ops[0].ver,
            valid_from: "2026-10-15",
            valid_to: "2026-10-20",
            set: { notes: "bnote" },
          },
        ],
        "src-b",
      );
      const bver = b.ops.at(-1).ver;
      const u = await wn(A, [{ ...on, ver: bver, revert: { undo: b.seq } }], "src-u");
      await wn(
        C,
        [
          {
            intent: "update",
            ...on,
            ver: bver,
            valid_from: "2026-10-15",
            valid_to: "2026-10-20",
            set: { title: "tval" },
          },
        ],
        "src-t",
      );
      removalOwnDepsOnlyForTests(false);
      expect(item(u)).toBeDefined();
      const { listed } = await deleteListing("src-t");
      expect(listed.filter((p) => p.startsWith("impact/")).length).toBeGreaterThan(0);
      expect(listed).not.toContain("scope_valid");
    },
    T,
  );

// H6: the #1119 revoke history with a conflict candidate D on [10-15, 10-18), kept out by
// keep_effective (never in effect), starting on C's start, the cut of the bval stretch. Deleting D
// lists no revoke entry: a candidate cuts nothing.
for (const old of formats)
  it(
    `H6, ${fmt(old)}: a candidate starting on a cut is not its source`,
    async () => {
      await base(["title", "notes"]);
      removalBlocksAsBefore(old);
      const a = await w(
        A,
        {
          intent: "insert",
          table: "plans",
          valid_from: "2026-09-01",
          valid_to: OPEN,
          set: { title: "aval" },
        },
        "src-a",
      );
      const on = { table: "plans", entity: a.ops[0].target.entity };
      const b = await w(
        B,
        {
          intent: "update",
          ...on,
          ver: a.ops[0].ver,
          valid_from: "2026-10-01",
          valid_to: OPEN,
          set: { title: "bval" },
        },
        "src-b",
      );
      const t = await w(
        C,
        {
          intent: "update",
          ...on,
          ver: b.ops[0].ver,
          valid_from: "2026-10-15",
          valid_to: "2026-10-20",
          set: { title: "tval" },
        },
        "src-t",
      );
      const d = await wn(
        C,
        [
          {
            intent: "update",
            ...on,
            ver: a.ops[0].ver,
            valid_from: "2026-10-15",
            valid_to: "2026-10-18",
            set: { title: "dval" },
          },
        ],
        "src-d",
      );
      const ci = item(d) as string;
      const det: Any = await pending(s.store, ctx(), { id: ci } as never);
      await resolve(
        s.store,
        ctx(USER),
        { id: ci, decision: "keep_effective", item_ver: det.item_ver } as never,
        { anchor } as never,
      );
      const r = await wn(
        A,
        [
          {
            intent: "revoke",
            ...on,
            ver: t.ops[0].ver,
            valid_from: "2026-10-05",
            valid_to: "2026-11-01",
          },
        ],
        "src-r",
      );
      removalOwnDepsOnlyForTests(false);
      expect(item(r)).toBeDefined();
      expect((await deleteListing("src-d")).listed.filter((p) => p.startsWith("impact/"))).toEqual(
        [],
      );
    },
    T,
  );

// H7b: the #1119 revoke history with an earlier title write Z on [09-10, 10-15), covered by B
// (acknowledged) from 10-01: Z ends on C's start, the cut of the bval stretch. Deleting Z lists no
// revoke entry: an earlier item does not cut a later one.
for (const old of formats)
  it(
    `H7b, ${fmt(old)}: an earlier write ending on a cut is not its source`,
    async () => {
      await base(["title", "notes"]);
      removalBlocksAsBefore(old);
      const a = await w(
        A,
        {
          intent: "insert",
          table: "plans",
          valid_from: "2026-09-01",
          valid_to: OPEN,
          set: { title: "aval" },
        },
        "src-a",
      );
      const on = { table: "plans", entity: a.ops[0].target.entity };
      const z = await w(
        C,
        {
          intent: "update",
          ...on,
          ver: a.ops[0].ver,
          valid_from: "2026-09-10",
          valid_to: "2026-10-15",
          set: { title: "zval" },
        },
        "src-z",
      );
      const b = await wn(
        B,
        [
          {
            intent: "update",
            ...on,
            ver: z.ops[0].ver,
            valid_from: "2026-10-01",
            valid_to: OPEN,
            set: { title: "bval" },
            acknowledge: ["overwrite"],
          },
        ],
        "src-b",
      );
      const t = await wn(
        C,
        [
          {
            intent: "update",
            ...on,
            ver: b.ops[0].ver,
            valid_from: "2026-10-15",
            valid_to: "2026-10-20",
            set: { title: "tval" },
          },
        ],
        "src-t",
      );
      const r = await wn(
        A,
        [
          {
            intent: "revoke",
            ...on,
            ver: t.ops[0].ver,
            valid_from: "2026-10-05",
            valid_to: "2026-11-01",
          },
        ],
        "src-r",
      );
      removalOwnDepsOnlyForTests(false);
      expect(item(r)).toBeDefined();
      expect((await deleteListing("src-z")).listed.filter((p) => p.startsWith("impact/"))).toEqual(
        [],
      );
    },
    T,
  );

// Blocks a deletion gave in its own item event, under a deletion confirmed before 0.5.1 (earlier
// form) and still pending: they were worked out on the replay with that deletion, so a deletion
// works their sources out on that state too (09 §3.5). A title from 09-01 (A); B's title on
// [10-15, 10-20) and on [10-25, 10-28); A proposes a revoke R2 of [10-15, 10-20), awaiting (it
// removes B's values); C proposes a revoke of [10-05, 11-01), awaiting.
const D = `ci_${"5".repeat(26)}`;
async function refreshed() {
  await base(["title", "notes"]);
  removalBlocksAsBefore(true);
  const a = await w(
    A,
    {
      intent: "insert",
      table: "plans",
      valid_from: "2026-09-01",
      valid_to: OPEN,
      set: { title: "aval" },
    },
    "src-a",
  );
  const on = { table: "plans", entity: a.ops[0].target.entity };
  const b = await w(
    B,
    {
      intent: "update",
      ...on,
      ver: a.ops[0].ver,
      valid_from: "2026-10-15",
      valid_to: "2026-10-20",
      set: { title: "bval" },
    },
    "src-b",
  );
  const b2 = await w(
    D,
    {
      intent: "update",
      ...on,
      ver: b.ops[0].ver,
      valid_from: "2026-10-25",
      valid_to: "2026-10-28",
      set: { title: "dval" },
    },
    "src-d",
  );
  const r2 = await wn(
    A,
    [
      {
        intent: "revoke",
        ...on,
        ver: b2.ops[0].ver,
        valid_from: "2026-10-15",
        valid_to: "2026-10-20",
      },
    ],
    "src-r2",
  );
  expect(item(r2)).toBeDefined();
  const r = await wn(
    C,
    [
      {
        intent: "revoke",
        ...on,
        ver: b2.ops[0].ver,
        valid_from: "2026-10-05",
        valid_to: "2026-11-01",
      },
    ],
    "src-r",
  );
  expect(item(r)).toBeDefined();
}
/** The removal entries the item events of deletions gave, unremoved, as `<seq> <path>`. */
const givenByDeletions = async () =>
  (
    await q(
      `SELECT c.seq, c.path FROM log_content c JOIN log_events e ON e.seq = c.seq
         JOIN log_events dl ON dl.seq = e.op AND dl.type = 'deletion.confirmed'
       WHERE e.type LIKE 'item.%' AND c.path ~ '^impact/' AND c.body IS NOT NULL`,
    )
  ).map((x) => `${Number(x.seq)} ${x.path}`);

it(
  "a cut that a pending deletion of the earlier form put in effect is a source of the blocks it gave",
  async () => {
    await refreshed();
    // D1: B's values go, so R2 no longer removes another principal's: it takes effect, and the
    // revoke's entries are given again, cut by it at 10-15 and 10-20.
    const d1 = await deleteListing("src-b");
    removalOwnDepsOnlyForTests(false);
    const given = await givenByDeletions();
    expect(given.length).toBeGreaterThan(0);
    // D2 takes R2 away: the entries D1 gave that end on its cut rest on it.
    const d2 = await deleteListing("src-r2");
    expect(d2.entries.filter((p) => given.includes(p)).length).toBeGreaterThan(0);
    await execute(d1.d);
    await execute(d2.d);
    expect(await entriesHolding("2026-10-20", "f1")).toEqual([]);
    await replaysTheSame();
  },
  T,
);

it(
  "a deletion confirmed after the one that gave a block is no source of it",
  async () => {
    await refreshed();
    // D1 takes D's values away: the revoke's entries are given again; R2 is still awaiting then,
    // so they do not rest on R2.
    const d1 = await deleteListing("src-d");
    removalOwnDepsOnlyForTests(false);
    const given = await givenByDeletions();
    expect(given.length).toBeGreaterThan(0);
    // D3, confirmed after D1, puts R2 in effect; D2 takes R2 away. As D1 gave them, the ends at
    // 10-15 and 10-20 of its two stretches of A's title were B's: nothing in them came from R2.
    const d3 = await deleteListing("src-b");
    const d2 = await deleteListing("src-r2");
    expect(d2.entries.filter((p) => given.includes(p))).toEqual([]);
    // Carried out, nothing is left that ends on R2's day.
    for (const x of [d1, d3, d2]) await execute(x.d);
    expect(await entriesHolding("2026-10-20", "f1")).toEqual([]);
    await replaysTheSame();
  },
  T,
);

/** The fields of the listed impact entries, by reading their blocks. */
const listedFields = async (entries: readonly string[]) => {
  const out: string[] = [];
  for (const p of entries.filter((x) => / impact\/\d+$/.test(x))) {
    const [seq, path] = p.split(" ");
    const r = await q("SELECT body FROM log_content WHERE seq = $1 AND path = $2", [
      Number(seq),
      path,
    ]);
    out.push(JSON.parse(r[0].body).field);
  }
  return [...new Set(out)].sort();
};

// N6: B wrote title from 10-01 and notes from 09-25 (both open); A undoes B. Then C writes title
// from 10-15 and notes from 10-15, in either order: the title stretch ends at 10-15 by C's title
// item, the notes stretch by C's notes item. A cut is by the same field only: deleting the notes
// write lists notes entries, never a title one, and the other way round.
const D5 = `ci_${"5".repeat(26)}`;
for (const old of formats)
  for (const order of ["title first", "notes first"] as const)
    for (const del of ["src-t", "src-dn"] as const)
      it(
        `N6, ${fmt(old)}, ${order}: deleting the ${del === "src-t" ? "title" : "notes"} cut lists only that field's entries`,
        async () => {
          await base(["title", "notes"]);
          removalBlocksAsBefore(old);
          const a = await w(
            A,
            {
              intent: "insert",
              table: "plans",
              valid_from: "2026-09-01",
              valid_to: OPEN,
              set: { title: "aval" },
            },
            "src-a",
          );
          const on = { table: "plans", entity: a.ops[0].target.entity };
          const b = await wn(
            B,
            [
              {
                intent: "update",
                ...on,
                ver: a.ops[0].ver,
                valid_from: "2026-10-01",
                valid_to: OPEN,
                set: { title: "bval" },
              },
              {
                intent: "update",
                ...on,
                ver: a.ops[0].ver,
                valid_from: "2026-09-25",
                valid_to: OPEN,
                set: { notes: "bnote" },
              },
            ],
            "src-b",
          );
          const bver = b.ops.at(-1).ver;
          const u = await wn(A, [{ ...on, ver: bver, revert: { undo: b.seq } }], "src-u");
          const tw = () =>
            wn(
              C,
              [
                {
                  intent: "update",
                  ...on,
                  ver: bver,
                  valid_from: "2026-10-15",
                  valid_to: OPEN,
                  set: { title: "tval" },
                },
              ],
              "src-t",
            );
          const dw = () =>
            wn(
              C,
              [
                {
                  intent: "update",
                  ...on,
                  ver: bver,
                  valid_from: "2026-10-15",
                  valid_to: OPEN,
                  set: { notes: "dnote" },
                },
              ],
              "src-dn",
            );
          for (const f of order === "title first" ? [tw, dw] : [dw, tw]) await f();
          removalOwnDepsOnlyForTests(false);
          expect(item(u)).toBeDefined();
          const { entries } = await deleteListing(del);
          expect(await listedFields(entries)).toEqual([del === "src-t" ? "f1" : "f2"]);
        },
        T,
      );

// The writes that keep part of a taken item out of an undo's scope are those the revert itself
// takes as covering it (03-deletion, reverting, steps 2 and 3): the cases below each write the
// deleted write after the undo, so that the proposal's own write-backs do not name it and only the
// scope's sources decide.

// K2: Z [09-10, 10-20) by C; Z2 [09-25, open), acknowledged; B title from 10-01, acknowledged; C
// cuts [10-15, 10-20); A undoes B. Z was written before B: it covers none of B's items, and is no
// source of the scope.
for (const old of formats)
  it(
    `K2, ${fmt(old)}: a write earlier than the taken item is no source of the scope`,
    async () => {
      await base(["title", "notes"]);
      removalBlocksAsBefore(old);
      const a = await w(
        A,
        {
          intent: "insert",
          table: "plans",
          valid_from: "2026-09-01",
          valid_to: OPEN,
          set: { title: "aval" },
        },
        "src-a",
      );
      const on = { table: "plans", entity: a.ops[0].target.entity };
      const z = await w(
        C,
        {
          intent: "update",
          ...on,
          ver: a.ops[0].ver,
          valid_from: "2026-09-10",
          valid_to: "2026-10-20",
          set: { title: "zval" },
        },
        "src-z",
      );
      const z2 = await wn(
        D5,
        [
          {
            intent: "update",
            ...on,
            ver: z.ops[0].ver,
            valid_from: "2026-09-25",
            valid_to: OPEN,
            set: { title: "z2val" },
            acknowledge: ["overwrite"],
          },
        ],
        "src-z2",
      );
      const b = await wn(
        B,
        [
          {
            intent: "update",
            ...on,
            ver: z2.ops[0].ver,
            valid_from: "2026-10-01",
            valid_to: OPEN,
            set: { title: "bval" },
            acknowledge: ["overwrite"],
          },
        ],
        "src-b",
      );
      const t = await wn(
        C,
        [
          {
            intent: "update",
            ...on,
            ver: b.ops[0].ver,
            valid_from: "2026-10-15",
            valid_to: "2026-10-20",
            set: { title: "tval" },
          },
        ],
        "src-t",
      );
      const u = await wn(A, [{ ...on, ver: t.ops[0].ver, revert: { undo: b.seq } }], "src-u");
      removalOwnDepsOnlyForTests(false);
      expect(item(u)).toBeDefined();
      expect((await deleteListing("src-z")).listed).not.toContain("scope_valid");
    },
    T,
  );

// K4: B title [10-01, 10-20); L title [10-10, 10-30), acknowledged; A undoes B with include_later
// (L a later entry, its domain [10-10, 10-20)); then C writes title on [10-25, 10-28). C's cover
// of L lies outside L's domain: no source of the scope.
for (const old of formats)
  it(
    `K4, ${fmt(old)}: a cover outside a later entry's domain is no source of the scope`,
    async () => {
      await base(["title", "notes"]);
      removalBlocksAsBefore(old);
      const a = await w(
        A,
        {
          intent: "insert",
          table: "plans",
          valid_from: "2026-09-01",
          valid_to: OPEN,
          set: { title: "aval" },
        },
        "src-a",
      );
      const on = { table: "plans", entity: a.ops[0].target.entity };
      const b = await w(
        B,
        {
          intent: "update",
          ...on,
          ver: a.ops[0].ver,
          valid_from: "2026-10-01",
          valid_to: "2026-10-20",
          set: { title: "bval" },
        },
        "src-b",
      );
      const l = await wn(
        D5,
        [
          {
            intent: "update",
            ...on,
            ver: b.ops[0].ver,
            valid_from: "2026-10-10",
            valid_to: "2026-10-30",
            set: { title: "lval" },
            acknowledge: ["overwrite"],
          },
        ],
        "src-l",
      );
      const u = await wn(
        A,
        [{ ...on, ver: l.ops[0].ver, revert: { undo: b.seq, include_later: true } }],
        "src-u",
      );
      await wn(
        C,
        [
          {
            intent: "update",
            ...on,
            ver: l.ops[0].ver,
            valid_from: "2026-10-25",
            valid_to: "2026-10-28",
            set: { title: "tval" },
          },
        ],
        "src-t",
      );
      removalOwnDepsOnlyForTests(false);
      expect(item(u)).toBeDefined();
      expect((await deleteListing("src-t")).listed).not.toContain("scope_valid");
    },
    T,
  );

// K5: B title from 10-01; g revokes [10-10, 10-20); the user undoes g (g registered as reverted
// there); A undoes B (awaits); then C writes title on [10-10, 10-20), which refreshes the scope.
// g covers nothing of B any more, so it keeps nothing out of the scope: the scope this version
// writes does not name it. (Which blocks deleting g lists says nothing here: g's deletion restates
// the restore's write-backs, which the proposal's own write-backs name, and so lists the scope by
// rule 1 all the same, a known behaviour of 09 §3.5.)
it(
  "K5: a write registered as reverted over its whole cover is no source of the scope",
  async () => {
    await base(["title", "notes"]);
    const a = await w(
      A,
      {
        intent: "insert",
        table: "plans",
        valid_from: "2026-09-01",
        valid_to: OPEN,
        set: { title: "aval" },
      },
      "src-a",
    );
    const on = { table: "plans", entity: a.ops[0].target.entity };
    const b = await w(
      B,
      {
        intent: "update",
        ...on,
        ver: a.ops[0].ver,
        valid_from: "2026-10-01",
        valid_to: OPEN,
        set: { title: "bval" },
      },
      "src-b",
    );
    const g = await wn(
      USER,
      [
        {
          intent: "revoke",
          ...on,
          ver: b.ops[0].ver,
          valid_from: "2026-10-10",
          valid_to: "2026-10-20",
        },
      ],
      "src-g",
    );
    const ug = await wn(USER, [{ ...on, ver: g.ops[0].ver, revert: { undo: g.seq } }], "src-ug");
    const u = await wn(A, [{ ...on, ver: ug.ops[0].ver, revert: { undo: b.seq } }], "src-u");
    await wn(
      C,
      [
        {
          intent: "update",
          ...on,
          ver: ug.ops[0].ver,
          valid_from: "2026-10-10",
          valid_to: "2026-10-20",
          set: { title: "tval" },
        },
      ],
      "src-t",
    );
    expect(item(u)).toBeDefined();
    const gEvent = Number(
      (await q("SELECT seq FROM log_events WHERE type = 'write.base' AND op = $1", [g.seq]))[0].seq,
    );
    const deps = await q(
      `SELECT d.dep_event FROM block_deps d
       WHERE d.path = 'scope_valid' AND d.seq = (SELECT max(c.seq) FROM log_content c WHERE c.path = 'scope_valid')`,
    );
    expect(deps.length).toBeGreaterThan(0);
    expect(deps.map((x) => Number(x.dep_event))).not.toContain(gEvent);
  },
  T,
);

// H4: a revoke g of [10-10, 10-20) over B's title; C fills notes on [10-12, 10-15) inside it; the
// user undoes g, which restores around C's fill, so g stays in effect on [10-12, 10-15). A then
// undoes B: its own write-back stops at 10-12 and starts again at 10-15, where g still covers B,
// bounded by the restore's write-backs. Deleting C restates those; once carried out, nothing but
// the deletion's own blocks holds C's dates, the undo's write-back included, open or closed.
for (const old of formats)
  for (const closed of [false, true])
    it(
      `H4, ${fmt(old)}, ${closed ? "closed" : "open"}: an undo's write-back names the write-backs that bound a covering revoke`,
      async () => {
        await base(["title", "notes"]);
        removalBlocksAsBefore(old);
        writeBackRegistrarsOffForTests(old);
        const a = await w(
          A,
          {
            intent: "insert",
            table: "plans",
            valid_from: "2026-09-01",
            valid_to: OPEN,
            set: { title: "aval" },
          },
          "src-a",
        );
        const on = { table: "plans", entity: a.ops[0].target.entity };
        const b = await w(
          B,
          {
            intent: "update",
            ...on,
            ver: a.ops[0].ver,
            valid_from: "2026-10-01",
            valid_to: OPEN,
            set: { title: "bval" },
          },
          "src-b",
        );
        const g = await wn(
          USER,
          [
            {
              intent: "revoke",
              ...on,
              ver: b.ops[0].ver,
              valid_from: "2026-10-10",
              valid_to: "2026-10-20",
            },
          ],
          "src-g",
        );
        const c = await wn(
          C,
          [
            {
              intent: "update",
              ...on,
              ver: g.ops[0].ver,
              valid_from: "2026-10-12",
              valid_to: "2026-10-15",
              set: { notes: "cnote" },
            },
          ],
          "src-t",
        );
        const ug = await wn(
          USER,
          [{ ...on, ver: c.ops[0].ver, revert: { undo: g.seq } }],
          "src-ug",
        );
        const u = await wn(A, [{ ...on, ver: ug.ops[0].ver, revert: { undo: b.seq } }], "src-u");
        removalOwnDepsOnlyForTests(false);
        writeBackRegistrarsOffForTests(false);
        const id = item(u) as string;
        expect(id).toBeDefined();
        if (!old) {
          // This version names the restore's write-backs in the undo's own write-back.
          const eventOf = async (op: number) =>
            Number(
              (await q("SELECT seq FROM log_events WHERE type = 'write.base' AND op = $1", [op]))[0]
                .seq,
            );
          const [uEvent, ugEvent] = [await eventOf(u.seq), await eventOf(ug.seq)];
          const deps = await q(
            "SELECT dep_event FROM block_deps WHERE seq = $1 AND path LIKE 'span/%'",
            [uEvent],
          );
          expect(deps.map((x) => Number(x.dep_event))).toContain(ugEvent);
        }
        if (closed) {
          const det: Any = await pending(s.store, ctx(), { id } as never);
          await resolve(
            s.store,
            ctx(USER),
            { id, decision: "reject", item_ver: det.item_ver } as never,
            { anchor } as never,
          );
        }
        const holding = () =>
          q(
            `SELECT c.seq, c.path FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE c.removed_by IS NULL AND c.body LIKE '%2026-10-12%'
             AND e.type NOT IN ('deletion.confirmed', 'deletion.executed')`,
          ).then((r) => r.map((x) => `${Number(x.seq)} ${x.path}`));
        expect((await holding()).length).toBeGreaterThan(0);
        const { d } = await deleteListing("src-t");
        await execute(d);
        expect(await holding()).toEqual([]);
        expect(await holdingDate("2026-10-15")).toEqual([]);
        await replaysTheSame();
      },
      T,
    );

// Revert write-backs past the undo (#1171): a confirmation's and a merge-base revert's, the
// interval filter on registrations, and a write-back a pending deletion of an earlier version
// restated. H4's history, extended.
const eventOf = async (op: number) =>
  Number(
    (await q("SELECT seq FROM log_events WHERE type = 'write.base' AND op = $1", [op]))[0].seq,
  );
const positions = async () => {
  const r = await q(
    "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions' ORDER BY c.seq DESC LIMIT 1",
  );
  return (JSON.parse(r[0]?.body ?? "[]") as Any[]).map((x) => `${x.seq} ${x.path}`);
};
const confirmOnly = async (text: string) => {
  const pv: Any = await previewDeletion(s.store, { sources: [await src(text)] });
  const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
    binding: pv.binding,
    handle: `dc_${++h}`,
  });
  return { d, pos: await positions() };
};
const holdingDate = (date: string) =>
  q(
    `SELECT c.seq, c.path FROM log_content c JOIN log_events e ON e.seq = c.seq
     WHERE c.removed_by IS NULL AND c.body LIKE $1
       AND e.type NOT IN ('deletion.confirmed', 'deletion.executed')`,
    [`%${date}%`],
  ).then((r) => r.map((x) => `${Number(x.seq)} ${x.path}`));
const spansOf = async (ev: number) =>
  (
    await q(
      "SELECT c.path, c.body, c.removed_by FROM log_content c WHERE c.seq = $1 AND c.path LIKE 'span/%' ORDER BY c.path",
      [ev],
    )
  ).map((x) => `${x.path} ${x.body} ${x.removed_by ?? ""}`);

/** H4's history up to the undo of g; `extra` runs between. */
async function h4(old: boolean, opts: { uug?: boolean; notesE?: boolean } = {}) {
  await base(["title", "notes"]);
  removalBlocksAsBefore(old);
  writeBackRegistrarsOffForTests(old);
  const a = await w(
    A,
    {
      intent: "insert",
      table: "plans",
      valid_from: "2026-09-01",
      valid_to: OPEN,
      set: { title: "aval" },
    },
    "src-a",
  );
  const on = { table: "plans", entity: a.ops[0].target.entity };
  const b = await w(
    B,
    {
      intent: "update",
      ...on,
      ver: a.ops[0].ver,
      valid_from: "2026-10-01",
      valid_to: OPEN,
      set: { title: "bval" },
    },
    "src-b",
  );
  const g = await wn(
    USER,
    [
      {
        intent: "revoke",
        ...on,
        ver: b.ops[0].ver,
        valid_from: "2026-10-10",
        valid_to: "2026-10-20",
      },
    ],
    "src-g",
  );
  const c = await wn(
    C,
    [
      {
        intent: "update",
        ...on,
        ver: g.ops[0].ver,
        valid_from: "2026-10-12",
        valid_to: "2026-10-15",
        set: { notes: "cnote" },
      },
    ],
    "src-t",
  );
  let ver = c.ops[0].ver;
  if (opts.notesE) {
    const e = await wn(
      C,
      [
        {
          intent: "update",
          ...on,
          ver,
          valid_from: "2026-11-01",
          valid_to: "2026-11-05",
          set: { notes: "enote" },
        },
      ],
      "src-e",
    );
    ver = e.ops[0].ver;
  }
  const ug = await wn(USER, [{ ...on, ver, revert: { undo: g.seq } }], "src-ug");
  ver = ug.ops[0].ver;
  let uug: Any;
  if (opts.uug) {
    uug = await wn(USER, [{ ...on, ver, revert: { undo: ug.seq } }], "src-uug");
    ver = uug.ops[0].ver;
  }
  return { a, b, g, c, ug, uug, on, ver };
}
const done = () => {
  removalOwnDepsOnlyForTests(false);
  writeBackRegistrarsOffForTests(false);
};

// 1. Confirming the undo: the confirmation's own write-back.
for (const old of formats)
  it(
    `R1, ${fmt(old)}: the write-back of an undo's confirmation names the write-backs that bound a covering revoke`,
    async () => {
      const { b, on, ver } = await h4(old);
      const u = await wn(A, [{ ...on, ver, revert: { undo: b.seq } }], "src-u");
      const id = item(u) as string;
      expect(id).toBeDefined();
      const det: Any = await pending(s.store, ctx(), { id } as never);
      await resolve(
        s.store,
        ctx(USER),
        { id, decision: "confirm", item_ver: det.item_ver } as never,
        { anchor } as never,
      );
      done();
      const before = await holdingDate("2026-10-12");
      expect(before.length).toBeGreaterThan(0);
      const { d } = await confirmOnly("src-t");
      await execute(d);
      expect(await holdingDate("2026-10-12")).toEqual([]);
      expect(await holdingDate("2026-10-15")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

// 3. take_previous over the H4 shape: D writes title having seen A's version.
for (const old of formats)
  it(
    `R3, ${fmt(old)}: so does the write-back of taking the previous value`,
    async () => {
      const { a, on } = await h4(old);
      const dd = await wn(
        C,
        [
          {
            intent: "update",
            ...on,
            ver: a.ops[0].ver,
            valid_from: "2026-10-01",
            valid_to: OPEN,
            set: { title: "dval" },
          },
        ],
        "src-d",
      );
      const id = item(dd) as string;
      expect(id).toBeDefined();
      const det: Any = await pending(s.store, ctx(), { id } as never);
      await resolve(
        s.store,
        ctx(USER),
        { id, decision: "take_previous", item_ver: det.item_ver } as never,
        { anchor } as never,
      );
      done();
      const { d } = await confirmOnly("src-t");
      await execute(d);
      expect(await holdingDate("2026-10-12")).toEqual([]);
      expect(await holdingDate("2026-10-15")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

// 6. The interval filter: an earlier title write F on [10-01, 10-05) splits u's write-back; its
// first item [10-01, 10-05) meets no registration of g and must not be listed by deleting C.
for (const old of formats)
  it(
    `R6, ${fmt(old)}: a write-back stretch no registration meets is not listed`,
    async () => {
      await base(["title", "notes"]);
      removalBlocksAsBefore(old);
      writeBackRegistrarsOffForTests(old);
      const a = await w(
        A,
        {
          intent: "insert",
          table: "plans",
          valid_from: "2026-09-01",
          valid_to: OPEN,
          set: { title: "aval" },
        },
        "src-a",
      );
      const on = { table: "plans", entity: a.ops[0].target.entity };
      const f = await w(
        B,
        {
          intent: "update",
          ...on,
          ver: a.ops[0].ver,
          valid_from: "2026-10-05",
          valid_to: OPEN,
          set: { title: "b0val" },
        },
        "src-f",
      );
      const b = await w(
        USER,
        {
          intent: "update",
          ...on,
          ver: f.ops[0].ver,
          valid_from: "2026-10-01",
          valid_to: OPEN,
          set: { title: "bval" },
        },
        "src-b",
      );
      let bconf: Any;
      {
        const bid = item(b) as string;
        const det: Any = await pending(s.store, ctx(), { id: bid } as never);
        bconf = await resolve(
          s.store,
          ctx(USER),
          { id: bid, decision: "confirm", item_ver: det.item_ver } as never,
          { anchor } as never,
        );
      }
      const curVer = async (): Promise<string> => {
        const r: Any = await query(s.store, ctx(), {
          table: "plans",
          include_revoked: true,
        } as never);
        return (r.rows as Any[]).find((x) => JSON.stringify(x).includes(on.entity))?.ver as string;
      };
      const g = await wn(
        USER,
        [
          {
            intent: "revoke",
            ...on,
            ver: await curVer(),
            valid_from: "2026-10-10",
            valid_to: "2026-10-20",
          },
        ],
        "src-g",
      );
      const c = await wn(
        C,
        [
          {
            intent: "update",
            ...on,
            ver: g.ops[0].ver,
            valid_from: "2026-10-12",
            valid_to: "2026-10-15",
            set: { notes: "cnote" },
          },
        ],
        "src-t",
      );
      const ug = await wn(USER, [{ ...on, ver: c.ops[0].ver, revert: { undo: g.seq } }], "src-ug");
      const u = await wn(
        A,
        [{ ...on, ver: ug.ops[0].ver, revert: { undo: bconf.write.seq } }],
        "src-u",
      );
      done();
      const uE = await eventOf(u.seq);
      const { d, pos } = await confirmOnly("src-t");
      const mine = pos.filter((p) => p.startsWith(`${uE} span/`));
      expect(mine.length).toBeGreaterThan(0);
      const firstPath = (await spansOf(uE))
        .find((x) => x.includes('"from":"2026-10-01","to":"2026-10-05"'))
        ?.split(" ")[0];
      expect(firstPath).toBeDefined();
      expect(mine).not.toContain(`${uE} ${firstPath}`);
      await execute(d);
      expect(await holdingDate("2026-10-12")).toEqual([]);
      expect(await holdingDate("2026-10-15")).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

// 7. A deletion confirmed before 0.5.1, still pending, restated u's write-back (old deps); after the
// upgrade C's deletion must still clear that restated block.
it(
  "R7: a write-back an earlier version's pending deletion restated is cleared by a later deletion",
  async () => {
    await base(["title", "notes"]);
    removalBlocksAsBefore(true);
    writeBackRegistrarsOffForTests(true);
    const a = await w(
      A,
      {
        intent: "insert",
        table: "plans",
        valid_from: "2026-09-01",
        valid_to: OPEN,
        set: { title: "aval" },
      },
      "src-a",
    );
    const on = { table: "plans", entity: a.ops[0].target.entity };
    const a1 = await w(
      A,
      {
        intent: "update",
        ...on,
        ver: a.ops[0].ver,
        valid_from: "2026-09-15",
        valid_to: OPEN,
        set: { title: "a1val" },
      },
      "src-a1",
    );
    const b = await w(
      B,
      {
        intent: "update",
        ...on,
        ver: a1.ops[0].ver,
        valid_from: "2026-10-01",
        valid_to: OPEN,
        set: { title: "bval" },
      },
      "src-b",
    );
    const g = await wn(
      USER,
      [
        {
          intent: "revoke",
          ...on,
          ver: b.ops[0].ver,
          valid_from: "2026-10-10",
          valid_to: "2026-10-20",
        },
      ],
      "src-g",
    );
    const c = await wn(
      C,
      [
        {
          intent: "update",
          ...on,
          ver: g.ops[0].ver,
          valid_from: "2026-10-12",
          valid_to: "2026-10-15",
          set: { notes: "cnote" },
        },
      ],
      "src-t",
    );
    const ug = await wn(USER, [{ ...on, ver: c.ops[0].ver, revert: { undo: g.seq } }], "src-ug");
    const u = await wn(A, [{ ...on, ver: ug.ops[0].ver, revert: { undo: b.seq } }], "src-u");
    expect(item(u)).toBeDefined();
    const first = await confirmOnly("src-a1");
    done();
    const rs = () =>
      q(
        "SELECT c.seq, c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path LIKE 'restated/%' AND c.removed_by IS NULL",
      ).then((r) => r.map((x) => `${Number(x.seq)} ${x.path} ${String(x.body).slice(0, 400)}`));
    const second = await confirmOnly("src-t");
    await execute(first.d);
    await execute(second.d);
    const left = (await rs()).filter((x) => x.includes("2026-10-12"));
    expect(left).toEqual([]);
    expect(await holdingDate("2026-10-12")).toEqual([]);
    expect(await holdingDate("2026-10-15")).toEqual([]);
    await replaysTheSame();
  },
  T,
);

/** Log blocks with `text` in them, as `<seq> <path>`: after a deletion of what alone said it, none. */
const blocksHolding = async (text: string) =>
  (
    await q("SELECT seq, path FROM log_content WHERE body LIKE $1 ORDER BY seq, path", [
      `%${text}%`,
    ])
  ).map((x) => `${Number(x.seq)} ${x.path}`);

// A stretch the first operation of a request leaves, cut by the second one (#1661): both have the
// request's operation number.
it.each([
  ["this version's entries", true],
  ["entries that do not name it", false],
])(
  "a stretch cut by a later operation of the same request names that operation: %s",
  async (_, named) => {
    await base(["x", "y"]);
    const first = await w(
      A,
      { table: "plans", intent: "insert", valid_from: "2026-08-04", set: { x: "a", y: "a" } },
      "both from August",
    );
    const on = { table: "plans", entity: first.ops[0].target.entity };
    const more = { ...on, intent: "update", acknowledge: ["overwrite"] };
    const second = await w(
      A,
      { ...more, ver: first.ops[0].ver, valid_from: "2026-02-13", set: { x: "b" } },
      "x from February",
    );
    const held = await w(
      A,
      {
        ...on,
        intent: "update",
        ver: second.ops[0].ver,
        valid_from: "2026-03-04",
        valid_to: "2026-08-13",
        set: { x: "c" },
      },
      "x from March to August",
    );
    expect(item(held)).toBeDefined();
    await write(s.store, ctx(B), {
      sv: 1,
      evidence: [
        { kind: "user_message", text: "x late in March" },
        { kind: "user_message", text: "x in May" },
      ],
      ops: [
        { ...more, valid_from: "2026-03-22", set: { x: "d" }, evidence_refs: [0] },
        { ...more, valid_from: "2026-05-04", set: { x: "e" }, evidence_refs: [1] },
      ].map((o) => ({ ...o, ver: second.ops[0].ver })),
    } as never);
    const cut = await q(
      "SELECT seq, path, body FROM log_content WHERE path LIKE 'impact/%' AND body LIKE '%\"to\":\"2026-05-04\"%'",
    );
    expect(cut.length).toBeGreaterThan(0);
    // Earlier versions named only the operation that gave the stretch, the first of the two.
    for (const x of cut) {
      const b = JSON.parse(x.body);
      const first = Math.min(...b.deps.map((r: Any) => r.event));
      const later = b.deps.filter((r: Any) => r.event !== first);
      expect(later).toHaveLength(1);
      if (named) continue;
      b.deps = b.deps.filter((r: Any) => r.event === first);
      await s.store.write(async (tx) => {
        await tx.query("UPDATE log_content SET body = $3 WHERE seq = $1 AND path = $2", [
          x.seq,
          x.path,
          JSON.stringify(b),
        ]);
        await tx.query("DELETE FROM block_deps WHERE seq = $1 AND path = $2 AND dep_event = $3", [
          x.seq,
          x.path,
          later[0].event,
        ]);
      });
    }
    const { d } = await deleteListing("x in May");
    await execute(d);
    expect(await blocksHolding("2026-05-04")).toEqual([]);
    await replaysTheSame();
  },
  T,
);

// The interval of an undo that waits ends where a write of `y` begins, and the value of `x` goes on
// past it (#1661). `named`: as this version writes the entry of `x`; otherwise as earlier ones did,
// which named that write in `scope_valid` only.
it.each([
  ["this version's entries", true],
  ["entries that do not name it", false],
])(
  "a value going on past the edge of its item, where another field changes: %s",
  async (_, named) => {
    await base(["x", "y"]);
    const first = await w(
      A,
      { table: "plans", intent: "insert", valid_from: "2026-05-13", set: { x: "a", y: "a" } },
      "both from May",
    );
    const on = { table: "plans", entity: first.ops[0].target.entity, acknowledge: ["overwrite"] };
    const second = await w(
      A,
      {
        table: "plans",
        entity: on.entity,
        intent: "update",
        ver: first.ops[0].ver,
        valid_from: "2026-03-13",
        set: { x: "b", y: "b" },
      },
      "both from March",
    );
    const undo = await w(
      A,
      { table: "plans", entity: on.entity, ver: second.ops[0].ver, revert: { undo: second.seq } },
      "undo that",
    );
    expect(item(undo)).toBeDefined();
    const other = await w(
      B,
      {
        ...on,
        intent: "update",
        ver: undo.ops[0].ver ?? second.ops[0].ver,
        valid_from: "2026-04-04",
        set: { y: "c" },
      },
      "y from April",
    );
    const both = await w(
      A,
      { ...on, intent: "correct", ver: other.ops[0].ver, set: { x: "d", y: "d" } },
      "both are d",
    );
    const one = await deleteListing("both from May");
    const entry = async () =>
      await q(
        `SELECT seq, path, body FROM log_content
         WHERE path LIKE 'current/%' AND body::jsonb ->> 'field' = 'f1'
           AND body::jsonb -> 'valid' ->> 'to' = '2026-04-04'`,
      );
    const given = await entry();
    expect(given.length).toBeGreaterThan(0);
    const baseOf = async (seq: number) =>
      Number(
        (
          await q(
            `SELECT seq FROM log_events WHERE type = 'write.base' AND op =
               (SELECT op FROM log_events WHERE seq = $1)`,
            [seq],
          )
        )[0].seq,
      );
    // What earlier versions left out: the write of `y`, and the item of the correction on `y`,
    // which starts where it does.
    const [event, correction] = [await baseOf(other.seq), await baseOf(both.seq)];
    const left = (r: Any) => r.event === event || (r.event === correction && r.field === "f2");
    for (const x of given) {
      const b = JSON.parse(x.body);
      expect(b.deps.filter(left)).toHaveLength(2);
      if (named) continue;
      b.deps = b.deps.filter((r: Any) => !left(r));
      await s.store.write(async (tx) => {
        await tx.query("UPDATE log_content SET body = $3 WHERE seq = $1 AND path = $2", [
          x.seq,
          x.path,
          JSON.stringify(b),
        ]);
        await tx.query(
          `DELETE FROM block_deps WHERE seq = $1 AND path = $2 AND (dep_event = $3
             OR (dep_event = $4 AND dep_field = 'f2'))`,
          [x.seq, x.path, event, correction],
        );
      });
    }
    // Cancelled, the item's entries are given anew: the one looked at is no longer in use, and
    // nothing else of it goes with the next deletion.
    const id = one.d.deletion.id;
    await cancelDeletion(s.store, anchor, ctx(), {
      id,
      request: { content: JSON.stringify({ id, decision: "cancel" }) },
    } as never);
    await execute((await deleteListing("y from April")).d);
    expect(await blocksHolding("2026-04-04")).toEqual([]);
    await replaysTheSame();
  },
  T,
);

// An undo that waits, of the revoke of a whole entity (#1769): the revoke has no start, and each
// entry starts and ends where its field gets a value back. Every write has days of its own.
it.each([
  ["y from the 3rd", ["2026-11-03", "2026-11-05"]],
  ["y from the 8th", ["2026-11-08", "2026-11-12"]],
  ["x again from the 15th", ["2026-11-15", "2026-11-20"]],
])(
  "an undo of a whole entity's revoke, `%s` deleted: its days are in no block",
  async (text, days) => {
    await schema(["x", "y"]);
    const first = await w(
      A,
      { table: "plans", intent: "insert", valid_from: "2026-11-01", set: { x: "a" } },
      "x from the 1st",
    );
    const on = { table: "plans", entity: first.ops[0].target.entity };
    const part = (ver: string, from: string, to: string, set: Any) => ({
      ...on,
      intent: "update",
      ver,
      valid_from: from,
      valid_to: to,
      set,
    });
    const c1 = await w(
      A,
      part(first.ops[0].ver, "2026-11-03", "2026-11-05", { y: "b" }),
      "y from the 3rd",
    );
    const c2 = await w(
      A,
      part(c1.ops[0].ver, "2026-11-08", "2026-11-12", { y: "c" }),
      "y from the 8th",
    );
    const gone = await w(B, { ...on, intent: "revoke", ver: c2.ops[0].ver }, "drop it");
    // From here on: the revoke itself took effect at once.
    await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" });
    const undo = await w(A, { ...on, revert: { undo: gone.seq } }, "bring it back");
    // Fills a part of the gap: the item is refreshed, its entry of x on both sides of it.
    await w(
      C,
      part(gone.ops[0].ver, "2026-11-15", "2026-11-20", { x: "d", y: "d" }),
      "x again from the 15th",
    );
    for (const day of days)
      expect((await entriesHolding(day)).some((p) => p.includes(" impact/"))).toBe(true);
    const { d } = await deleteListing(text);
    const [state] = await q("SELECT state FROM pending_items WHERE id = $1", [item(undo)]);
    expect(state.state).toBe("open");
    await replaysTheSame();
    await execute(d);
    for (const day of days) expect(await blocksHolding(day)).toEqual([]);
    await replaysTheSame();
  },
  T,
);
