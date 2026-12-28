// A field dropped after writes gave it values, and what takes such a write back since
// (04-write-and-read «Undoing a write (undo)»): an undo, confirming one, and `take_previous` write back the
// other fields; one with nothing else to write back is `undo_target`. The items open across the
// switch, on the whole row and so not superseded by it, are read in the current version
// (04-contract-types `ItemBase.sv`), without the dropped field. What is not written back for this
// is named: in the item's details, the receipts (a repeat's too) and the refusal. Each history is replayed from empty. Fictional names.

import {
  appendImportEvent,
  createOpsContext,
  createTenant,
  importIntoStaging,
  pending,
  query,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const text = (name: string) => ({ name, type: "text", description: name });
const KINDS = {
  state: { time: { type: "state", granularity: "date" }, id: "entity" },
  timeless: { time: { type: "none" }, id: "row" },
} as const;
type Kind = keyof typeof KINDS;

let s: ReusableStore;
let scratch: ReusableStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: `tn_${"4".repeat(26)}`,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.UTC(2026, 10, 12, 8, ++minute)).toISOString(),
    confirmation: null,
  });
const w = (ops: unknown[], sv = 1): Promise<Any> => write(s.store, ctx(), { sv, ops });
const detail = (id: string): Promise<Any> => pending(s.store, ctx(), { id } as never);
const decide = (id: string, decision: string, item_ver: string): Promise<Any> =>
  resolve(s.store, ctx(), { id, decision, item_ver } as never);
const plans = (kind: Kind, y: unknown[], more: object = {}) => ({
  name: "plans",
  kind: "base",
  description: "a plan",
  time: KINDS[kind].time,
  fields: [text("x"), ...y],
  ...more,
});
const draft = (base_version: number | null, table: unknown): Promise<Any> =>
  schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version, timezone: "UTC", tables: [table] },
  } as never);
/** Version 2, confirmed: its migration built and switched. */
async function change(table: unknown) {
  await draft(1, table);
  const items: Any = await pending(s.store, ctx(), { type: "schema_change" } as never);
  const id = items.items[0].id;
  const r = await decide(id, "confirm", (await detail(id)).item_ver);
  expect(r.schema).toMatchObject({ switched: true, sv: 2 });
}
const dropY = (kind: Kind) => change(plans(kind, [], { drop_fields: ["y"] }));
const rows = async (): Promise<Any[]> =>
  ((await query(s.store, ctx(), { table: "plans" } as never)) as Any).rows;
const replaysTheSame = async () => {
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
};

/** A plan with both fields, then a write changing `set` from March on. */
async function changed(kind: Kind, set: object = { x: "c", y: "2" }) {
  await draft(null, plans(kind, [text("y")]));
  const from = (valid_from: string) => (kind === "state" ? { valid_from } : {});
  const a = await w([
    { intent: "insert", table: "plans", ...from("2026-01-01"), set: { x: "a", y: "1" } },
  ]);
  const on = { table: "plans", [KINDS[kind].id]: a.ops[0].target[KINDS[kind].id] };
  const b = await w([{ ...on, intent: "update", ver: a.ops[0].ver, ...from("2026-03-01"), set }]);
  return { on, inserted: a, updated: b };
}

beforeAll(async () => {
  s = await openReusable("saveslot-undo-after-dropped-field-");
  scratch = await openReusable("saveslot-undo-after-dropped-field-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
}, T);

describe.each(["state", "timeless"] as const)("a %s table whose field was dropped", (kind) => {
  it(
    "an undo of a write that gave it a value writes back the other fields",
    async () => {
      const { on, updated } = await changed(kind);
      await dropY(kind);
      const u = await w([{ ...on, revert: { undo: updated.seq } }], 2);
      expect(u.ops[0].undo.dropped_fields).toEqual(["y"]);
      // On a state table the undo erases the change point the write made, and awaits.
      if (kind === "state") {
        const item = u.pending[0];
        const d = await detail(item.id);
        expect(d.impact.overwritten.map((x: Any) => x.field)).toEqual(["x"]);
        expect(d.proposal.revert).toEqual({ undo: updated.seq, dropped_fields: ["y"] });
        const r = await decide(item.id, "confirm", d.item_ver);
        expect(r.dropped_fields).toEqual(["y"]);
        const again = await decide(item.id, "confirm", d.item_ver);
        expect(again).toMatchObject({ replayed: true, dropped_fields: ["y"] });
      } else expect(u.ops[0].fields).toEqual({ x: { result: "applied", after: "a" } });
      expect((await rows()).map((r) => r.values ?? r)).toMatchObject([{ x: "a" }]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "an undo of a write that gave values to it only has no change to undo",
    async () => {
      const { on, updated } = await changed(kind, { y: "2" });
      await dropY(kind);
      await expect(w([{ ...on, revert: { undo: updated.seq } }], 2)).rejects.toMatchObject({
        code: "invalid_argument",
        message: expect.stringContaining("dropped from the schema"),
        detail: { reason: "undo_target", dropped_fields: ["y"] },
      });
      await replaysTheSame();
    },
    T,
  );

  it(
    "a conflict on the whole row, open across the switch: read without it, and the previous state taken",
    async () => {
      const { on, inserted, updated } = await changed(kind);
      // A revoke that has not seen the update.
      const c = await w([{ ...on, intent: "revoke", ver: inserted.ops[0].ver }]);
      const id = c.pending[0].id;
      const writer = { seq: updated.seq };
      expect((await detail(id)).reverted_by_previous).toMatchObject([
        { ...writer, fields: ["x", "y"] },
      ]);
      expect(await detail(id)).not.toHaveProperty("dropped_fields");
      await dropY(kind);
      const d = await detail(id);
      expect(d).toMatchObject({ status: "open", sv: 2, dropped_fields: ["y"] });
      expect(d.reverted_by_previous).toMatchObject([{ ...writer, fields: ["x"] }]);
      const r = await decide(id, "take_previous", d.item_ver);
      expect(r).toMatchObject({
        status: "resolved",
        reverted_by_previous: [{ ...writer, fields: ["x"] }],
        dropped_fields: ["y"],
      });
      const { replayed, ...again } = await decide(id, "take_previous", d.item_ver);
      expect(replayed).toBe(true);
      // A write that changed a value on a state table: its impact query is left out of a replay.
      const { affected_reads, ...written } = r.write;
      expect(again).toEqual(
        affected_reads === undefined
          ? r
          : { ...r, write: { ...written, omitted: ["affected_reads"] } },
      );
      expect(JSON.stringify(r)).not.toMatch(/"f\d+"/);
      expect(await detail(id)).toMatchObject({ status: "resolved", sv: 2 });
      await replaysTheSame();
    },
    T,
  );
});

it(
  "a stretch only the dropped field holds up is still there after the undo, its fields empty",
  async () => {
    await draft(null, plans("state", [text("y")]));
    const a = await w([
      {
        intent: "insert",
        table: "plans",
        valid_from: "2026-01-01",
        valid_to: "2026-02-01",
        set: { x: "a", y: "1" },
      },
    ]);
    const on = { table: "plans", entity: a.ops[0].target.entity };
    const b = await w([
      {
        ...on,
        intent: "update",
        ver: a.ops[0].ver,
        valid_from: "2026-03-01",
        valid_to: "2026-04-01",
        set: { x: "c", y: "2" },
      },
    ]);
    await dropY("state");
    const u = await w([{ ...on, revert: { undo: b.seq } }], 2);
    if (u.status === "pending") {
      const d = await detail(u.pending[0].id);
      await decide(d.id, "confirm", d.item_ver);
    }
    const march: Any = await query(s.store, ctx(), {
      table: "plans",
      valid_at: "2026-03-15",
    } as never);
    expect(march.rows.map((r: Any) => r.values)).toEqual([{ x: null }]);
    await replaysTheSame();
  },
  T,
);

describe("an awaiting undo on the whole entity, open across a switch", () => {
  /** Its item: a write of values and a revoke in one request, undone after another revoke. */
  async function awaiting() {
    await draft(null, plans("state", [text("y")]));
    const a = await w([
      {
        intent: "insert",
        table: "plans",
        valid_from: "2026-01-01",
        set: { x: "a", y: "1" },
      },
    ]);
    const on = { table: "plans", entity: a.ops[0].target.entity };
    const b = await w([
      {
        ...on,
        intent: "update",
        ver: a.ops[0].ver,
        valid_from: "2026-03-12",
        valid_to: "2026-05-11",
        set: { x: "c", y: "2" },
        acknowledge: ["overwrite"],
      },
      {
        ...on,
        intent: "revoke",
        ver: a.ops[0].ver,
        valid_from: "2026-01-31",
        valid_to: "2026-04-01",
      },
    ]);
    const c = await w([
      {
        ...on,
        intent: "revoke",
        ver: b.ops.at(-1).ver,
        valid_from: "2026-02-20",
        valid_to: "2026-04-01",
      },
      { ...on, revert: { undo: b.seq } },
    ]);
    const id = c.pending.find((p: Any) => p.type === "awaiting_confirmation").id as string;
    const d = await detail(id);
    expect(d.target.unit).toEqual(["*"]);
    expect(d.impact.overwritten.map((x: Any) => [x.field, x.value])).toEqual([
      ["x", "c"],
      ["y", "2"],
    ]);
    return id;
  }

  it.each(["confirm", "reject"])(
    "a field dropped: its details leave it out, and %s closes it",
    async (decision) => {
      const id = await awaiting();
      await dropY("state");
      const d = await detail(id);
      expect(d).toMatchObject({ status: "open", sv: 2 });
      expect(d.impact.overwritten.map((x: Any) => [x.field, x.value])).toEqual([["x", "c"]]);
      expect((await decide(id, decision, d.item_ver)).status).toBe("resolved");
      const after = await detail(id);
      expect(after).toMatchObject({ status: "resolved", sv: 2 });
      expect(after.impact).toEqual(d.impact);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a field dropped, then another write on the row: the item judged again without it",
    async () => {
      const id = await awaiting();
      await dropY("state");
      const { target } = await detail(id);
      const on = { table: "plans", entity: target.entity };
      const { ver } = (await rows())[0];
      await w(
        [
          {
            ...on,
            intent: "update",
            ver,
            valid_from: "2026-04-10",
            valid_to: "2026-04-20",
            set: { x: "e" },
            acknowledge: ["overwrite"],
          },
        ],
        2,
      );
      const d = await detail(id);
      expect(d.status).toBe("open");
      expect(new Set(d.impact.overwritten.map((x: Any) => x.field))).toEqual(new Set(["x"]));
      expect((await decide(id, "confirm", d.item_ver)).status).toBe("resolved");
      await replaysTheSame();
    },
    T,
  );
});

/** The storage exported, and imported in its own place. */
async function imported() {
  const lines: string[] = [];
  const at = () => ctx().now as never;
  await s.store.read((tx) =>
    writeExport(tx, { includePendingDeletion: true, exportedAt: at() }, async (l) => {
      lines.push(l.replace(/\n$/, ""));
    }),
  );
  await s.reset();
  const { manifest } = await importIntoStaging({ staging: s.store, body: bodyOf(lines) });
  await appendImportEvent(s.store, {
    user: `u_${"1".repeat(26)}` as never,
    tenant: `tn_${"4".repeat(26)}` as never,
    manifest,
    now: at(),
  });
}

describe.each(["state", "timeless"] as const)("with the rules beside it, a %s table", (kind) => {
  it.each([
    ["both fields", { x: "a", y: "1" }],
    ["only the dropped one", { y: "1" }],
  ])(
    "the insertion gave %s: refused as the first creation, not for the dropped field",
    async (_, set) => {
      await draft(null, plans(kind, [text("y")]));
      const from = kind === "state" ? { valid_from: "2026-01-01" } : {};
      const a = await w([{ intent: "insert", table: "plans", ...from, set }]);
      const on = { table: "plans", [KINDS[kind].id]: a.ops[0].target[KINDS[kind].id] };
      await dropY(kind);
      const e: Any = await w([{ ...on, revert: { undo: a.seq } }], 2).then(
        () => undefined,
        (x) => x,
      );
      expect(e).toMatchObject({
        code: "invalid_argument",
        message: "the first creation cannot be undone; revoke it",
        detail: { reason: "undo_target" },
      });
      expect(e.detail).not.toHaveProperty("dropped_fields");
      await replaysTheSame();
    },
    T,
  );
});

it.each([
  ["current", "applied"],
  ["not current", "awaiting"],
  ["current before an import", "awaiting"],
])(
  "an acknowledged undo past a dropped field, its ver %s: %s, and the field named",
  async (which, outcome) => {
    const { on, updated } = await changed("state");
    const later = await w([
      {
        ...on,
        intent: "update",
        ver: updated.ops[0].ver,
        valid_from: "2026-05-01",
        set: { x: "e" },
      },
    ]);
    await dropY("state");
    const ver = (which === "not current" ? updated : later).ops[0].ver;
    if (which === "current before an import") await imported();
    const u = await w(
      [{ ...on, ver, revert: { undo: updated.seq }, acknowledge: ["overwrite"] }],
      2,
    );
    expect(u.ops[0].undo.dropped_fields).toEqual(["y"]);
    const march = async () =>
      (
        (await query(s.store, ctx(), { table: "plans", valid_at: "2026-03-15" } as never)) as Any
      ).rows.map((r: Any) => r.values);
    if (outcome === "applied") expect(u.pending ?? []).toEqual([]);
    else {
      expect(await march()).toEqual([{ x: "c" }]);
      const d = await detail(u.pending[0].id);
      expect(d.proposal.revert.dropped_fields).toEqual(["y"]);
      expect((await decide(d.id, "confirm", d.item_ver)).dropped_fields).toEqual(["y"]);
    }
    expect(await march()).toEqual([{ x: "a" }]);
    await replaysTheSame();
  },
  T,
);
