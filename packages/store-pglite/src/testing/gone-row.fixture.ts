// A row (an entity) on each kind of table, given by write A with its required `amount` and by write
// B with its optional `place`, and A's words deleted: the row is gone, B still in the log (03-deletion
// «Cancelling a deletion and the grace period»). Used by delete-gone-row.test.ts, and copied with
// gone-row-sample-make.test.ts into a release's worktree to make the sample. Fictional data.

import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  query,
  runDueDeletions,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

export const TENANT = `tn_${"6".repeat(26)}`;
export const USER = `u_${"1".repeat(26)}`;

export const KINDS = ["state", "event", "none"] as const;
export type Kind = (typeof KINDS)[number];
const TIME = {
  state: { type: "state", granularity: "date" },
  event: { type: "event", field: "on" },
  none: { type: "none" },
} as const;

/** The clock: a second an operation, from `start`; `pass` moves it on by days. */
export function clock(start: string) {
  let at = Date.parse(start);
  const now = () => {
    at += 1000;
    return new Date(at).toISOString();
  };
  return Object.assign(now, {
    pass: (days: number) => {
      at += days * 86_400_000;
    },
  });
}
export type Clock = ReturnType<typeof clock>;

export const contextOf = (now: string, actor = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now,
    confirmation: null,
  });

/** A row as an op names it, with the operations that gave it. */
export interface Row {
  readonly kind: Kind;
  readonly on: { readonly entity: string } | { readonly row: string };
  readonly a: number;
  readonly b: number;
  /** The version A left. */
  readonly ver: string;
  /** The words of A, which find its source; those of its `name`; those of B. */
  readonly words: string;
  readonly nameWords: string;
  readonly laterWords: string;
}

export function tenantOf(store: TenantStore, anchor: AnchorStore, now: Clock) {
  let n = 0;
  /** One op said with its own words, or with the words given. */
  const send = async (
    table: string,
    op: Record<string, unknown>,
    words = `words ${++n} of ${now()}`,
    more: { readonly evidence?: string; readonly by?: Record<string, readonly number[]> } = {},
  ): Promise<{ seq: number; op: Any; words: string }> => {
    const r: Any = await write(store, contextOf(now()), {
      sv: 1,
      evidence: [words, ...(more.evidence === undefined ? [] : [more.evidence])].map((text) => ({
        kind: "user_message",
        text,
      })),
      ops: [{ table, ...op, ...(more.by === undefined ? {} : { evidence_by_field: more.by }) }],
    } as never);
    return { seq: r.seq, op: r.ops[0], words };
  };
  const setUp = async () => {
    await createTenant(store, contextOf(now()));
    const text = (name: string, more: object = {}) => ({
      name,
      type: "text",
      description: name,
      ...more,
    });
    const name = text("name", { required: true });
    const fields = [name, text("amount", { required: true }), text("place")];
    await schemaDraft(store, contextOf(now()), {
      document: {
        slot: "home",
        base_version: null,
        timezone: "UTC",
        tables: [
          ...KINDS.map((kind) => ({
            name: `meals_${kind}`,
            kind: "base",
            description: "meals",
            time: TIME[kind],
            fields: [
              ...(kind === "event"
                ? [{ name: "on", type: "date", required: true, description: "the day" }]
                : []),
              ...fields,
            ],
          })),
          {
            name: "budgets",
            kind: "base",
            description: "budgets by name",
            time: TIME.state,
            entity_key: ["name"],
            fields,
          },
        ],
      },
    } as never);
  };
  const from = (kind: Kind, valid_from = "2026-10-01") => (kind === "state" ? { valid_from } : {});
  const row = async (kind: Kind): Promise<Row> => {
    const table = `meals_${kind}`;
    const nameWords = `name ${++n} of ${now()}`;
    const a = await send(
      table,
      {
        intent: "insert",
        ...from(kind),
        set: { amount: "12", name: "lunch", ...(kind === "event" ? { on: "2026-10-05" } : {}) },
      },
      undefined,
      {
        evidence: nameWords,
        by: {
          amount: [0],
          name: [1],
          ...(kind === "event" ? { on: [1] } : {}),
          ...(kind === "state" ? { valid: [1] } : {}),
        },
      },
    );
    const on =
      kind === "state" ? { entity: a.op.target.entity } : { row: a.op.target.row as string };
    const b = await send(table, {
      intent: "update",
      ...on,
      ver: a.op.ver,
      ...from(kind),
      set: { place: "north" },
    });
    return {
      kind,
      on,
      a: a.seq,
      b: b.seq,
      ver: a.op.ver,
      words: a.words,
      nameWords,
      laterWords: b.words,
    };
  };
  const sourceOf = async (words: string) =>
    (
      (
        await store.read((tx) =>
          tx.query(
            `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%${words}%`] as never,
          ),
        )
      ).rows[0] as Any
    ).source_id as string;
  /** Deletes the sources of `words`: the deletion's ID. */
  const remove = async (...words: string[]): Promise<string> => {
    const sources = await Promise.all(words.map(sourceOf));
    const { binding } = await previewDeletion(store, { sources });
    const r = await confirmDeletion(store, anchor, contextOf(now()), {
      binding,
      handle: `dc_${++n}`,
    });
    return r.deletion.id;
  };
  /** Carries out what is due after `days`. */
  const carryOut = async (days = 2) => {
    now.pass(days);
    const r = await runDueDeletions(store, anchor, { tenant: TENANT as never, now: now() });
    if (r.failed.length > 0) throw new Error(JSON.stringify(r.failed));
    return r.executed.map((x) => x.id);
  };
  const shown = async (kind: Kind | "budgets"): Promise<Any[]> =>
    (
      (await query(store, contextOf(now()), {
        table: kind === "budgets" ? kind : `meals_${kind}`,
        ...(kind === "state" || kind === "budgets" ? { valid_at: "2026-10-20" } : {}),
      } as never)) as Any
    ).rows;
  return { send, setUp, row, remove, carryOut, shown };
}
export type Tenant = ReturnType<typeof tenantOf>;

/** The writes that name a row by its ID. */
export const WRITES = {
  revoke: { intent: "revoke" },
  update: { intent: "update", set: { place: "south" } },
  correct: { intent: "correct", set: { amount: "15", name: "supper" } },
} as const;

/** `w` on `r`, over the time the row has a value on a state table. */
export const writeOn = (t: Tenant, r: Row, w: keyof typeof WRITES, ver?: string) =>
  t.send(`meals_${r.kind}`, {
    ...r.on,
    ...(ver === undefined ? {} : { ver }),
    ...WRITES[w],
    ...(r.kind === "state" && w !== "revoke" ? { valid_from: "2026-10-01" } : {}),
  });
export const undoOn = (t: Tenant, r: Row, undo: number) =>
  t.send(`meals_${r.kind}`, { ...r.on, revert: { undo } });

/** A row of the sample, with the write to it that a release accepted after the deletion. */
export interface Accepted extends Row {
  readonly write: string;
  /** Whether that write brought it back. */
  readonly back: boolean;
  readonly seq: number;
  readonly acceptedWords: string;
}

/** Rows deleted whole, then written to by their ID, as the releases before 0.6.2 let it be done. */
export async function writeAccepted(t: Tenant): Promise<Accepted[]> {
  const writes: Record<string, (r: Row) => ReturnType<Tenant["send"]>> = {
    revoke: (r) => writeOn(t, r, "revoke"),
    "undo of a revoke": async (r) => undoOn(t, r, (await writeOn(t, r, "revoke")).seq),
    "undo of B": (r) => undoOn(t, r, r.b),
    correct: (r) => writeOn(t, r, "correct"),
  };
  const rows: { r: Row; write: string }[] = [];
  for (const kind of KINDS)
    for (const write of Object.keys(writes)) rows.push({ r: await t.row(kind), write });
  await t.remove(...rows.map((x) => x.r.words));
  await t.carryOut();
  const out: Accepted[] = [];
  for (const { r, write } of rows) {
    const w = await (writes[write] as (r: Row) => ReturnType<Tenant["send"]>)(r);
    out.push({ ...r, write, back: write === "correct", seq: w.seq, acceptedWords: w.words });
  }
  return out;
}

/**
 * Rows revoked, then their required content deleted, the deletion pending, and written to by their
 * ID, as the releases before 0.7.0 let it be done.
 */
export async function writeAcceptedPending(t: Tenant): Promise<Accepted[]> {
  const rows: { r: Row; revoke: number; write: string }[] = [];
  const add = async (kind: Kind, write: string) => {
    const r = await t.row(kind);
    rows.push({ r, revoke: (await writeOn(t, r, "revoke")).seq, write });
  };
  for (const kind of KINDS) await add(kind, "undo of the revoke");
  await add("state", "correct");
  await t.remove(...rows.map((x) => x.r.words));
  const out: Accepted[] = [];
  for (const { r, revoke, write } of rows) {
    const w = write === "correct" ? await writeOn(t, r, "correct") : await undoOn(t, r, revoke);
    out.push({ ...r, write, back: write === "correct", seq: w.seq, acceptedWords: w.words });
  }
  return out;
}
