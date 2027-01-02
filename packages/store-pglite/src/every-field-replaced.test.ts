// A table whose every field in use is dropped in one change that adds others. Its rows wrote values
// only to fields dropped since: they exist as before, all fields empty (04-contract «history», the
// entries of `changes`: a switch does not recompute whether a row exists), and a switch does not
// change their `ver` (01-objects «The version mark ver»). They are read, written to, and carried by
// the next change as any other. Each history is replayed from empty. Fictional names.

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
  history,
  pending,
  previewDeletion,
  query,
  repairLeftovers,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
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
let a: ReusableStore;
let b: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let sv = 0;
let stores = 0;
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
const w = async (op: object, words = "said"): Promise<Any> =>
  (
    (await write(s.store, ctx(), {
      sv,
      evidence: [{ kind: "user_message", text: words }],
      ops: [{ table: "plans", ...op }],
    } as never)) as Any
  ).ops[0];
/** The next version of the table: its fields, those it drops. */
async function version(kind: Kind, fields: string[], drop_fields: string[] = []) {
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: sv === 0 ? null : sv,
      timezone: "UTC",
      tables: [
        {
          name: "plans",
          kind: "base",
          description: "a plan",
          time: KINDS[kind].time,
          fields: fields.map(text),
          ...(drop_fields.length > 0 ? { drop_fields } : {}),
        },
      ],
    },
  } as never);
  const open: Any = await pending(s.store, ctx(), { type: "schema_change" } as never);
  for (const { id } of open.items) {
    const d: Any = await pending(s.store, ctx(), { id } as never);
    await resolve(s.store, ctx(), { id, decision: "confirm", item_ver: d.item_ver } as never);
  }
  sv += 1;
}
const rows = async (): Promise<Any[]> =>
  ((await query(s.store, ctx(), { table: "plans" } as never)) as Any).rows;
const shown = async () => (await rows()).map((r) => ({ values: r.values, ver: r.ver }));
/** As a replay gives it, and nothing in it is taken for what an earlier release left. */
const replaysTheSame = async () => {
  expect(await repairLeftovers(s.store)).toEqual({ repaired: [], failed: [] });
  await replaysAsLive(s.store, a, b, { exportedAt: "2026-11-30T00:00:00.000Z" });
};
const from = (kind: Kind) => (kind === "state" ? { valid_from: "2026-01-01" } : {});

/** A plan written to `x` only. */
async function planned(kind: Kind) {
  await version(kind, ["x"]);
  const a = await w({ intent: "insert", ...from(kind), set: { x: "a" } });
  const id = a.target[KINDS[kind].id] as string;
  return { a, id, on: { [KINDS[kind].id]: id } };
}

beforeAll(async () => {
  s = await openReusable("saveslot-every-field-replaced-");
  a = await openReusable("saveslot-every-field-replaced-a-");
  b = await openReusable("saveslot-every-field-replaced-b-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-every-field-replaced-"));
}, T);
afterAll(async () => {
  await s?.close();
  await a?.close();
  await b?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  sv = 0;
  anchor = openFileAnchorStore(join(dir, `anchor-${++stores}.json`));
  await createTenant(s.store, ctx());
}, T);

describe.each(["state", "timeless"] as const)(
  "a %s table whose every field is replaced",
  (kind) => {
    it(
      "its rows are read, all fields empty, with the ver they had",
      async () => {
        const { a: made } = await planned(kind);
        await version(kind, ["y"], ["x"]);
        expect(await shown()).toEqual([{ values: { y: null }, ver: made.ver }]);
        await replaysTheSame();
      },
      T,
    );

    it(
      "their ver is that of the latest write that took effect",
      async () => {
        const { a: made, on } = await planned(kind);
        const b = await w({
          ...on,
          intent: "correct",
          ver: made.ver,
          ...from(kind),
          set: { x: "b" },
        });
        await version(kind, ["y"], ["x"]);
        expect(await shown()).toEqual([{ values: { y: null }, ver: b.ver }]);
        await replaysTheSame();
      },
      T,
    );

    it(
      "a row is written to with the ver read",
      async () => {
        const { on } = await planned(kind);
        await version(kind, ["y"], ["x"]);
        const ver = (await rows())[0].ver;
        const c = await w({ ...on, intent: "update", ver, ...from(kind), set: { y: "5" } });
        expect(await shown()).toEqual([{ values: { y: "5" }, ver: c.ver }]);
        await replaysTheSame();
      },
      T,
    );

    it(
      "history finds a row: its addition, and its state now",
      async () => {
        const { on } = await planned(kind);
        await version(kind, ["y"], ["x"]);
        const of = (mode: object): Promise<Any> =>
          history(s.store, ctx(), { table: "plans", ...on, ...mode } as never) as Promise<Any>;
        expect((await of({ mode: "timeline" })).entries).toMatchObject([{ dropped_fields: true }]);
        expect((await of({ mode: "changes", since: 0 })).changes).toHaveLength(1);
      },
      T,
    );

    it(
      "the field kept was added after its rows were written",
      async () => {
        const { a: made } = await planned(kind);
        await version(kind, ["x", "y"]);
        await version(kind, ["y"], ["x"]);
        expect(await shown()).toEqual([{ values: { y: null }, ver: made.ver }]);
        await replaysTheSame();
      },
      T,
    );

    it(
      "the next change carries its rows",
      async () => {
        const { a: made } = await planned(kind);
        await version(kind, ["y"], ["x"]);
        await version(kind, ["y", "z"]);
        expect(await shown()).toEqual([{ values: { y: null, z: null }, ver: made.ver }]);
        await version(kind, ["z"], ["y"]);
        expect(await shown()).toEqual([{ values: { z: null }, ver: made.ver }]);
        await replaysTheSame();
      },
      T,
    );

    it(
      "a later write to one kept beside it, and a read as of a moment in between",
      async () => {
        const { a: first, on } = await planned(kind);
        await version(kind, ["y"], ["x"]);
        const second = await w({ intent: "insert", ...from(kind), set: { y: "new" } });
        const at = Number(/^v(\d+)/.exec(second.ver)?.[1]);
        await w({ ...on, intent: "update", ver: first.ver, ...from(kind), set: { y: "5" } });
        const then: Any = await history(s.store, ctx(), {
          table: "plans",
          ...on,
          mode: "as_of",
          as_of: at,
        } as never);
        expect(then.rows.map((r: Any) => [r.values, r.ver])).toEqual([
          [{ y: null }, first.ver.replace("v", "h")],
        ]);
        await replaysTheSame();
      },
      T,
    );

    it.each(["executed", "cancelled"])(
      "what such a row was written from deleted, and the deletion %s",
      async (how) => {
        await version(kind, ["x"]);
        await w({ intent: "insert", ...from(kind), set: { x: "a" } }, "words A");
        const other = await w({ intent: "insert", ...from(kind), set: { x: "b" } }, "words B");
        await version(kind, ["y"], ["x"]);
        const before = await shown();
        const source = (
          await s.store.read((tx) =>
            tx.query<{ id: string }>(
              `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE '%words A%'`,
            ),
          )
        ).rows[0]?.id as string;
        const { binding } = await previewDeletion(s.store, { sources: [source] } as never);
        const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
          binding,
          handle: "dc_1",
        } as never);
        const left = [{ values: { y: null }, ver: other.ver }];
        expect(await shown()).toEqual(left);
        await replaysTheSame();
        const { id } = d.deletion;
        if (how === "cancelled") {
          await cancelDeletion(
            s.store,
            anchor,
            ctx() as never,
            {
              id,
              request: { content: "cancel" },
            } as never,
          );
          expect((await shown()).map((r) => r.values)).toEqual(before.map((r) => r.values));
        } else {
          const now = "2026-12-24T00:00:00.000Z";
          const { tenant } = ctx();
          await executeDeletion(s.store, anchor, { tenant, id, now } as never);
          expect(await shown()).toEqual(left);
        }
        await replaysTheSame();
      },
      T,
    );
  },
);

it(
  "an entity revoked over a part: the rest is read with the field empty, and written to",
  async () => {
    const { a: first, on } = await planned("state");
    await w({
      ...on,
      intent: "revoke",
      ver: first.ver,
      valid_from: "2026-02-01",
      valid_to: "2026-03-01",
    });
    for (const item of ((await pending(s.store, ctx(), {} as never)) as Any).items) {
      const d: Any = await pending(s.store, ctx(), { id: item.id } as never);
      await resolve(s.store, ctx(), {
        id: item.id,
        decision: "confirm",
        item_ver: d.item_ver,
      } as never);
    }
    const all = async (): Promise<Any[]> =>
      (
        (await query(s.store, ctx(), {
          table: "plans",
          valid_during: ["2026-01-01", "2027-01-01"],
        } as never)) as Any
      ).rows;
    const parts = (await all()).map((r) => r.valid);
    expect(parts).toHaveLength(2);
    await version("state", ["y"], ["x"]);
    const now = await all();
    expect(now.map((r) => [r.values, r.valid])).toEqual(parts.map((v) => [{ y: null }, v]));
    await w({
      ...on,
      intent: "update",
      ver: now[0].ver,
      valid_from: "2026-04-01",
      set: { y: "5" },
    });
    expect((await all()).map((r) => r.values)).toEqual([{ y: null }, { y: null }, { y: "5" }]);
    await replaysTheSame();
  },
  T,
);

it.each(["executed", "cancelled"])(
  "an entity whose one stretch of two is deleted keeps the other, then the next change does; %s",
  async (how) => {
    await version("state", ["x"]);
    const first = await w(
      { intent: "insert", valid_from: "2026-01-01", set: { x: "a" } },
      "words A",
    );
    const on = { entity: first.target.entity };
    await w(
      { ...on, intent: "update", ver: first.ver, valid_from: "2026-03-01", set: { x: "b" } },
      "words B",
    );
    await version("state", ["y"], ["x"]);
    const source = (
      await s.store.read((tx) =>
        tx.query<{ id: string }>(
          `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE '%words A%'`,
        ),
      )
    ).rows[0]?.id as string;
    const { binding } = await previewDeletion(s.store, { sources: [source] } as never);
    const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: "dc_1",
    } as never);
    const open = async () =>
      (
        await s.store.read((tx) =>
          tx.query<Any>(
            `SELECT valid_from::text AS f FROM t_t1_v2__ver
             WHERE rec_to IS NULL AND field_id <> 'existence'`,
          ),
        )
      ).rows.map((x) => x.f);
    expect(await open()).toEqual(["2026-03-01"]);
    await replaysTheSame();
    const { id } = d.deletion;
    if (how === "cancelled") {
      const request = { content: "cancel" };
      await cancelDeletion(s.store, anchor, ctx() as never, { id, request } as never);
      expect(await open()).toEqual(["2026-01-01"]);
    } else {
      const now = "2026-12-24T00:00:00.000Z";
      const { tenant } = ctx();
      await executeDeletion(s.store, anchor, { tenant, id, now } as never);
    }
    await replaysTheSame();
    await version("state", ["y", "z"]);
    expect((await rows()).map((r) => r.values)).toEqual([{ y: null, z: null }]);
    await replaysTheSame();
  },
  T,
);
