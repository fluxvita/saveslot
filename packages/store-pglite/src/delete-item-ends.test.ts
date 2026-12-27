// A deleted write's dates are not left readable in an item's entries once the deletion is carried
// out (09-event-format §3.5, §5.8). A conflict item's scope can end where another write's stretch
// starts, its candidate written to the next change: its deps name the candidate only, and deleting
// the other write restates the candidate's own span (its end came from that write), so the scope is
// listed with it, and the item's refresh gives a scope without that end (#1131). An awaiting
// high-impact write's entries, the stretches it would overwrite, end on its own edges: they name its
// items there, so deleting the write lists them (#1146); entries an earlier version wrote named the
// givers only, and a deletion works the edges out as this version writes them. Fictional IDs and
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
  await registerActors(s.store, [A, B, C, D]);
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [PLANS] },
  });
}, T);
afterEach(() => {
  removalOwnDepsOnlyForTests(false);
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

/** The deps of a block, as event numbers. */
const depsOf = (block: string) => {
  const [seq, path] = block.split(" ");
  return s.store.read(async (tx) =>
    (
      await tx.query(
        "SELECT dep_event FROM block_deps WHERE seq = $1 AND path = $2 ORDER BY dep_event",
        [Number(seq), path as string],
      )
    ).rows.map((x: Any) => Number(x.dep_event)),
  );
};
/** Unremoved `impact/<k>` blocks whose body holds `text`, as `<seq> <path>`. */
const impactHolding = (text: string) =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        `SELECT seq, path FROM log_content
         WHERE removed_by IS NULL AND path ~ '^impact/[0-9]+$' AND body LIKE $1 ORDER BY seq, path`,
        [`%${text}%`],
      )
    ).rows.map((x: Any) => `${Number(x.seq)} ${x.path}`),
  );

/**
 * A from 09-01; B, having seen A, from 10-01; D, having seen B, on [09-15, 10-15), over B's change
 * point: it awaits, its item listing what it would overwrite, A's stretch [09-15, 10-01) and B's
 * [10-01, 10-15), each ending on one of D's ends. With `old`, the entries are written as releases
 * before 0.5.1 wrote them. With `note`, E writes `note` from 10-15, D's end, on the same day.
 */
async function awaiting(old: boolean, note = false, from = "2026-09-15") {
  const a = await w(
    A,
    [{ intent: "insert", table: "plans", valid_from: "2026-09-01", set: { title: "aval" } }],
    "A from september",
  );
  const on = { table: "plans", entity: a.ops[0].target.entity as string };
  const b = await w(
    B,
    [
      {
        intent: "update",
        ...on,
        ver: a.ops[0].ver,
        valid_from: "2026-10-01",
        set: { title: "bval" },
      },
    ],
    "B from october",
  );
  const e = note
    ? await w(
        C,
        [
          {
            intent: "update",
            ...on,
            ver: b.ops[0].ver,
            valid_from: "2026-10-15",
            set: { note: "eval" },
          },
        ],
        "E from mid october",
      )
    : b;
  removalBlocksAsBefore(old);
  try {
    const d = await w(
      D,
      [
        {
          intent: "update",
          ...on,
          ver: e.ops[0].ver,
          valid_from: from,
          valid_to: "2026-10-15",
          set: { title: "pval" },
        },
      ],
      "D mid september to mid october",
    );
    expect(d.pending?.[0]?.reason).toBe("overwrites_change_point");
    return { b, d, e };
  } finally {
    removalOwnDepsOnlyForTests(false);
  }
}

for (const old of [false, true])
  it(
    `an awaiting high-impact write, entries written ${old ? "by an earlier version" : "by this version"}: its source deleted, no entry keeps its dates`,
    async () => {
      const { d } = await awaiting(old);
      const from = await impactHolding("2026-09-15");
      const to = await impactHolding("2026-10-15");
      expect([from.length, to.length]).toEqual([1, 1]);
      const dBase = d.seq + 2;
      if (!old) {
        // This version's entries name D's item where they end on D's edge.
        expect(await depsOf(from[0] as string)).toContain(dBase);
        expect(await depsOf(to[0] as string)).toContain(dBase);
      } else {
        expect(await depsOf(from[0] as string)).not.toContain(dBase);
      }
      const del = await deleteAndListed("D mid september to mid october");
      expect(del.positions).toEqual(expect.arrayContaining([...from, ...to]));
      await execute(del.id);
      expect({ from: await anyHolding("2026-09-15"), to: await anyHolding("2026-10-15") }).toEqual({
        from: [],
        to: [],
      });
    },
    T,
  );

for (const old of [false, true])
  it(
    `an entry ending on the write's edge where another field changes the same day, ${old ? "earlier" : "this"} version: that field's write is not among its sources`,
    async () => {
      const { e } = await awaiting(old, true);
      const [to] = await impactHolding("2026-10-15");
      const eBase = e.seq + 2;
      // B's stretch [10-01, 10-15) ends on D's edge; E's note starting there says nothing about it.
      expect(await depsOf(to as string)).not.toContain(eBase);
      // Deleting E's words lists no entry of D's item.
      const del = await deleteAndListed("E from mid october");
      expect(
        del.positions.filter(
          (x) => / impact\//.test(x) && x.startsWith(to?.split(" ")[0] as string),
        ),
      ).toEqual([]);
    },
    T,
  );

for (const old of [false, true])
  it(
    `the overwritten writer deleted, ${old ? "earlier" : "this"} version: the entries its stretch and change point give are listed`,
    async () => {
      await awaiting(old);
      const from = await impactHolding("2026-09-15");
      const to = await impactHolding("2026-10-15");
      const del = await deleteAndListed("B from october");
      // Both entries end at B's change point (10-01), and B's own stretch is one of them.
      expect(del.positions).toEqual(expect.arrayContaining([...from, ...to]));
    },
    T,
  );

for (const old of [false, true])
  it(
    `the write also fills a stretch that never had a value, ${old ? "earlier" : "this"} version: deleted, none of its dates is left`,
    async () => {
      // D from 08-20: before A's start the field never had a value, a gap D fills.
      await awaiting(old, false, "2026-08-20");
      expect((await impactHolding("2026-08-20")).length).toBeGreaterThan(0);
      const del = await deleteAndListed("D mid september to mid october");
      await execute(del.id);
      expect({ from: await anyHolding("2026-08-20"), to: await anyHolding("2026-10-15") }).toEqual({
        from: [],
        to: [],
      });
    },
    T,
  );

it(
  "a conflict's second candidate ending on the first one's edge: deleting the first lists none of the second's entries",
  async () => {
    // A from 09-01; B, having seen A, from 10-01; D, having seen only A, on [09-20, 10-15): a
    // conflict. E, having seen only A, on [09-25, 10-15): merged into it as a second candidate.
    // E's entry for B's stretch ends at 10-15, as D does, but holds nothing of D's.
    const a = await w(
      A,
      [{ intent: "insert", table: "plans", valid_from: "2026-09-01", set: { title: "aval" } }],
      "A from september",
    );
    const on = { table: "plans", entity: a.ops[0].target.entity as string };
    await w(
      B,
      [
        {
          intent: "update",
          ...on,
          ver: a.ops[0].ver,
          valid_from: "2026-10-01",
          set: { title: "bval" },
        },
      ],
      "B from october",
    );
    const stale = (actor: string, from: string, text: string, evidence: string) =>
      w(
        actor,
        [
          {
            intent: "update",
            ...on,
            ver: a.ops[0].ver,
            valid_from: from,
            valid_to: "2026-10-15",
            set: { title: text },
          },
        ],
        evidence,
      );
    const d = await stale(D, "2026-09-20", "dval", "D late september");
    expect(d.pending?.[0]?.type).toBe("conflict");
    await stale(C, "2026-09-25", "eval", "E late september");
    const dBase = d.seq + 2;
    const del = await deleteAndListed("D late september");
    const listed = del.positions.filter((x) => / impact\//.test(x));
    const naming = [];
    for (const b of listed) if ((await depsOf(b)).includes(dBase)) naming.push(b);
    expect(listed).toEqual(naming);
  },
  T,
);

for (const old of [false, true])
  it(
    `a write after the proposal, whose own start an entry ends on, deleted, ${old ? "earlier" : "this"} version: none of its dates is left`,
    async () => {
      // A from 09-01; B, having seen A, from 10-01; D, having seen B, on [09-20, 10-10): it awaits.
      // E, having seen B but not D, on [10-05, 10-20): in effect, and D's item, refreshed, lists
      // E's stretch [10-05, 10-10), from E's own start to D's edge. That start comes from E, as the
      // entry's givers name it: not from D.
      const a = await w(
        A,
        [{ intent: "insert", table: "plans", valid_from: "2026-09-01", set: { title: "aval" } }],
        "A from september",
      );
      const on = { table: "plans", entity: a.ops[0].target.entity as string };
      const b = await w(
        B,
        [
          {
            intent: "update",
            ...on,
            ver: a.ops[0].ver,
            valid_from: "2026-10-01",
            set: { title: "bval" },
          },
        ],
        "B from october",
      );
      removalBlocksAsBefore(old);
      try {
        const d = await w(
          D,
          [
            {
              intent: "update",
              ...on,
              ver: b.ops[0].ver,
              valid_from: "2026-09-20",
              valid_to: "2026-10-10",
              set: { title: "pval" },
            },
          ],
          "D late september to early october",
        );
        expect(d.pending?.[0]?.reason).toBe("overwrites_change_point");
        await w(
          B,
          [
            {
              intent: "update",
              ...on,
              ver: b.ops[0].ver,
              valid_from: "2026-10-05",
              valid_to: "2026-10-20",
              set: { title: "eval" },
            },
          ],
          "E early to late october",
        );
      } finally {
        removalOwnDepsOnlyForTests(false);
      }
      expect((await impactHolding("2026-10-05")).length).toBeGreaterThan(0);
      const del = await deleteAndListed("E early to late october");
      await execute(del.id);
      expect({ start: await anyHolding("2026-10-05"), value: await anyHolding("eval") }).toEqual({
        start: [],
        value: [],
      });
    },
    T,
  );
