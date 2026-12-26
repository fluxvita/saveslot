// Where the ends of a removal entry and of an undo's scope come from (09 §5.8; #1119, #1129): the
// histories the rule was worked out on, each written by this version and as releases before 0.5.1
// wrote it. For each, which blocks a deletion lists, and that nothing it deleted stays readable in
// them once it is carried out. Fictional names and values.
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
  removalOwnDepsOnlyForTests(old);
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
      removalOwnDepsOnlyForTests(old);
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
      removalOwnDepsOnlyForTests(old);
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
      removalOwnDepsOnlyForTests(old);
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
      removalOwnDepsOnlyForTests(old);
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
      removalOwnDepsOnlyForTests(old);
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
      removalOwnDepsOnlyForTests(old);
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
  removalOwnDepsOnlyForTests(true);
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
  "known: a deletion confirmed after the one that gave a block counts in its sources, and may list it more than needed",
  async () => {
    await refreshed();
    // D1 takes D's values away: the revoke's entries are given again; R2 is still awaiting then,
    // so they do not rest on R2.
    await deleteListing("src-d");
    removalOwnDepsOnlyForTests(false);
    const given = await givenByDeletions();
    // D3, confirmed after D1, puts R2 in effect; D2 takes R2 away.
    await deleteListing("src-b");
    const d2 = await deleteListing("src-r2");
    // The same holds for a `scope_valid` a deletion gave, in either form: its earlier and present
    // forms cannot be told apart, so it is worked out on both states too, and may likewise be
    // listed more than needed.
    // Worked out on the state with every pending deletion, D3's included, D1's two stretches of
    // A's title ending at 10-15 and 10-20 are listed: as D1 gave them, those ends were B's, and
    // nothing in them came from R2. A block listed more than needed, never one left holding
    // deleted content.
    const seq = given[0]?.split(" ")[0];
    expect(d2.entries.filter((p) => given.includes(p))).toEqual([
      `${seq} impact/0`,
      `${seq} impact/2`,
    ]);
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
          removalOwnDepsOnlyForTests(old);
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
      removalOwnDepsOnlyForTests(old);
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
      removalOwnDepsOnlyForTests(old);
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
        removalOwnDepsOnlyForTests(old);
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
  removalOwnDepsOnlyForTests(old);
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
      removalOwnDepsOnlyForTests(old);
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
    removalOwnDepsOnlyForTests(true);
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
