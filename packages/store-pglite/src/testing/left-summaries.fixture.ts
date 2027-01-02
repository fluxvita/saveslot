// A store this version writes, with a stored derived table over the rows deleted from, for the tests
// of what it says of the hashes of cancelled deletions (../left-summaries.test.ts and its property).

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cancelDeletion,
  cancelSlotDeletion,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  logVerify,
  previewDeletion,
  previewSlotDeletion,
  query,
  type ReadTx,
  resolve,
  schemaDraft,
  type Tx,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { openReusable, type ReusableStore } from "./reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: requests and results as JSON
export type Any = any;
export const T = 180_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

export let s: ReusableStore;
let root: string;
export let anchor: ReturnType<typeof openFileAnchorStore>;
let n = 0;
let sv = 0;
/** The time of the next operation; each is a minute after the one before. */
let clock = 0;
export const setClock = (at: number): void => {
  clock = at;
};
export const now = (): string => {
  const at = new Date(clock).toISOString();
  clock += 60_000;
  return at;
};
/** Goes on with `to` as the register of deletions, or a new one; the one it was. */
export function swapAnchor(to = openFileAnchorStore(join(root, `${++n}.json`))) {
  const was = anchor;
  anchor = to;
  return was;
}
export const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "t",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
export const rows = async (sql: string, params: readonly unknown[] = []): Promise<Any[]> =>
  (await s.store.read((tx: ReadTx) => tx.query(sql, params as never))).rows as Any[];

const field = (name: string, required = false) => ({
  name,
  type: "text",
  description: name,
  ...(required ? { required: true } : {}),
});
export const BUDGET = {
  name: "budget",
  kind: "base",
  description: "budget",
  time: { type: "none" },
  fields: [field("amount", true), field("note")],
};
export const PLANS = {
  name: "plans",
  kind: "base",
  description: "plans",
  time: { type: "none" },
  fields: [field("title", true), field("word"), field("memo")],
};
export const TALLY = {
  name: "tally",
  kind: "derived",
  description: "budget by note",
  rule: {
    sql: "SELECT note AS k, count(*) AS n FROM budget GROUP BY note",
    time_dependency: "none",
  },
  fields: [
    { name: "k", description: "note" },
    { name: "n", description: "count" },
  ],
};

export async function draft(tables: readonly Any[], more: Any = {}): Promise<void> {
  const base_version = sv === 0 ? null : sv;
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version, timezone: "UTC", tables, ...more },
  } as never);
  if (d.outcome === "pending")
    await resolve(s.store, ctx(), {
      id: d.item.id,
      item_ver: d.item.item_ver,
      decision: "confirm",
    } as never);
  sv = (await rows("SELECT current_sv::int AS sv FROM slots"))[0].sv;
}

/** A write of one op: its evidence's ID, the row's version after it, and the row. */
export interface Written {
  readonly source: string;
  readonly ver: string;
  readonly row: string;
  readonly pending: number;
}
export async function send(op: Any): Promise<Written> {
  const evidence = [{ kind: "user_message", text: `words ${++n}` }];
  const r: Any = await write(s.store, ctx(), { sv, evidence, ops: [op] } as never);
  const [x] = await rows(
    "SELECT s.source_id AS id FROM sources s JOIN log_events e ON e.seq = s.seq WHERE e.op = $1",
    [r.seq],
  );
  const { target, ver } = r.ops[0];
  return { source: x.id, ver, row: target.row, pending: r.pending?.length ?? 0 };
}
export const insert = (table: string, set: Any, more: Any = {}) =>
  send({ table, intent: "insert", set, ...more });
/** The row's version; a row of which nothing is shown any more has none (`RowGone`). */
export class RowGone extends Error {}
export const current = async (table: string, row: string): Promise<string> => {
  const [x] = ((await query(s.store, ctx(), { table, row } as never)) as Any).rows;
  if (x === undefined) throw new RowGone(`${table} ${row}`);
  return x.ver;
};
export const correct = async (table: string, { row }: Written, set: Any, ver?: string) =>
  send({ table, row, ver: ver ?? (await current(table, row)), intent: "correct", set });

/** The deletion of `x`'s words confirmed; `then`: run after its preview. */
export async function remove(x: Written, then: () => void = () => {}): Promise<string> {
  const p: Any = await previewDeletion(s.store, { sources: [x.source] } as never);
  then();
  const c: Any = await confirmDeletion(s.store, anchor, ctx(), {
    binding: p.binding,
    handle: `dc_${++n}`,
  } as never);
  return c.deletion.id;
}
export const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx(), { id, request: { content: "cancel" } } as never);
export const execute = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: now() as never });

let started = 0;
/** The store emptied, the tables made, at the time the tests start at. */
export async function reset(): Promise<void> {
  await s.reset();
  setClock(started);
  anchor = openFileAnchorStore(join(root, `${++n}.json`));
  sv = 0;
  await createTenant(s.store, ctx());
  await draft([BUDGET, PLANS, TALLY]);
}

/** Each test starts on an empty store with the tables made, at `start`. */
export function useStore(start: string): void {
  started = Date.parse(start);
  beforeAll(async () => {
    s = await openReusable("saveslot-left-summaries-");
    root = mkdtempSync(join(tmpdir(), "saveslot-left-summaries-anchor-"));
  }, T);
  afterAll(async () => {
    await s?.close();
    rmSync(root, { recursive: true, force: true });
  }, T);
  beforeEach(reset, T);
}

/** Deletion `d`'s confirmation: its number and the time it was recorded at. */
export const confirmation = async (d: string): Promise<{ seq: number; at: string }> =>
  (
    await rows(
      `SELECT d.confirmed_seq::int AS seq, e.header::jsonb ->> 'at' AS at
       FROM deletions d JOIN log_events e ON e.seq = d.confirmed_seq WHERE d.id = $1`,
      [d],
    )
  )[0];

/** What `log.verify` says of the blocks earlier versions left. */
export const found = async () => (await logVerify(s.store, ctx())).left_blocks;

/** The whole slot's deletion, confirmed and cancelled. */
export async function slotDeletedAndBack(): Promise<void> {
  const [slot] = await rows("SELECT id FROM slots");
  const p: Any = await previewSlotDeletion(s.store, ctx(), { slot_id: slot.id } as never);
  await confirmSlotDeletion(s.store, anchor, ctx(), {
    binding: p.binding,
    handle: `dc_${++n}`,
  } as never);
  const [d] = await rows("SELECT id FROM deletions WHERE kind = 'slot' AND state = 'pending'");
  await cancelSlotDeletion(s.store, anchor, ctx(), { deletion: d.id } as never);
}

/** Puts another hash in confirmation `seq`, as one worked out over content would be. */
export const putOther = (seq: number) => {
  const body = JSON.stringify({ hash: "0".repeat(64) });
  const sum = createHash("sha256").update(body).digest();
  return s.store.write((tx: Tx) =>
    tx.query(
      `UPDATE log_content SET body = $1, checksum = $2, checksum_text = NULL
       WHERE seq = $3 AND path = 'summary'`,
      [body, sum, seq] as never,
    ),
  );
};
