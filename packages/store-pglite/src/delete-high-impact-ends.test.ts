// The ends of a high-impact write's entries (09 §5.8), the stretches it would overwrite: an end
// that is not the write's edge comes from what lies on its two sides: the item giving the state
// there, on the field or, where only whether the entity has a value changes, on the fields that
// define it, or a later item applied on the field or on existence that cut the stretch. Not from another field's item that merely ends on the same date (#1209's first
// shape), nor from an earlier item long covered on the field (its second): deleting either lists
// none of the item's entries. Entries written before 0.5.2 named the givers at their ends, and a
// deletion of such a write lists them still (09 §3.5): the `known` cases hold that. Fictional IDs
// and values.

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
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors, removalOwnDepsOnlyForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { removalBlocksAsBefore } from "./testing/earlier-removal-blocks.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
const C = `ci_${"4".repeat(26)}`;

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
beforeAll(async () => {
  s = await openReusable("saveslot-high-impact-ends-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-high-impact-ends-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A, B, C]);
}, T);
afterEach(() => {
  removalOwnDepsOnlyForTests(false);
  rmSync(dir, { recursive: true, force: true });
});

/** The slot with a state table `plans` of text fields, those in `required` required. */
const schema = (fields: string[], required: string[] = []) =>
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
          fields: fields.map((f) => ({
            name: f,
            type: "text",
            description: f,
            ...(required.includes(f) ? { required: true } : {}),
          })),
        },
      ],
    },
  });
const upd = (on: object, ver: string, from: string, to: string | undefined, set: object) => ({
  intent: "update",
  ...on,
  ver,
  valid_from: from,
  valid_to: to ?? "open",
  set,
});
/** The awaiting item's impact blocks listed by a deletion's positions. */
const impactListed = (positions: readonly string[], itemSeq: number) =>
  positions.filter((x) => x.startsWith(`${itemSeq} impact/`));
/** The seq of the `item.created` event of the newest item. */
const itemCreated = () =>
  s.store.read(async (tx) =>
    Number(
      (await tx.query("SELECT max(seq) AS n FROM log_events WHERE type = 'item.created'"))
        .rows[0]?.["n"],
    ),
  );

/**
 * #1209's first shape: no field required, so every field defines "has a value". A's title on
 * [09-01, 10-15); D's note on [10-01, 10-15); B's title from 10-20; P over B's start, title on
 * [09-15, 10-25). P's entry for A's stretch ends at 10-15, where A's title ends and D's note does
 * too.
 */
async function otherFieldSameDay(old: boolean) {
  await schema(["title", "note"]);
  const a = await w(
    A,
    [
      {
        intent: "insert",
        table: "plans",
        valid_from: "2026-09-01",
        valid_to: "2026-10-15",
        set: { title: "aval" },
      },
    ],
    "A in september",
  );
  const on = { table: "plans", entity: a.ops[0].target.entity as string };
  const d = await w(
    B,
    [upd(on, a.ops[0].ver, "2026-10-01", "2026-10-15", { note: "dnote" })],
    "D's note",
  );
  const b = await w(
    B,
    [upd(on, d.ops[0].ver, "2026-10-20", undefined, { title: "bval" })],
    "B from late october",
  );
  removalBlocksAsBefore(old);
  try {
    const p = await w(
      C,
      [upd(on, b.ops[0].ver, "2026-09-15", "2026-10-25", { title: "pval" })],
      "P over it",
    );
    expect(p.pending?.[0]?.reason).toBe("overwrites_change_point");
  } finally {
    removalOwnDepsOnlyForTests(false);
  }
}

/**
 * #1209's second shape: Z's title on [09-10, 10-10); A's from 09-01, acknowledged over it; B's from
 * 10-01; P on [09-20, 10-10). P's entry for B's stretch ends at 10-10, P's edge, where Z, long
 * covered, ends too; and its entry for A's stretch starts at 09-20, where nothing but P ends.
 */
async function coveredSameDay(old: boolean) {
  await schema(["title"]);
  const z = await w(
    A,
    [
      {
        intent: "insert",
        table: "plans",
        valid_from: "2026-09-10",
        valid_to: "2026-10-10",
        set: { title: "zval" },
      },
    ],
    "Z in september",
  );
  const on = { table: "plans", entity: z.ops[0].target.entity as string };
  const a = await w(
    A,
    [
      {
        ...upd(on, z.ops[0].ver, "2026-09-01", undefined, { title: "aval" }),
        acknowledge: ["overwrite"],
      },
    ],
    "A from september",
  );
  const b = await w(
    B,
    [upd(on, a.ops[0].ver, "2026-10-01", undefined, { title: "bval" })],
    "B from october",
  );
  removalBlocksAsBefore(old);
  try {
    const p = await w(
      C,
      [upd(on, b.ops[0].ver, "2026-09-20", "2026-10-10", { title: "pval" })],
      "P over it",
    );
    expect(p.pending?.[0]?.reason).toBe("overwrites_change_point");
  } finally {
    removalOwnDepsOnlyForTests(false);
  }
}

for (const [name, history, deleted] of [
  ["another field's write ending on the same day", otherFieldSameDay, "D's note"],
  ["an earlier write long covered, ending on the write's edge", coveredSameDay, "Z in september"],
] as const) {
  it(
    `${name}: deleting it lists none of the high-impact write's entries`,
    async () => {
      await history(false);
      const item = await itemCreated();
      const pos = (await deleteAndListed(deleted)).positions;
      expect((await impactListed(pos, item)).length).toBe(0);
    },
    T,
  );
  it(
    `known: ${name}, entries written before 0.5.2: deleting it lists them`,
    async () => {
      await history(true);
      const item = await itemCreated();
      expect(
        (await impactListed((await deleteAndListed(deleted)).positions, item)).length,
      ).toBeGreaterThan(0);
    },
    T,
  );
}

it(
  "a stretch no write ever gave: its ends that are not the write's edge name the items ending there",
  async () => {
    // In the first shape, [10-15, 10-20) has no title and no value: A's title ends at 10-15, B's
    // starts at 10-20. P's entry for it names both, by what lies beyond its ends.
    await otherFieldSameDay(false);
    const item = await itemCreated();
    const gap = await s.store.read(async (tx) =>
      (
        await tx.query(
          `SELECT c.path, (SELECT json_agg(d.dep_event) FROM block_deps d WHERE d.seq = c.seq AND d.path = c.path) AS deps
           FROM log_content c WHERE c.seq = $1 AND c.path ~ '^impact/' AND c.body LIKE '%"gap":true%'`,
          [item],
        )
      ).rows.map((x: Any) => (x.deps as number[]).map(Number)),
    );
    const sources = await s.store.read(async (tx) =>
      (
        await tx.query(
          `SELECT e.seq FROM log_events e JOIN log_content c ON c.seq = e.seq
           WHERE e.type = 'write.base' AND c.path = 'fields/f1/0' AND (c.body LIKE '%aval%' OR c.body LIKE '%bval%')
           ORDER BY e.seq`,
        )
      ).rows.map((x: Any) => Number(x.seq)),
    );
    expect(sources).toHaveLength(2);
    expect(gap).toHaveLength(1);
    expect(gap[0]).toEqual(expect.arrayContaining(sources));
  },
  T,
);

const anyHolding = (text: string) =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        "SELECT seq, path FROM log_content WHERE removed_by IS NULL AND body LIKE $1",
        [`%${text}%`],
      )
    ).rows.map((x: Any) => `${Number(x.seq)} ${x.path}`),
  );
const execute = (id: string) =>
  executeDeletion(s.store, anchor, {
    tenant: TENANT as never,
    id,
    now: "2026-11-30T09:00:00.000Z" as never,
  });
/** The deps of the item's impact blocks whose body holds `text`, as event numbers. */
const entryDeps = (item: number, text: string) =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        `SELECT (SELECT json_agg(d.dep_event) FROM block_deps d WHERE d.seq = c.seq AND d.path = c.path) AS deps
         FROM log_content c WHERE c.seq = $1 AND c.path ~ '^impact/' AND c.body LIKE $2`,
        [item, `%${text}%`],
      )
    ).rows.map((x: Any) => (x.deps as unknown[]).map(Number)),
  );

for (const old of [false, true])
  it(
    `a stretch the field never had, bounded by another field's write alone, ${old ? "earlier" : "this"} version: deleting that write leaves none of its dates`,
    async () => {
      // No field required. A writes only a note, on [10-01, 10-15); B's title from 10-20; P's title
      // on [09-15, 10-25), over B's start. Title has no value up to 10-20: P's entries for it end
      // where A's note begins and ends, the entity's value boundaries.
      await schema(["title", "note"]);
      const a = await w(
        A,
        [
          {
            intent: "insert",
            table: "plans",
            valid_from: "2026-10-01",
            valid_to: "2026-10-15",
            set: { note: "anote" },
          },
        ],
        "A's note alone",
      );
      const on = { table: "plans", entity: a.ops[0].target.entity as string };
      const b = await w(
        B,
        [upd(on, a.ops[0].ver, "2026-10-20", undefined, { title: "bval" })],
        "B from late october",
      );
      removalBlocksAsBefore(old);
      try {
        const p = await w(
          C,
          [upd(on, b.ops[0].ver, "2026-09-15", "2026-10-25", { title: "pval" })],
          "P over it",
        );
        expect(p.pending?.[0]?.reason).toBe("overwrites_change_point");
      } finally {
        removalOwnDepsOnlyForTests(false);
      }
      const item = await itemCreated();
      expect((await anyHolding("2026-10-15")).some((x) => x.startsWith(`${item} impact/`))).toBe(
        true,
      );
      const del = await deleteAndListed("A's note alone");
      await execute(del.id);
      expect({
        start: await anyHolding("2026-10-01"),
        end: await anyHolding("2026-10-15"),
      }).toEqual({
        start: [],
        end: [],
      });
    },
    T,
  );

it(
  "a value boundary an undo's write-back gives under a field that goes on: the entries ending there name what ends there",
  async () => {
    // note required. A0 writes note in january; A, note and title from 09-01; B, note from 10-01;
    // A again, title from 09-01. A undoes its 09-01 write: note has no value on [09-01, 10-01)
    // while A's later title goes on across 10-01. P writes note and title on [09-15, 10-20). P's
    // title entries end at 10-01, where only whether the entity has a value changes: B's note and
    // the undo's write-back give it, not anything on title.
    await schema(["title", "note"], ["note"]);
    const a0 = await w(
      A,
      [
        {
          intent: "insert",
          table: "plans",
          valid_from: "2026-01-01",
          valid_to: "2026-02-01",
          set: { note: "n0" },
        },
      ],
      "A in january",
    );
    const on = { table: "plans", entity: a0.ops[0].target.entity as string };
    const a = await w(
      A,
      [upd(on, a0.ops[0].ver, "2026-09-01", undefined, { note: "n1", title: "t1" })],
      "A from september",
    );
    const b = await w(
      B,
      [upd(on, a.ops[0].ver, "2026-10-01", undefined, { note: "n2" })],
      "B's note from october",
    );
    const t = await w(
      A,
      [upd(on, b.ops[0].ver, "2026-09-01", undefined, { title: "t3" })],
      "A's title again",
    );
    const u = await w(A, [{ ...on, ver: t.ops[0].ver, revert: { undo: a.seq } }], "A undoes");
    const done: Any = await resolve(
      s.store,
      ctx(A),
      {
        id: u.pending[0].id,
        decision: "confirm",
        item_ver: u.pending[0].item_ver,
      } as never,
      { anchor } as never,
    );
    const p = await w(
      C,
      [upd(on, done.write.ops[0].ver, "2026-09-15", "2026-10-20", { note: "pn", title: "pt" })],
      "P over it",
    );
    expect(p.pending?.[0]?.id).toBeDefined();
    const item = await itemCreated();
    const bBase = b.seq + 2;
    const ending = (await entryDeps(item, "2026-10-01")).filter((d) => d.length > 0);
    expect(ending.length).toBeGreaterThan(0);
    for (const deps of ending) expect(deps).toContain(bBase);
  },
  T,
);

/** No field required; `before` writes what the case needs; then B's title from 10-20 and P over it. */
async function overP(
  before: (on: { table: string; entity: string }, ver: string) => Promise<string>,
) {
  await schema(["title", "note"]);
  const a = await w(
    A,
    [
      {
        intent: "insert",
        table: "plans",
        valid_from: "2026-01-01",
        valid_to: "2026-02-01",
        set: { note: "anote" },
      },
    ],
    "A in january",
  );
  const on = { table: "plans", entity: a.ops[0].target.entity as string };
  const ver = await before(on, a.ops[0].ver);
  const b = await w(
    B,
    [upd(on, ver, "2026-10-20", undefined, { title: "bval" })],
    "B from late october",
  );
  const p = await w(
    C,
    [upd(on, b.ops[0].ver, "2026-09-15", "2026-10-25", { title: "pval" })],
    "P over it",
  );
  expect(p.pending?.[0]?.reason).toBe("overwrites_change_point");
  return itemCreated();
}

for (const [name, before, deleted] of [
  [
    "a note long covered by another on the field defining a value",
    async (on: { table: string; entity: string }, ver: string) => {
      // Z's note on [10-05, 10-15), covered by N's on [10-01, 10-15), acknowledged.
      const z = await w(
        A,
        [upd(on, ver, "2026-10-05", "2026-10-15", { note: "znote" })],
        "Z's note",
      );
      const n = await w(
        A,
        [
          {
            ...upd(on, z.ops[0].ver, "2026-10-01", "2026-10-15", { note: "nnote" }),
            acknowledge: ["overwrite"],
          },
        ],
        "N's note",
      );
      return n.ops[0].ver as string;
    },
    "Z's note",
  ],
  [
    "a corroboration of the note defining a value",
    async (on: { table: string; entity: string }, ver: string) => {
      // N's note on [10-01, 10-15); B says the same on [10-05, 10-15).
      const n = await w(
        A,
        [upd(on, ver, "2026-10-01", "2026-10-15", { note: "nnote" })],
        "N's note",
      );
      const d = await w(
        B,
        [
          {
            ...upd(on, n.ops[0].ver, "2026-10-05", "2026-10-15", { note: "nnote" }),
            evidence_by_field: { note: [0] },
          },
        ],
        "B says the same",
      );
      return d.ops[0].ver as string;
    },
    "B says the same",
  ],
] as const)
  it(
    `${name}, where a stretch the title never had ends: deleting it lists none of the high-impact write's entries`,
    async () => {
      const item = await overP(before);
      expect((await impactListed((await deleteAndListed(deleted)).positions, item)).length).toBe(0);
    },
    T,
  );

it(
  "a revoke's hole bounds the stretches the title never had: deleting the revoke leaves none of its dates",
  async () => {
    await overP(async (on, ver) => {
      const r = await w(
        A,
        [{ intent: "revoke", ...on, ver, valid_from: "2026-10-01", valid_to: "2026-10-10" }],
        "A takes early october back",
      );
      return r.ops[0].ver as string;
    });
    const del = await deleteAndListed("A takes early october back");
    await execute(del.id);
    expect({ from: await anyHolding("2026-10-01"), to: await anyHolding("2026-10-10") }).toEqual({
      from: [],
      to: [],
    });
  },
  T,
);
