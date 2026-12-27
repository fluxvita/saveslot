// The write that created a row or entity is not undone but revoked (03-data-model/04-write-and-read.md
// «Undoing a write (undo)», «What write n is»), and a schema change since does not alter which write
// that was: on each kind of table, after a required field was added with a constant, an optional
// field was made required with one, and the only field the insertion gave was dropped. Deleting the
// insertion passes the creation on to the write that stays, whatever fields a switch filled.
// Fictional values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 180_000;
const USER = `u_${"1".repeat(26)}`;
let s: ReusableStore;
let second = 0;
let n = 0;
let sv = 0;
const ctx = () =>
  createOpsContext({
    tenant: `tn_${"4".repeat(26)}`,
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
  s = await openReusable("saveslot-undo-creation-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);

const TIME = {
  state: { type: "state", granularity: "date" },
  event: { type: "event", field: "on" },
  none: { type: "none" },
} as const;
type Kind = keyof typeof TIME;
type Field = Record<string, unknown>;
const text = (name: string, more: Field = {}): Field => ({
  name,
  type: "text",
  description: name,
  ...more,
});

/** The table with `fields`, as a new slot or as the next version of it. */
async function schema(kind: Kind, fields: readonly Field[], drops: readonly string[] = []) {
  const r: Any = await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: sv === 0 ? null : sv,
      timezone: "UTC",
      tables: [
        {
          name: "plans",
          kind: "base",
          description: "plans",
          time: TIME[kind],
          fields: [
            ...(kind === "event"
              ? [{ name: "on", type: "date", required: true, description: "the day" }]
              : []),
            ...fields,
          ],
          ...(drops.length > 0 ? { drop_fields: drops } : {}),
        },
      ],
    },
  } as never);
  if (r.item !== undefined && r.item !== null)
    await resolve(s.store, ctx(), {
      id: r.item.id,
      decision: "confirm",
      item_ver: r.item.item_ver,
    } as never);
  sv++;
}
const op = (o: Field): Promise<Any> =>
  write(s.store, ctx(), {
    sv,
    evidence: [{ kind: "user_message", text: `words ${++n}` }],
    idempotency_key: `k-${n}`,
    ops: [{ table: "plans", ...o }],
  } as never);
const seqOf = (ver: string) => Number(ver.slice(1).split(".")[0]);

/** Inserts a row giving `set`, and returns how to name it and the write. */
async function insert(kind: Kind, set: Field) {
  const r = (
    await op({
      intent: "insert",
      ...(kind === "state" ? { valid_from: "2026-01-04" } : {}),
      set: { ...set, ...(kind === "event" ? { on: "2026-01-04" } : {}) },
    })
  ).ops[0];
  const on = kind === "state" ? { entity: r.target.entity } : { row: r.target.row };
  return { on, ver: r.ver as string };
}
const undo = (on: Field, ver: string) => op({ ...on, revert: { undo: seqOf(ver) } });
const REFUSED = {
  code: "invalid_argument",
  message: "the first creation cannot be undone; revoke it",
  detail: { reason: "undo_target" },
};

const CHANGES: Record<string, { from: Field[]; to: Field[]; drops?: string[]; set: Field }> = {
  "a required field added with a constant": {
    from: [text("x", { required: true }), text("y")],
    to: [
      text("x", { required: true }),
      text("y"),
      text("z", { required: true, backfill: { const: "c0" } }),
    ],
    set: { x: "one" },
  },
  "a required field added with a constant, none required before": {
    from: [text("x"), text("y")],
    to: [text("x"), text("y"), text("z", { required: true, backfill: { const: "c0" } })],
    set: { x: "one" },
  },
  "an optional field made required with a constant": {
    from: [text("x", { required: true }), text("y")],
    to: [text("x", { required: true }), text("y", { required: true, backfill: { const: "c0" } })],
    set: { x: "one" },
  },
  "the only field it gave dropped": {
    from: [text("x"), text("y")],
    to: [text("y")],
    drops: ["x"],
    set: { x: "one" },
  },
};

describe.each(Object.keys(TIME) as Kind[])("a table of kind %s", (kind) => {
  it.each(Object.keys(CHANGES))(
    "%s: the insertion is still the write that cannot be undone",
    async (name) => {
      const c = CHANGES[name] as (typeof CHANGES)[string];
      await s.reset();
      sv = 0;
      await createTenant(s.store, ctx());
      await schema(kind, c.from);
      const { on, ver } = await insert(kind, c.set);
      await schema(kind, c.to, c.drops);
      await expect(undo(on, ver)).rejects.toMatchObject(REFUSED);
    },
    T,
  );

  it(
    "a later write giving every field, the added one too, is undone as any other",
    async () => {
      const c = CHANGES["a required field added with a constant"] as (typeof CHANGES)[string];
      await s.reset();
      sv = 0;
      await createTenant(s.store, ctx());
      await schema(kind, c.from);
      const { on, ver } = await insert(kind, c.set);
      await schema(kind, c.to);
      const later = (
        await op({
          ...on,
          ver,
          intent: kind === "state" ? "update" : "correct",
          ...(kind === "state" ? { valid_from: "2026-03-08" } : {}),
          set: {
            x: "two",
            y: "more",
            z: "own",
            ...(kind === "event" ? { on: "2026-02-04" } : {}),
          },
        })
      ).ops[0];
      const back = await undo(on, later.ver);
      // Accepted: in effect, or on the state table awaiting confirmation (it erases a change point).
      expect(back.ops[0].undo.of).toBe(seqOf(later.ver));
      await expect(undo(on, ver)).rejects.toMatchObject(REFUSED);
    },
    T,
  );

  it(
    "the insertion deleted, one made after the constant: the row takes writes as before",
    async () => {
      const c = CHANGES["a required field added with a constant"] as (typeof CHANGES)[string];
      await s.reset();
      sv = 0;
      await createTenant(s.store, ctx());
      await schema(kind, c.from);
      await schema(kind, c.to);
      const { on, ver } = await insert(kind, { x: "one", y: "more", z: "own" });
      const source = `words ${n}`;
      const change = async (ver: string, set: Field) =>
        (
          await op({
            ...on,
            ver,
            intent: kind === "state" ? "update" : "correct",
            ...(kind === "state" ? { valid_from: "2026-01-04" } : {}),
            set,
          })
        ).ops[0];
      // Gives every field but `z`, the one with the constant.
      await change(ver, {
        x: "two",
        ...(kind === "event" ? { on: "2026-02-04" } : {}),
      });
      const ids = await s.store.read((tx) =>
        tx.query<{ source_id: string }>(
          `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${source}%`],
        ),
      );
      expect(ids.rows).toHaveLength(1);
      const dir = mkdtempSync(join(tmpdir(), "saveslot-undo-creation-"));
      try {
        const { binding } = await previewDeletion(s.store, {
          sources: [ids.rows[0]?.source_id as string],
        });
        await confirmDeletion(s.store, openFileAnchorStore(join(dir, "anchor.json")), ctx(), {
          binding,
          handle: "dc_1",
        } as never);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      const read = (await query(s.store, ctx(), { table: "plans" } as never)) as Any;
      expect(read.rows).toHaveLength(1);
      expect(read.rows[0].values.x).toBe("two");
      const again = await change(read.rows[0].ver, { y: "again" });
      expect([again.fields.y].flat()[0].result).toBe("applied");
    },
    T,
  );
});
