// A write to a row the pending deletions left revoked whole, and that is there with them taken
// out: `not_found` naming them (03-deletion «Cancelling a deletion and the grace period»: refused where the row exists without the
// pending deletions but not with them; 04-contract-types `not_found` `deletions`), also where the
// row's first creation is still there and the revoke the deletion's replay puts in effect is why
// it is gone. Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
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
    now: new Date(Date.UTC(2026, 10, 10, 8, ++minute)).toISOString(),
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-write-pending-items-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
let dir: string;
beforeEach(async () => {
  await s.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-write-pending-items-anchor-"));
  return () => rmSync(dir, { recursive: true, force: true });
});

async function setup(table: Any) {
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "ledger", base_version: null, timezone: "UTC", tables: [table] },
  });
  const w = (ops: unknown[], text: string, key?: string): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text }],
      ops,
      ...(key !== undefined ? { idempotency_key: key } : {}),
    });
  const del = async (text: string) => {
    const src = (
      await s.store.read((tx) =>
        tx.query<{ source_id: string }>(
          "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
          [`%${text}%`],
        ),
      )
    ).rows[0]?.source_id as string;
    const { binding } = await previewDeletion(s.store, { sources: [src] });
    const d = (await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: `dc_${text.replaceAll(" ", "_")}`,
    })) as Any;
    return d.deletion.id as string;
  };
  const shown = async (valid_at?: string) =>
    (
      (await query(s.store, ctx(), {
        table: table.name,
        ...(valid_at ? { valid_at } : {}),
      } as never)) as Any
    ).rows;
  const execute = (id: string) =>
    executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id,
      now: "2026-11-12T09:00:00.000Z" as never,
    });
  return { w, del, execute, shown };
}

const thrown = async (f: () => Promise<unknown>): Promise<Any> => {
  try {
    await f();
  } catch (e) {
    return e;
  }
  return undefined;
};

it(
  "an event row: a stale revoke a candidate, its rival's source deleted: the revoke in effect, the row a revoked one, the deletion pending or carried out",
  async () => {
    const { w, del, execute, shown } = await setup({
      name: "rows",
      kind: "base",
      description: "rows",
      time: { type: "event", field: "day" },
      fields: [
        { name: "day", type: "date", required: true, description: "the day" },
        { name: "b", type: "text", description: "b" },
      ],
    });
    const r1 = await w(
      [{ table: "rows", intent: "insert", set: { day: "2026-11-01", b: "1" } }],
      "G01 one",
    );
    const row = r1.ops[0].target.row as string;
    const r2 = await w(
      [{ table: "rows", intent: "correct", row, ver: r1.ops[0].ver, set: { b: "3" } }],
      "G02 three",
    );
    // Seen at G01's version after G02 changed the row: the revoke is a candidate.
    const rv = await w([{ table: "rows", intent: "revoke", row, ver: r1.ops[0].ver }], "G03 gone");
    expect(rv.ops[0].fields["*"].result).toBe("candidate");
    await w(
      [
        {
          table: "rows",
          intent: "correct",
          row,
          ver: r2.ops[0].ver,
          set: { b: "1" },
          acknowledge: ["overwrite"],
        },
      ],
      "G04 one again",
    );
    // Deleting G02's source judges the revoke again with nothing it conflicts with: in effect. With
    // it set aside the row is there, so a write at the current version is answered `revoked`, as on
    // any revoked row, while the deletion is pending and once it is carried out (03-deletion
    // «Writes after the deletion is carried out»).
    const d = await del("G02 three");
    // The row's current version: the latest version-table entry (the version table is the
    // business table's `__ver`).
    const late = async () => {
      const now = await s.store.read(async (tx) => {
        const t = (
          await tx.query<{ table_name: string }>(
            "SELECT table_name FROM information_schema.tables WHERE table_name LIKE 't\\_%\\_\\_ver'",
          )
        ).rows[0]?.table_name as string;
        return Number(
          (await tx.query<{ v: unknown }>(`SELECT max(rec_from) AS v FROM "${t}"`)).rows[0]?.v,
        );
      });
      const e = await thrown(() =>
        w(
          [{ table: "rows", intent: "correct", row, ver: `v${now}.0`, set: { b: "9" } }],
          "G06 nine",
        ),
      );
      expect({ code: e?.code, revoked_by: e?.detail?.revoked_by }).toEqual({
        code: "revoked",
        revoked_by: rv.seq,
      });
    };
    expect(await shown()).toEqual([]);
    await late();
    await execute(d);
    expect(await shown()).toEqual([]);
    await late();
  },
  T,
);

const PLANS = {
  name: "plans",
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "x", type: "text", required: true, description: "x" },
    { name: "y", type: "text", description: "y" },
  ],
};
/** An operation's ver of its entity. */
const verOf = (r: Any): string => r.ops[0].ver as string;

it.each(["pending", "carried out"] as const)(
  "an entity whose one write was undone and whose other a pending deletion took: refused naming it, an earlier deletion on the entity %s",
  async (earlier) => {
    const { w, del, execute, shown } = await setup(PLANS);
    const one = await w(
      [
        {
          table: "plans",
          intent: "insert",
          valid_from: "2026-10-01",
          valid_to: "2026-10-10",
          set: { x: "1" },
        },
      ],
      "P01 one",
    );
    const entity = one.ops[0].target.entity as string;
    const op = (ver: string, x: Any) => ({ table: "plans", intent: "update", entity, ver, ...x });
    const days = { valid_from: "2026-10-10", valid_to: "2026-10-20" };
    const two = await w([op(verOf(one), { ...days, set: { x: "2" } })], "P02 two");
    const undone = await w([{ table: "plans", entity, revert: { undo: two.seq } }], "P03 undo");
    // It leaves days without a value, so the user confirms it.
    const id = undone.ops[0].fields.x[0].item as string;
    const { item_ver } = (await pending(s.store, ctx(), { id })) as Any;
    await resolve(
      s.store,
      ctx(),
      { id, item_ver, decision: "confirm" } as never,
      { anchor: openFileAnchorStore(join(dir, "anchor.json")) } as never,
    );
    const ver = ((await shown("2026-10-05")) as Any[])[0]?.ver as string;
    const three = await w(
      [
        op(ver, {
          valid_from: "2026-10-01",
          valid_to: "2026-10-10",
          set: { y: "3" },
        }),
      ],
      "P04 three",
    );
    const first = await del("P04 three");
    // What created the entity goes; the write undone counts as its first creation from then on.
    const second = await del("P01 one");
    // Once a deletion on it is carried out, the entity is read as the log last gave it.
    if (earlier === "carried out") await execute(first);
    expect([await shown("2026-10-05"), await shown("2026-10-15")]).toEqual([[], []]);
    const named = earlier === "carried out" ? [second] : [first, second];
    for (const at of [ver, verOf(three), verOf(one)]) {
      const wrote = await thrown(() => w([op(at, { ...days, set: { x: "4" } })], "P05 four"));
      const revoked = await thrown(() =>
        w([{ table: "plans", intent: "revoke", entity, ver: at }], "P06 gone"),
      );
      expect(
        [wrote, revoked].map((e) => [e?.code, e?.detail?.reason, e?.detail?.deletions]),
      ).toEqual([
        ["not_found", "entity", named],
        ["not_found", "entity", named],
      ]);
    }
  },
  T,
);

it.each(["pending", "carried out"] as const)(
  "an entity gone, another deletion on it pending, a block of its own cleared: not found, the deletion of its first write %s",
  async (state) => {
    const { w, del, execute, shown } = await setup(PLANS);
    const one = await w(
      [{ table: "plans", intent: "insert", valid_from: "2026-10-01", set: { x: "1" } }],
      "R01 one",
    );
    const entity = one.ops[0].target.entity as string;
    const y = async (ver: string, days: Any, value: string, text: string) =>
      verOf(
        await w(
          [{ table: "plans", intent: "update", entity, ver, ...days, set: { y: value } }],
          text,
        ),
      );
    const two = await y(
      verOf(one),
      { valid_from: "2026-10-20", valid_to: "2026-10-25" },
      "end",
      "R02 yend",
    );
    // No end given: it stops at the day the write before stated.
    const three = await y(two, { valid_from: "2026-10-12" }, "until", "R03 yy");
    const yend = await del("R02 yend");
    await del("R03 yy");
    const first = await del("R01 one");
    await execute(yend);
    if (state === "carried out") await execute(first);
    expect(await shown("2026-10-15")).toEqual([]);
    for (const op of [
      { intent: "update", valid_from: "2026-10-02", set: { x: "2" } },
      { intent: "revoke" },
    ]) {
      const e = await thrown(() => w([{ table: "plans", entity, ver: three, ...op }], "R04 again"));
      expect([e?.code, e?.detail?.reason]).toEqual(["not_found", "entity"]);
    }
  },
  T,
);

it(
  "an entity a deletion left with days that a revoke then took: a revoked one, written to as any",
  async () => {
    const { w, del, shown } = await setup(PLANS);
    const one = await w(
      [{ table: "plans", intent: "insert", valid_from: "2026-10-01", set: { x: "1" } }],
      "Q01 one",
    );
    const entity = one.ops[0].target.entity as string;
    const two = await w(
      [
        {
          table: "plans",
          intent: "update",
          entity,
          ver: verOf(one),
          valid_from: "2026-11-01",
          valid_to: "2026-11-03",
          set: { x: "2" },
        },
      ],
      "Q02 two",
    );
    await del("Q01 one");
    const now = ((await shown()) as Any[])[0]?.ver as string | undefined;
    const three = await w(
      [
        {
          table: "plans",
          intent: "revoke",
          entity,
          ver: now ?? verOf(two),
          valid_from: "2026-11-01",
          valid_to: "2026-12-01",
        },
      ],
      "Q03 not then",
    );
    expect(await shown()).toEqual([]);
    // With the revoke set aside the entity has the two's days: it is absent because it was revoked.
    const four = await w(
      [
        {
          table: "plans",
          intent: "update",
          entity,
          ver: verOf(three),
          valid_from: "2026-11-09",
          valid_to: "2026-11-12",
          set: { x: "4" },
        },
      ],
      "Q04 four",
    );
    expect([four.ops[0].fields.x].flat().map((x: Any) => x.result)).toEqual(["applied"]);
    expect(await shown()).toHaveLength(1);
  },
  T,
);
