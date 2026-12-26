// A deletion on a row written before optional fields were added to its table (03-data-model/
// 03-deletion.md «The version table when a deletion is executed», a retired table; 07-scope-v1 «7. Deletion»): it goes ahead and gives what it gives where the table had the
// fields from the start, on each kind of table, with an open conflict and with a write awaiting
// confirmation; carried out, nothing of it is left in a retired table, and what was recorded before
// it can still be read as of then. Fictional IDs and values.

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
  exportLog,
  history,
  previewDeletion,
  query,
  readTail,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 180_000;
const TENANT = `tn_${"4".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
const C = `ci_${"5".repeat(26)}`;
let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let second = 0;
let n = 0;
const ctx = (actor = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++second * 1000).toISOString(),
    confirmation: null,
  });
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-added-field-anchor-"));
  s = await openReusable("saveslot-added-field-");
  scratch = await openReusable("saveslot-added-field-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

const rowsOf = async (sql: string, p: readonly unknown[] = []): Promise<Any[]> => [
  ...(await s.store.read((tx) => tx.query(sql, p as never))).rows,
];
const tail = () => s.store.read(async (tx) => Number((await readTail(tx))?.seq ?? 0));

const KINDS = {
  state: { time: { type: "state", granularity: "date" }, day: "valid_from" },
  event: { time: { type: "event", field: "on" }, day: "on" },
  none: { time: { type: "none" }, day: undefined },
} as const;
type Kind = keyof typeof KINDS;
const NOTE = { name: "note", type: "text", description: "a note" };
const MORE = { name: "more", type: "text", description: "more" };
const doc = (kind: Kind, base: number | null, extra: readonly object[]) =>
  ({
    document: {
      slot: "home",
      base_version: base,
      timezone: "UTC",
      tables: [
        {
          name: "plans",
          kind: "base",
          description: "plans",
          time: KINDS[kind].time,
          fields: [
            { name: "title", type: "text", required: true, description: "title" },
            ...(kind === "event"
              ? [{ name: "on", type: "date", required: true, description: "the day" }]
              : []),
            ...extra,
          ],
        },
      ],
    },
  }) as never;
let sv = 1;
/** Adds a field, where the table has not had it from the start. */
async function add(kind: Kind, extra: readonly object[]) {
  const r: Any = await schemaDraft(s.store, ctx(), doc(kind, sv, extra));
  if (r.item !== undefined && r.item !== null)
    await resolve(s.store, ctx(), {
      id: r.item.id,
      decision: "confirm",
      item_ver: r.item.item_ver,
    } as never);
  const [v] = await rowsOf("SELECT sv FROM schema_versions WHERE state = 'current'");
  expect(Number(v.sv)).toBe(++sv);
}
async function said(actor: string, words: string, op: Record<string, unknown>): Promise<Any> {
  return write(s.store, ctx(actor), {
    sv,
    evidence: [{ kind: "user_message", text: `${words}-WORDS` }],
    idempotency_key: `k-${++n}`,
    ops: [{ table: "plans", ...op }],
  } as never);
}
async function confirm(words: string): Promise<string> {
  const [x] = await rowsOf(
    `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%${words}-WORDS%`],
  );
  const { binding } = await previewDeletion(s.store, { sources: [x.source_id] } as never);
  return (await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` })).deletion
    .id;
}
const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx() as never, { id, request: { content: "cancel" } });
const carryOut = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });

/** Set by `start`: the row or entity, as an op names it. */
let on: Record<string, string>;
type Shape = "plain" | "conflict" | "awaiting";
/**
 * W1 title ONE; W2 title TWO, later; then by shape: W3 on W1's version, a candidate, or on a state
 * table a write over the start of another's, awaiting confirmation. `late`: the note's field is
 * added now, not from the start; `after`: W4 writes a note.
 */
async function start(kind: Kind, shape: Shape, late: boolean) {
  await s.reset();
  second = 0;
  sv = 1;
  anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A, B, C]);
  await schemaDraft(s.store, ctx(), doc(kind, null, late ? [] : [NOTE]));
  const set = (title: string, d?: string) => ({
    title,
    ...(kind === "event" && d !== undefined ? { on: d } : {}),
  });
  const from = (d: string) => (kind === "state" ? { valid_from: d } : {});
  const w1 = (
    await said(A, "W1", { intent: "insert", ...from("2026-01-04"), set: set("ONEQ", "2026-01-04") })
  ).ops[0];
  on = kind === "state" ? { entity: w1.target.entity } : { row: w1.target.row };
  const next = {
    ...on,
    intent: kind === "state" ? "update" : "correct",
    acknowledge: ["overwrite"],
  };
  const w2 = (
    await said(A, "W2", { ...next, ver: w1.ver, ...from("2026-03-08"), set: set("TWOQ") })
  ).ops[0];
  if (shape === "conflict") {
    const { acknowledge: _, ...stale } = next;
    const r = await said(B, "W3", {
      ...stale,
      ver: w1.ver,
      ...from("2026-03-08"),
      set: set("THREEQ"),
    });
    expect(r.pending).toHaveLength(1);
  }
  if (shape === "awaiting") {
    const { acknowledge: _, ...p } = next;
    const r = await said(C, "W3", {
      ...p,
      ver: w2.ver,
      valid_from: "2026-02-10",
      valid_to: "2026-05-20",
      set: set("THREEQ"),
    });
    expect(r.pending?.[0]?.reason).toBe("overwrites_change_point");
  }
  const before = await tail();
  if (late) await add(kind, [NOTE]);
  return { before, w1: Number(String(w1.ver).slice(1).split(".")[0]) };
}
const writeNote = async (kind: Kind) => {
  const [r] = await read(true);
  return said(A, "W4", {
    ...on,
    intent: kind === "state" ? "update" : "correct",
    ver: r.ver,
    ...(kind === "state" ? { valid_from: "2026-07-07" } : {}),
    set: { note: "FOURQ" },
    acknowledge: ["overwrite"],
  });
};
/** The rows as read, without versions and IDs, which a switch in between moves. */
async function read(raw = false): Promise<Any[]> {
  const isState =
    (
      await rowsOf(
        "SELECT 1 AS x FROM information_schema.columns WHERE table_name LIKE 't\\_t1\\_v%' AND column_name = 'entity_id' LIMIT 1",
      )
    ).length > 0;
  const r: Any = await query(s.store, ctx(), {
    table: "plans",
    ...(isState ? { valid_during: ["2025-01-01", null] } : {}),
  } as never);
  if (raw) return r.rows;
  return r.rows.map((x: Any) => {
    const { ver: _v, entity: _e, row: _r, ...rest } = x;
    return JSON.parse(JSON.stringify(rest).replace(/\bpi_\w+/g, "pi"));
  });
}
/** Each stretch's days and values: a cancellation is the row's last change, so not by whom. */
const values = (rows: readonly Any[]) =>
  rows.map((x) => ({ from: x.valid_from, to: x.valid_to, ...x.values }));
const items = () =>
  rowsOf(
    "SELECT state, count(*)::int AS n FROM pending_items WHERE target_row IS NOT NULL GROUP BY state ORDER BY state",
  );
const sound = async () => {
  await scratch.reset();
  return (await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches;
};
/** Where `text` still is: a table of the store, or an export. */
async function left(text: string): Promise<string[]> {
  const out: string[] = [];
  for (const { t } of await rowsOf(
    "SELECT tablename AS t FROM pg_tables WHERE schemaname = current_schema()",
  )) {
    const [c] = await rowsOf(
      `SELECT count(*)::int AS n FROM "${t}" x WHERE to_jsonb(x)::text LIKE $1`,
      [`%${text}%`],
    );
    if (c.n > 0) out.push(t);
  }
  await exportLog(s.store, ctx(), {}, async (l) => {
    if (l.includes(text)) out.push("export");
  });
  return out;
}
const asOf = async (at: number): Promise<Any> =>
  history(s.store, ctx(), { table: "plans", ...on, mode: "as_of", as_of: at } as never);

const CASES = (["state", "event", "none"] as const).flatMap((kind) =>
  (["plain", "conflict", "awaiting"] as const)
    .filter((shape) => shape !== "awaiting" || kind === "state")
    .flatMap((shape) =>
      (shape === "plain" ? ["W1", "W2"] : ["W1", "W2", "W3"]).map((w) => [kind, shape, w] as const),
    ),
);
const TEXT: Record<string, string> = { W1: "ONEQ", W2: "TWOQ", W3: "THREEQ" };

describe.each(CASES)("%s table, %s, %s deleted", (kind, shape, words) => {
  it(
    "as where the field was there from the start: confirmed, cancelled, carried out",
    async () => {
      const run = async (late: boolean) => {
        await start(kind, shape, late);
        const had = await read();
        let id = await confirm(words);
        const confirmed = [await read(), await items()];
        if (late) expect(await sound()).toEqual([]);
        await cancel(id);
        expect(values(await read())).toEqual(values(had));
        expect(await sound()).toEqual([]);
        await start(kind, shape, late);
        id = await confirm(words);
        await carryOut(id);
        expect(await left(TEXT[words] as string)).toEqual([]);
        expect(await sound()).toEqual([]);
        return [had, ...confirmed, await read(), await items()];
      };
      expect(await run(true)).toEqual(await run(false));
    },
    T,
  );
});

describe.each(["state", "event", "none"] as const)("%s table", (kind) => {
  it(
    "the row written to again after the switch, a second field added, then deleted",
    async () => {
      for (const words of ["W1", "W2"]) {
        await start(kind, "plain", true);
        await writeNote(kind);
        await add(kind, [NOTE, MORE]);
        await carryOut(await confirm(words));
        expect(await left(TEXT[words] as string)).toEqual([]);
        expect(await sound()).toEqual([]);
      }
    },
    T,
  );

  it(
    "the field added in the grace period: cancelled, and carried out",
    async () => {
      await start(kind, "plain", false);
      const had = await read();
      await cancelAfter(kind);
      const now = values(await read()).map(({ more, ...x }: Any) => {
        expect(more).toBeNull();
        return x;
      });
      expect(now).toEqual(values(had));
      expect(await sound()).toEqual([]);
      await start(kind, "plain", false);
      const id = await confirm("W2");
      await add(kind, [NOTE, MORE]);
      await carryOut(id);
      expect(await left("TWOQ")).toEqual([]);
      expect(await sound()).toEqual([]);
    },
    T,
  );

  it(
    "two deletions, one cancelled, the other carried out",
    async () => {
      await start(kind, "plain", true);
      const first = await confirm("W1");
      const second_ = await confirm("W2");
      await cancel(first);
      await carryOut(second_);
      expect(await left("TWOQ")).toEqual([]);
      expect(await sound()).toEqual([]);
    },
    T,
  );

  it(
    "as of a moment before the switch: withheld once confirmed; before the deleted write, still read",
    async () => {
      const { before, w1 } = await start(kind, "plain", true);
      expect(JSON.stringify(await asOf(before))).toContain("TWOQ");
      const id = await confirm("W2");
      expect(JSON.stringify(await asOf(before))).not.toContain("TWOQ");
      expect(JSON.stringify(await asOf(w1))).toContain("ONEQ");
      await carryOut(id);
      const then = await asOf(before);
      expect(JSON.stringify(then)).not.toContain("TWOQ");
      expect(JSON.stringify(then)).toContain("partially_deleted");
      expect(JSON.stringify(await asOf(w1))).toContain("ONEQ");
    },
    T,
  );
});

async function cancelAfter(kind: Kind) {
  const id = await confirm("W2");
  await add(kind, [NOTE, MORE]);
  await cancel(id);
}
