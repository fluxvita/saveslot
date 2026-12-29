// A switch that would take a pending deletion's cancellation away (03-data-model/03-deletion.md
// «Cancelling a deletion and the grace period»; 07-schema-evolution «Judged again at
// confirmation»): refused while a deletion that affects a row of a table it rebuilds is in
// its grace period, and gone ahead with once it is cancelled or carried out; one that drops the table
// is not held up (what becomes of the deletion after it: delete-dropped-table.test.ts). A draft can be opened,
// shown and rejected meanwhile. Fictional IDs and values.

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
  migrationStep,
  pending,
  previewDeletion,
  query,
  readTail,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 180_000;
const TENANT = `tn_${"4".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let second = 0;
let n = 0;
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
  dir = mkdtempSync(join(tmpdir(), "saveslot-switch-blocked-anchor-"));
  s = await openReusable("saveslot-switch-blocked-");
}, T);
afterAll(async () => {
  await s?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

const KINDS = {
  state: { time: { type: "state", granularity: "date" }, fields: [] },
  event: {
    time: { type: "event", field: "on" },
    fields: [{ name: "on", type: "date", required: true, description: "the day" }],
  },
  none: { time: { type: "none" }, fields: [] },
} as const;
type Kind = keyof typeof KINDS;
const NOTE = { name: "note", type: "text", description: "a note" };
const RANK = {
  name: "rank",
  type: "integer",
  required: true,
  backfill: { const: 1 },
  description: "rank",
};
/** The same field in a later draft: its `backfill` was for that switch. */
const { backfill: _, ...KEPT_RANK } = RANK;

const table = (name: string, kind: Kind, extra: readonly object[] = [], about = name) => ({
  name,
  kind: "base",
  description: about,
  time: KINDS[kind].time,
  fields: [
    { name: "title", type: "text", required: true, description: "title" },
    ...KINDS[kind].fields,
    ...extra,
  ],
});
const document = (base: number | null, tables: readonly object[], more: object = {}) =>
  ({ document: { slot: "home", base_version: base, timezone: "UTC", tables, ...more } }) as never;

const tail = () => s.store.read(async (tx) => Number((await readTail(tx))?.seq ?? 0));
const rowsOf = async (sql: string, p: readonly unknown[] = []): Promise<Any[]> => [
  ...(await s.store.read((tx) => tx.query(sql, p as never))).rows,
];
const sv = async () =>
  Number((await rowsOf("SELECT sv FROM schema_versions WHERE state = 'current'"))[0].sv);

/** Two tables, `plans` and `trips`, each with a row written and corrected. */
async function start(kind: Kind) {
  await s.reset();
  second = 0;
  anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), document(null, [table("plans", kind), table("trips", kind)]));
  for (const t of ["plans", "trips"]) {
    const first: Any = await said(`${t}-ONE`, {
      table: t,
      intent: "insert",
      ...(kind === "state" ? { valid_from: "2026-01-04" } : {}),
      set: { title: "one", ...(kind === "event" ? { on: "2026-01-04" } : {}) },
    });
    await said(`${t}-TWO`, {
      table: t,
      intent: "correct",
      ...first.ops[0].target,
      ver: first.ops[0].ver,
      ...(kind === "state" ? { valid_from: "2026-01-04" } : {}),
      set: { title: "two" },
    });
  }
}
const said = (words: string, op: Record<string, unknown>, sv = 1) =>
  write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: words }],
    idempotency_key: `k-${++n}`,
    ops: [op],
  } as never) as Promise<Any>;

/** Deletes the source said as `words`; the deletion's ID. */
async function remove(words: string): Promise<{ id: string; due: string }> {
  const [x] = await rowsOf(
    `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%${words}%`],
  );
  const { binding } = await previewDeletion(s.store, { sources: [x.source_id] } as never);
  const r: Any = await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` });
  const [d] = await rowsOf("SELECT due_at FROM deletions WHERE id = $1", [r.deletion.id]);
  return { id: r.deletion.id, due: d.due_at };
}
const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx() as never, { id, request: { content: "cancel" } });
const carryOut = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });

const open = async (doc: never): Promise<{ id: string; item_ver: string }> => {
  // A key of its own: the same document sent again soon after is the same request.
  const r: Any = await schemaDraft(s.store, ctx(), {
    ...(doc as object),
    idempotency_key: `s-${++n}`,
  } as never);
  return r.item;
};
const shown = async (id: string): Promise<Any> => pending(s.store, ctx(), { id } as never);
const listed = async (id: string): Promise<Any> =>
  ((await pending(s.store, ctx(), {} as never)) as Any).items.find((x: Any) => x.id === id);
const decide = async (id: string, decision = "confirm"): Promise<Any> =>
  resolve(s.store, ctx(), {
    id,
    decision,
    item_ver: (await shown(id)).item_ver,
    idempotency_key: `d-${++n}`,
  } as never);

/** The draft is refused, and nothing logged; what is shown of it says so, and what is left. */
async function heldUp(item: string, by: readonly { id: string; due: string }[]) {
  const deletions = by.map((x) => x.id);
  const expires_at = by
    .map((x) => x.due)
    .sort()
    .at(-1);
  const detail = await shown(item);
  expect([detail.decisions, detail.blocked]).toEqual([
    ["reject"],
    { reason: "pending_deletion", deletions, expires_at },
  ]);
  expect((await listed(item)).blocked).toBe(true);
  const [at, version] = [await tail(), await sv()];
  const e: Any = await decide(item).then(
    () => undefined,
    (x) => x,
  );
  expect([e?.code, e?.detail]).toEqual([
    "invalid_argument",
    { reason: "pending_deletion_target", param: "decision", deletions, expires_at },
  ]);
  expect([await tail(), await sv()]).toEqual([at, version]);
}
/** The same draft is confirmed as it was opened. */
async function goesAhead(item: string) {
  const detail = await shown(item);
  expect([detail.decisions, detail.blocked]).toEqual([["confirm", "reject"], undefined]);
  expect((await listed(item)).blocked).toBeUndefined();
  // The version it goes to: one more, or two after a failed migration, whose number is not used again.
  await decide(item);
  expect(await sv()).toBe(detail.target_sv);
}

const CHANGES = {
  "a required field with a backfill": (kind: Kind) =>
    document(1, [table("plans", kind, [RANK]), table("trips", kind)]),
  "the table dropped": (kind: Kind) =>
    document(1, [table("trips", kind)], { drop_tables: ["plans"] }),
} as const;

const REBUILDS = (Object.keys(CHANGES) as (keyof typeof CHANGES)[]).filter(
  (c) => c !== "the table dropped",
);

describe.each(Object.keys(KINDS) as Kind[])("a table of kind %s", (kind) => {
  it.each(REBUILDS)(
    "%s: refused while a deletion on it is pending; once it is cancelled, the same draft goes ahead",
    async (change) => {
      await start(kind);
      const d = await remove("plans-TWO");
      const item = await open(CHANGES[change](kind));
      await heldUp(item.id, [d]);
      await cancel(d.id);
      await goesAhead(item.id);
    },
    T,
  );

  it.each(REBUILDS)(
    "%s: the draft opened first, two deletions confirmed after it; once both are carried out, it goes ahead",
    async (change) => {
      await start(kind);
      const item = await open(CHANGES[change](kind));
      const both = [await remove("plans-ONE"), await remove("plans-TWO")];
      await heldUp(item.id, both);
      second += 30 * 86_400;
      await carryOut(both[0]?.id as string);
      await heldUp(item.id, both.slice(1));
      await carryOut(both[1]?.id as string);
      await goesAhead(item.id);
    },
    T,
  );

  it(
    "another table, a new one, an optional field and a description: not held up",
    async () => {
      await start(kind);
      const { id } = await remove("plans-TWO");
      const plans = table("plans", kind, [NOTE], "plans, said otherwise");
      const trips = table("trips", kind, [RANK]);
      await goesAhead((await open(document(1, [plans, trips, table("more", kind)]))).id);
      // The cancellation is still there.
      await cancel(id);
    },
    T,
  );

  it.each(["before", "after"] as const)(
    "the table dropped, the draft opened %s the deletion was confirmed: not held up, and the cancellation is still there",
    async (when) => {
      await start(kind);
      const drop = () => open(CHANGES["the table dropped"](kind));
      const early = when === "before" ? await drop() : undefined;
      const { id } = await remove("plans-TWO");
      await goesAhead((early ?? (await drop())).id);
      await cancel(id);
    },
    T,
  );
});

it(
  "held up, a draft can still be rejected",
  async () => {
    await start("none");
    const d = await remove("plans-TWO");
    const item = await open(CHANGES["a required field with a backfill"]("none"));
    await heldUp(item.id, [d]);
    await decide(item.id, "reject");
    expect((await shown(item.id)).status).toBe("resolved");
    await cancel(d.id);
  },
  T,
);

it(
  "a deletion confirmed between a draft's confirmation and its build: the migration fails, the version stays, and the deletion can be cancelled",
  async () => {
    await start("none");
    await open(CHANGES["a required field with a backfill"]("none"));
    const migration = `m_${"5".repeat(16)}`;
    const [slot] = await rowsOf("SELECT id FROM slots");
    await s.store.write((tx) =>
      startMigrationForTests(tx, {
        slot: slot.id,
        from: 1,
        to: 2,
        id: migration,
        actor: USER,
        now: ctx().now,
      }),
    );
    const d = await remove("plans-TWO");
    const r: Any = await migrationStep(s.store, { id: migration, now: ctx().now });
    expect(r).toMatchObject({ outcome: "failed", reason: "build_failed" });
    expect(r.detail).toContain(d.id);
    expect(await sv()).toBe(1);
    await cancel(d.id);
    // Submitted again, it goes ahead.
    await goesAhead((await open(CHANGES["a required field with a backfill"]("none"))).id);
  },
  T,
);

it.each(Object.keys(KINDS) as Kind[])(
  "a draft applied as it is submitted rebuilds no written table: kind %s, any change of one waits, the deletion pending or not",
  async (kind) => {
    await start(kind);
    // `more` is never written: a required field on it is applied at once, with a deletion pending.
    const submit = async (base: number, plans: object, more: object): Promise<Any> =>
      schemaDraft(s.store, ctx(), {
        ...(document(base, [plans, table("trips", kind), more]) as object),
        idempotency_key: `s-${++n}`,
      } as never);
    expect((await submit(1, table("plans", kind), table("more", kind))).outcome).toBe("applied");
    const { id } = await remove("plans-TWO");
    const wider = table("more", kind, [NOTE]);
    expect((await submit(2, table("plans", kind), wider)).outcome).toBe("applied");
    for (const field of [NOTE, RANK])
      expect((await submit(3, table("plans", kind, [field]), wider)).outcome).toBe("pending");
    await cancel(id);
  },
  T,
);

describe("what can no longer be deleted by source after the switch (`source_deletion_lost`)", () => {
  /** Said when submitted, in the detail, and on the receipt, the first and one sent again. */
  const said3 = async (doc: never) => {
    const draft: Any = await schemaDraft(s.store, ctx(), doc);
    const detail = await shown(draft.item.id);
    const params = {
      id: draft.item.id,
      decision: "confirm",
      item_ver: detail.item_ver,
      idempotency_key: `d-${++n}`,
    } as never;
    const receipt: Any = await resolve(s.store, ctx(), params);
    expect(receipt.schema.switched).toBe(true);
    // Written after the switch: not among what the receipt says, sent again or not.
    const again: Any = await resolve(s.store, ctx(), params);
    expect(again.schema).toEqual(receipt.schema);
    // Closed, the detail says nothing of it.
    expect((await shown(draft.item.id)).impact.source_deletion_lost).toBeUndefined();
    const all = [draft.impact, detail.impact, receipt.schema].map((x) => x.source_deletion_lost);
    expect(all[1]).toEqual(all[0]);
    expect(all[2]).toEqual(all[0]);
    return all[0];
  };

  it.each(Object.keys(KINDS) as Kind[])(
    "kind %s: a required field, by the table's name after the switch; nothing said of a dropped table",
    async (kind) => {
      await start(kind);
      const [plans, trips] = [table("plans", kind, [RANK]), table("trips", kind)];
      const [ids] = await rowsOf("SELECT body FROM log_content WHERE path = 'compiled' LIMIT 1");
      const id = JSON.parse(ids.body).tables.find((t: Any) => t.name === "plans").id;
      expect(await said3(document(1, [{ ...plans, name: "projects", id }, trips]))).toEqual([
        "projects",
      ]);
      expect(
        await said3(
          document(2, [{ ...table("plans", kind, [KEPT_RANK]), name: "projects", id }], {
            drop_tables: ["trips"],
          }),
        ),
      ).toBeUndefined();
      await remove("trips-TWO");
    },
    T,
  );

  it(
    "an optional field, a description, a new table: nothing said, and a source of each table is still deleted",
    async () => {
      await start("none");
      expect(
        await said3(
          document(1, [
            table("plans", "none", [NOTE]),
            table("trips", "none", [], "said otherwise"),
            table("more", "none"),
          ]),
        ),
      ).toBeUndefined();
      await remove("plans-TWO");
      await remove("trips-TWO");
    },
    T,
  );

  it(
    "a table written while the draft waits: the detail says it from then on, the draft's receipt does not change",
    async () => {
      await start("none");
      const more = (extra: readonly object[]) => [
        table("plans", "none"),
        table("trips", "none"),
        table("more", "none", extra),
      ];
      const made: Any = await schemaDraft(s.store, ctx(), document(1, more([])));
      expect(made.outcome).toBe("applied");
      // It waits for the table it drops; `more`, rebuilt, has nothing written yet.
      const rebuild = {
        ...(document(2, [table("plans", "none"), table("more", "none", [RANK])], {
          drop_tables: ["trips"],
        }) as object),
        idempotency_key: "rebuild-more",
      } as never;
      const draft: Any = await schemaDraft(s.store, ctx(), rebuild);
      expect(draft.impact.source_deletion_lost).toBeUndefined();
      expect((await shown(draft.item.id)).impact.source_deletion_lost).toBeUndefined();
      await write(s.store, ctx(), {
        sv: 2,
        evidence: [{ kind: "user_message", text: "late" }],
        ops: [{ table: "more", intent: "insert", set: { title: "late" } }],
      } as never);
      expect((await shown(draft.item.id)).impact.source_deletion_lost).toEqual(["more"]);
      const again: Any = await schemaDraft(s.store, ctx(), rebuild);
      expect(again.impact.source_deletion_lost).toBeUndefined();
      // Written since, the table it rebuilds holds it up.
      await expect(decide(draft.item.id)).rejects.toThrow("was written since");
    },
    T,
  );
});

it.each(["state", "none"] as const)(
  "kind %s, rebuilt: neither a later correction of an earlier row nor a source that wrote another table too is deleted by source; a row added since is",
  async (kind) => {
    await start(kind);
    const from = kind === "state" ? { valid_from: "2026-01-04" } : {};
    const both: Any = await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "both-ONE" }],
      ops: ["plans", "trips"].map((t) => ({
        table: t,
        intent: "insert",
        ...from,
        set: { title: "both" },
      })),
    } as never);
    await goesAhead((await open(CHANGES["a required field with a backfill"](kind))).id);
    await said(
      "plans-LATER",
      {
        table: "plans",
        intent: "correct",
        ...both.ops[0].target,
        ver: both.ops[0].ver,
        ...from,
        set: { title: "later" },
      },
      2,
    );
    await said(
      "plans-ADDED",
      { table: "plans", intent: "insert", ...from, set: { title: "added", rank: 2 } },
      2,
    );
    for (const words of ["both-ONE", "plans-LATER"])
      await expect(remove(words)).rejects.toMatchObject({
        detail: { reason: "not_implemented", kind: "schema_const" },
      });
    await remove("plans-ADDED");
  },
  T,
);

it.each(REBUILDS)(
  "%s: a source that wrote the table before is no longer deleted, one of another table is",
  async (change) => {
    await start("none");
    await goesAhead((await open(CHANGES[change]("none"))).id);
    await expect(remove("plans-TWO")).rejects.toThrow();
    await remove("trips-TWO");
  },
  T,
);

it(
  "the table dropped: a source that wrote it before is still deleted, and that deletion cancelled",
  async () => {
    await start("none");
    await goesAhead((await open(CHANGES["the table dropped"]("none"))).id);
    await cancel((await remove("plans-TWO")).id);
    await remove("trips-TWO");
  },
  T,
);

describe("the first reference to a table a deletion affects", () => {
  const REF = {
    name: "about",
    type: "ref",
    ref: { table: "plans", target: "row" },
    description: "which plan",
  };
  const plans = () => table("plans", "none");
  const trips = (more: readonly object[] = []) => table("trips", "none", more);
  const more = (fields: readonly object[] = []) => table("more", "none", fields);
  const submit = (doc: never): Promise<Any> =>
    schemaDraft(s.store, ctx(), { ...(doc as object), idempotency_key: `s-${++n}` } as never);
  /** Row three: inserted, corrected, and revoked by one who had not seen the correction. */
  async function candidate(sv: number, name = "three"): Promise<string> {
    const first: Any = await said(
      `${name}-ONE`,
      { table: "plans", intent: "insert", set: { title: name } },
      sv,
    );
    const at = { table: "plans", ...first.ops[0].target, ver: first.ops[0].ver };
    await said(
      `${name}-TWO`,
      { ...at, intent: "correct", set: { title: `${name}, put right` } },
      sv,
    );
    await said(`${name}-REVOKE`, { ...at, intent: "revoke" }, sv);
    expect(
      await rowsOf("SELECT type FROM pending_items WHERE state = 'open' AND target_row = $1", [
        first.ops[0].target.row,
      ]),
    ).toEqual([{ type: "conflict" }]);
    return first.ops[0].target.row;
  }
  const seen = async (row: string): Promise<Any> =>
    ((await query(s.store, ctx(), { table: "plans" } as never)) as Any).rows.find(
      (x: Any) => x.row === row,
    );
  const kindOf = (p: Promise<unknown>) =>
    p.then(
      () => "deleted",
      (e: Any) => e.detail?.kind ?? e.detail?.reason,
    );

  it.each(["in a new table", "in an optional field of one never written"])(
    "%s, applied at once while a deletion that put a revoke in effect is pending: the deletion is still cancelled, all as it was",
    async (where) => {
      await start("none");
      expect((await submit(document(1, [plans(), trips(), more()]))).outcome).toBe("applied");
      const row = await candidate(2);
      const before = await seen(row);
      const d = await remove("three-TWO");
      expect(await seen(row)).toBeUndefined();
      const tables =
        where === "in a new table"
          ? [plans(), trips(), more(), table("last", "none", [REF])]
          : [plans(), trips(), more([REF])];
      expect((await submit(document(2, tables))).outcome).toBe("applied");
      expect(await seen(row)).toBeUndefined();
      await cancel(d.id);
      expect(await seen(row)).toMatchObject({ values: before.values });
      expect(await rowsOf("SELECT type FROM pending_items WHERE state = 'open'")).toEqual([
        { type: "conflict" },
      ]);
    },
    T,
  );

  it(
    "a draft that waits and adds it: confirmed while the deletion is pending, which is then carried out",
    async () => {
      await start("none");
      const row = await candidate(1);
      const d = await remove("three-TWO");
      // It waits for the required field on `trips`, a written table no deletion affects.
      await goesAhead((await open(document(1, [plans(), trips([RANK]), more([REF])]))).id);
      second += 30 * 86_400;
      await carryOut(d.id);
      expect(await seen(row)).toBeUndefined();
    },
    T,
  );

  it(
    "a revoke written before it takes effect by a deletion made after, a row referring to its row by then; one written after it is refused",
    async () => {
      await start("none");
      const before = await candidate(1);
      expect((await submit(document(1, [plans(), trips(), more([REF])]))).outcome).toBe("applied");
      await said(
        "a referrer",
        { table: "more", intent: "insert", set: { title: "x", about: before } },
        2,
      );
      const after = await candidate(2, "four");
      expect(await kindOf(remove("four-TWO"))).toBe("revoke_conflict_cleared");
      expect(await seen(after)).toBeDefined();
      const d = await remove("three-TWO");
      expect(await seen(before)).toBeUndefined();
      await cancel(d.id);
      expect(await seen(before)).toBeDefined();
      // Replayed from empty, the log gives the same tables.
      const scratch = await openReusable("saveslot-switch-blocked-scratch-");
      try {
        const r = await reconcileLog({ live: s.store, scratch: scratch.store });
        expect([r.mismatches, r.mismatches_total]).toEqual([[], 0]);
      } finally {
        await scratch.close();
      }
    },
    T,
  );
});
