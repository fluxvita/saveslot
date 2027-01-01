// A tenant whose tables a schema switch fills a constant `backfill` into, for the tests of deleting
// from such rows (../delete-filled-constants.test.ts, ../delete-filled-constants-written-after.test.ts):
// drafting, writing, deleting, and what is left. Fictional values.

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
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { constantsNamedForTests, registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, expect } from "vitest";
import { takeFilledRows } from "./filled-rows-taken.fixture.ts";
import { listedOfOtherRows } from "./listed-rows.fixture.ts";
import { replaysAsLive } from "./replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
export type Any = any;
export type Op = Record<string, unknown>;
export const T = 240_000;
export const TENANT = `tn_${"7".repeat(26)}`;
export const USER = `u_${"1".repeat(26)}`;
export const A = `ci_${"2".repeat(26)}`;
export const B = `ci_${"3".repeat(26)}`;

export let s: ReusableStore;
export let ra: ReusableStore;
export let rb: ReusableStore;
export let dir: string;
export let anchor: AnchorStore;
export let minute = 0;
export let n = 0;
export let sv = 0;
const START = "2026-11-14T09:00:00.000Z";
let startedAt = START;
/** The clock goes on from `at` in this test: a loaded log's pending deletion can be cancelled only before it is due. */
export const clockFrom = (at: string): void => {
  startedAt = at;
  minute = 0;
};
export const now = () => new Date(Date.parse(startedAt) + ++minute * 60_000).toISOString();
export const ctx = (actor = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

export const text = (name: string, more: Op = {}) => ({
  name,
  type: "text",
  description: name,
  ...more,
});
export const TIME = {
  none: { type: "none" },
  event: { type: "event", field: "on" },
  state: { type: "state", granularity: "date" },
} as const;
export type Kind = keyof typeof TIME;
export const AMOUNT = text("amount", { required: true });
/** `owner` made required, filled where it has none. */
export const FILLED = text("owner", { required: true, backfill: { const: "unset" } });
export const budget = (fields: readonly Op[], kind: Kind = "state") => ({
  name: "budget",
  kind: "base",
  description: "a budget",
  time: TIME[kind],
  fields: [
    ...(kind === "event"
      ? [{ name: "on", type: "date", required: true, description: "the day" }]
      : []),
    ...fields,
  ],
});

/** Submits a draft and confirms it where it waits. */
export async function draft(tables: readonly Op[], drop: readonly string[] = []) {
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      timezone: "UTC",
      base_version: sv === 0 ? null : sv,
      tables,
      ...(drop.length > 0 ? { drop_tables: drop } : {}),
    },
  } as never);
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
  const q = await rows<{ current_sv: unknown }>("SELECT current_sv FROM slots");
  sv = Number(q[0]?.current_sv);
}
export const w = (words: string, ops: readonly Op[], actor = USER, evidence?: readonly Op[]) =>
  write(s.store, ctx(actor), {
    sv,
    evidence: evidence ?? [{ kind: "user_message", text: words }],
    idempotency_key: `k-${++n}`,
    ops,
  } as never) as Promise<Any>;
export const rows = <R = Any>(sql: string, p: readonly unknown[] = []) =>
  s.store.read(async (tx) => (await tx.query<R>(sql, p as never)).rows);
export const source = async (words: string): Promise<string> => {
  const r = await rows<{ id: string }>(
    `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%${words}%`],
  );
  expect(r).toHaveLength(1);
  return r[0]?.id as string;
};
/** The tables of the database holding any of `marks` in any column. */
export async function holding(marks: readonly string[]) {
  const out: string[] = [];
  const tables = await rows<{ t: string }>(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'",
  );
  for (const { t } of tables)
    for (const m of marks) {
      const r = await rows(`SELECT 1 FROM "${t}" x WHERE x::text LIKE $1 LIMIT 1`, [`%${m}%`]);
      if (r.length > 0) out.push(`${t} ${m}`);
    }
  return out.sort();
}
export const same = () => replaysAsLive(s.store, ra, rb, { exportedAt: now() });
export const preview = async (...words: string[]): Promise<Any> =>
  previewDeletion(s.store, { sources: await Promise.all(words.map(source)) });
export const confirm = (p: Any, handle = "dc_1"): Promise<Any> =>
  confirmDeletion(s.store, anchor, ctx(), { binding: p.binding, handle } as never);
/** Carries the deletion out, or cancels it. */
export const end = (how: "executed" | "cancelled", id: string): Promise<Any> =>
  how === "executed"
    ? executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: id as never,
        now: now(),
      } as never)
    : cancelDeletion(
        s.store,
        anchor,
        ctx() as never,
        {
          id,
          request: { content: "cancel" },
        } as never,
      );
/** An empty tenant in the store: before every test, and before every history of a property. */
export const startOver = async (): Promise<void> => {
  await s.reset();
  clockFrom(START);
  sv = 0;
  entity = "";
  ver = "";
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-filled-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A, B]);
};
/**
 * The stores and the tenant, for a file of these tests: call it once, at the top. Deleting from the
 * rows a switch filled is let through, unless the file is about its refusal.
 */
export function useFilledConstants(taken = true): void {
  if (taken) takeFilledRows();
  beforeAll(async () => {
    s = await openReusable("saveslot-delete-filled-");
    ra = await openReusable("saveslot-delete-filled-a-");
    rb = await openReusable("saveslot-delete-filled-b-");
  }, T);
  afterAll(async () => {
    await s?.close();
    await ra?.close();
    await rb?.close();
  }, T);
  beforeEach(startOver, T);
  afterEach(() => {
    constantsNamedForTests(false);
    rmSync(dir, { recursive: true, force: true });
  });
}

/** The table's stretches or rows as they read now: `from..to amount owner`. */
export const shown = async (): Promise<string[]> => {
  const t = (
    await rows<{ body: string }>(
      "SELECT body FROM log_content WHERE path = 'compiled' ORDER BY seq",
    )
  )
    .map((x) => JSON.parse(x.body).tables.find((y: Any) => y.name === "budget"))
    .filter((x) => x !== undefined)
    .at(-1);
  const col = (r: Any, name: string) => {
    const id = t.fields.find((f: Any) => f.name === name)?.id;
    const c = Object.keys(r).find((k) => k === `f_${id}` || k === id || k === `f_${id}_v`);
    return c === undefined ? "-" : String(r[c]);
  };
  const out = await rows<{ r: Any }>(`SELECT to_jsonb(x) AS r FROM "${t.physical.table}" x`);
  return out
    .map(({ r }) => (typeof r === "string" ? JSON.parse(r) : r))
    .filter((r) => r.revoked !== true)
    .map((r) =>
      [
        ...(r.valid_from === undefined ? [] : [`${r.valid_from}..${r.valid_to ?? ""}`]),
        col(r, "amount"),
        col(r, "owner"),
      ].join(" "),
    )
    .sort();
};
export let entity = "";
export let ver = "";
/** The version mark the next write says it saw. */
export const nowSeen = (v: string): void => {
  ver = v;
};
/** After a log was loaded: goes on from its version. */
export const goOnFromVersion = async (): Promise<void> => {
  sv = Number((await rows("SELECT current_sv FROM slots"))[0]?.current_sv);
};
/** The same, on its one entity as it is now. */
export const goOn = async (): Promise<void> => {
  await goOnFromVersion();
  entity = (
    await rows("SELECT DISTINCT target_row AS id FROM log_events WHERE type = 'write.base'")
  ).map((x) => x.id)[0];
  ver = await seenNow();
};
/** The version mark of the one entity now. */
export const seenNow = async (): Promise<string> =>
  ((await query(s.store, ctx(), { table: "budget", entity } as never)) as Any).rows[0].ver;
/** A write to the one entity, saying `words`; `seen`: the version mark it saw, the last by default. */
export const say = async (words: string, op: Op, seen = ver, actor = USER): Promise<string> => {
  const r = await w(
    words,
    [{ table: "budget", ...(entity === "" ? {} : { entity, ver: seen }), intent: "update", ...op }],
    actor,
  );
  entity ||= r.ops[0].target.entity;
  if (r.ops[0].ver !== undefined) ver = r.ops[0].ver;
  return r.ops[0].ver;
};
export const start = (words: string, from: string, set: Op) =>
  say(words, { intent: "insert", valid_from: from, set });
/** Takes the open conflict's candidate. */
export const takeCandidate = async () => {
  const [o] = await rows("SELECT id FROM pending_items WHERE state = 'open' AND type = 'conflict'");
  const i: Any = await pending(s.store, ctx(), { id: o.id } as never);
  await resolve(s.store, ctx(), {
    id: o.id,
    item_ver: i.item_ver,
    decision: "take_candidate",
    candidate: 0,
  } as never);
};
export const fills = () =>
  rows<{ path: string; body: string }>(
    "SELECT path, body FROM log_content WHERE path LIKE 'backfill/%' AND body IS NOT NULL ORDER BY seq, path",
  );
/** Deletes what `words` said, no block listed of a row it takes nothing from; what it lists of the filled stretches. */
export const drop = async (...words: string[]) => {
  const d = await confirm(await preview(...words), `dc_${++n}`);
  expect(await s.store.read(listedOfOtherRows)).toEqual([]);
  const [p] = await rows(
    "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions' ORDER BY c.seq DESC LIMIT 1",
  );
  return {
    id: d.deletion.id as string,
    fills: (JSON.parse(p.body) as { path: string }[]).filter((x) => x.path.startsWith("backfill/"))
      .length,
  };
};
/** Carries out or cancels, each checked to replay the same; carried out, `marks` are nowhere. */
export const finish = async (
  how: "executed" | "cancelled",
  id: string,
  marks: readonly string[] = [],
) => {
  await same();
  await end(how, id);
  if (how === "executed") expect(await holding(marks)).toEqual([]);
  await same();
};
export const HOW = ["executed", "cancelled"] as const;
