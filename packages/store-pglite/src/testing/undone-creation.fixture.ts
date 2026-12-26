// Rows whose insertion was undone after a schema change filled a required field with a constant,
// which a release before 0.6.2 let through (04-write-and-read «Undoing a write (undo)»): one row on
// each kind of table, and beside it one that was given every field again after the change, which
// that release recorded as the row's creation. Read by undone-creation-sample-make.test.ts, copied
// with it into the release's worktree, and by undone-creation-sample.test.ts. Fictional data.

import {
  createOpsContext,
  createTenant,
  query,
  resolve,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

export const TENANT = `tn_${"6".repeat(26)}`;
export const USER = `u_${"1".repeat(26)}`;

/** The clock: a minute an operation, from `start`. */
export function clock(start: string) {
  let minute = 0;
  return () => new Date(Date.parse(start) + ++minute * 60_000).toISOString();
}
export const contextOf = (now: string) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now,
    confirmation: null,
  });

export const KINDS = ["state", "event", "none"] as const;
export type Kind = (typeof KINDS)[number];
const TIME = {
  state: { type: "state", granularity: "date" },
  event: { type: "event", field: "on" },
  none: { type: "none" },
} as const;

/** A row of the sample: how an op names it, and the operations on it. */
export interface Row {
  readonly kind: Kind;
  readonly on: { readonly entity: string } | { readonly row: string };
  /** Its insertion, undone by `undone`. */
  readonly inserted: number;
  readonly undone?: number;
  /** The write that gave every field after the schema change. */
  readonly again?: number;
}
export const seqOf = (ver: string) => Number(ver.slice(1).split(".")[0]);

let key = 0;
export const send = (
  store: TenantStore,
  now: () => string,
  sv: number,
  kind: Kind,
  op: Record<string, unknown>,
): Promise<Any> =>
  write(store, contextOf(now()), {
    sv,
    evidence: [{ kind: "user_message", text: `words ${++key}` }],
    idempotency_key: `k-${key}-${now()}`,
    ops: [{ table: `plans_${kind}`, ...op }],
  } as never);

/** What each table shows: on the state table, on a day after every write's start. */
export async function shown(store: TenantStore, now: () => string): Promise<Record<string, Any>> {
  const out: Record<string, Any> = {};
  for (const kind of KINDS) {
    const r: Any = await query(store, contextOf(now()), {
      table: `plans_${kind}`,
      ...(kind === "state" ? { valid_at: "2026-05-01" } : {}),
    } as never);
    for (const x of r.rows) out[`${kind} ${x.entity ?? x.row}`] = x.values;
  }
  return out;
}

async function schema(store: TenantStore, now: () => string, base: number | null) {
  const text = (name: string, more: object = {}) => ({
    name,
    type: "text",
    description: name,
    ...more,
  });
  const r: Any = await schemaDraft(store, contextOf(now()), {
    document: {
      slot: "home",
      base_version: base,
      timezone: "UTC",
      tables: KINDS.map((kind) => ({
        name: `plans_${kind}`,
        kind: "base",
        description: "plans",
        time: TIME[kind],
        fields: [
          ...(kind === "event"
            ? [{ name: "on", type: "date", required: true, description: "the day" }]
            : []),
          text("x", { required: true }),
          text("y"),
          ...(base === null ? [] : [text("z", { required: true, backfill: { const: "c0" } })]),
        ],
      })),
    },
  } as never);
  if (r.item !== undefined && r.item !== null)
    await resolve(store, contextOf(now()), {
      id: r.item.id,
      decision: "confirm",
      item_ver: r.item.item_ver,
    } as never);
}

/** Writes the rows; `before` is what the tables show before the insertions are undone. */
export async function writeRows(store: TenantStore, now: () => string) {
  await createTenant(store, contextOf(now()));
  await schema(store, now, null);
  const day = (kind: Kind, d: string) => (kind === "event" ? { on: d } : {});
  const from = (kind: Kind, d: string) => (kind === "state" ? { valid_from: d } : {});
  const made: { kind: Kind; on: Row["on"]; ver: string }[] = [];
  for (const kind of KINDS)
    for (const x of ["one", "two"]) {
      const op = (
        await send(store, now, 1, kind, {
          intent: "insert",
          ...from(kind, "2026-01-04"),
          set: { x, y: `${x} more`, ...day(kind, "2026-01-04") },
        })
      ).ops[0];
      made.push({
        kind,
        on: kind === "state" ? { entity: op.target.entity } : { row: op.target.row },
        ver: op.ver,
      });
    }
  await schema(store, now, 1);
  const again = new Map<string, number>();
  for (const [i, m] of made.entries()) {
    if (i % 2 === 0) continue;
    const op = (
      await send(store, now, 2, m.kind, {
        ...m.on,
        ver: m.ver,
        intent: m.kind === "state" ? "update" : "correct",
        ...from(m.kind, "2026-03-08"),
        set: { x: "three", y: "four", z: "five", ...day(m.kind, "2026-02-04") },
      })
    ).ops[0];
    again.set(m.ver, seqOf(op.ver));
  }
  const before = await shown(store, now);
  const rows: Row[] = [];
  for (const [i, m] of made.entries()) {
    const inserted = seqOf(m.ver);
    if (i % 2 === 1) {
      rows.push({ kind: m.kind, on: m.on, inserted, again: again.get(m.ver) as number });
      continue;
    }
    const op = (await send(store, now, 2, m.kind, { ...m.on, revert: { undo: inserted } })).ops[0];
    rows.push({ kind: m.kind, on: m.on, inserted, undone: seqOf(op.ver) });
  }
  return { rows, before, after: await shown(store, now) };
}
