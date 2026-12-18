// An awaiting item's entries hold no deleted content once a deletion is carried out: a proposal's
// value and interval ends rest on the contributions they come from (09-event-format §5.8 `deps`),
// and a deletion lists an entry whose item rests on what it takes away (09 §3.5 rule 1), also where
// an earlier version wrote the entry with the proposal's own item as its only dep. Fictional names
// and values.

import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { oldPlanForTests_, proposalOwnDepsOnlyForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 180_000;
const TENANT = `tn_${"6".repeat(26)}`;
let s: ReusableStore;
let scratch: ReusableStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-entry-residue-");
  scratch = await openReusable("saveslot-entry-residue-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
});

/** Readable blocks whose body holds `text`, as `<seq> <path>`. */
const readable = (text: string) =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        "SELECT seq, path FROM log_content WHERE removed_by IS NULL AND body LIKE $1 ORDER BY seq, path",
        [`%${text}%`],
      )
    ).rows.map((x: Any) => `${Number(x.seq)} ${x.path}`),
  );

/**
 * Q gives qval from 10-01, P pval from 10-10, Y yval on [10-20, 10-25); an undo of Y is left
 * awaiting, its proposal writing P's value back. D1 deletes P's source and stays pending: the
 * proposal now writes Q's value back. With `cancelled`, D0 deletes Q's source and is cancelled while
 * D1 is pending. D2 then deletes Q's source.
 */
async function build(cancelled: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-entry-residue-anchor-"));
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "the budget over time",
          time: { type: "state", granularity: "date" },
          fields: [{ name: "f2", type: "text", description: "f2" }],
        },
      ],
    },
  });
  let k = 0;
  const say = (op: Any, text: string): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      idempotency_key: `k${++k}`,
      evidence: [{ kind: "user_message", text }],
      ops: [op],
    });
  const q = await say(
    {
      intent: "insert",
      table: "budget",
      valid_from: "2026-10-01",
      valid_to: "open",
      set: { f2: "qval" },
    },
    "Q from october",
  );
  const entity = q.ops[0].target.entity as string;
  let ver = q.ops[0].ver as string;
  const update = async (set: object, from: string, to: string, text: string) => {
    const r = await say(
      { intent: "update", table: "budget", entity, ver, valid_from: from, valid_to: to, set },
      text,
    );
    ver = r.ops[0].ver;
    return r;
  };
  await update({ f2: "pval" }, "2026-10-10", "open", "P from the tenth");
  const y = await update({ f2: "yval" }, "2026-10-20", "2026-10-25", "Y for five days");
  const undo = await say(
    { intent: "update", table: "budget", entity, ver, revert: { undo: y.seq } },
    "not Y after all",
  );
  const sourceOf = async (text: string) =>
    (
      (
        await s.store.read((tx) =>
          tx.query(
            "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
            [`%${text}%`],
          ),
        )
      ).rows[0] as Any
    ).source_id as string;
  let h = 0;
  const del = async (...texts: string[]): Promise<Any> => {
    const sources = await Promise.all(texts.map(sourceOf));
    const { binding } = (await previewDeletion(s.store, { sources })) as Any;
    return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++h}` });
  };
  const cancel = (id: string) =>
    resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor } as never);
  const d1: Any = await del("P from the tenth");
  if (cancelled) {
    const d0: Any = await del("Q from october");
    await cancel(d0.deletion.id);
  }
  const d2: Any = await del("Q from october");
  const execute = (id: string) =>
    executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id,
      now: "2026-11-30T09:00:00.000Z" as never,
    });
  return { dir, undo, d1, d2, cancel, execute };
}

for (const cancelled of [true, false])
  for (const then of ["pending", "cancelled", "executed"] as const)
    it(
      `${cancelled ? "a cancellation while D1 was pending" : "no cancellation"}, D1 ${then}: once D2 is carried out, no entry holds Q's value`,
      async () => {
        const { dir, undo, d1, d2, cancel, execute } = await build(cancelled);
        // The undo is awaiting, and D1's refresh gave its proposal Q's value.
        expect(undo.ops[0].fields?.f2?.result ?? undo.ops[0].result ?? null).not.toBe("applied");
        expect((await readable("qval")).some((b) => / proposed\/\d+$/.test(b))).toBe(true);
        if (then === "cancelled") await cancel(d1.deletion.id);
        await execute(d2.deletion.id);
        if (then === "executed") await execute(d1.deletion.id);
        expect(await readable("qval")).toEqual([]);
        await scratch.reset();
        expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
          [],
        );
        rmSync(dir, { recursive: true, force: true });
      },
      T,
    );

/**
 * f2: one from 10-01, two from 11-01 (src-two), four from 11-15 (src-four), three from 10-15 to the
 * next change, eight from 10-05 to the next change; yval on [10-20, 11-20), then an undo of it left
 * awaiting: its write-back spans stretches cut at 11-01 and 11-15. Gives the deletion steps' helpers.
 */
async function buildSpan() {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-entry-residue-anchor-"));
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "the budget over time",
          time: { type: "state", granularity: "date" },
          fields: [{ name: "f2", type: "text", description: "f2" }],
        },
      ],
    },
  });
  let k = 0;
  const say = (op: Any, text: string): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      idempotency_key: `k${++k}`,
      evidence: [{ kind: "user_message", text }],
      ops: [op],
    });
  const first = await say(
    {
      intent: "insert",
      table: "budget",
      valid_from: "2026-10-01",
      valid_to: "open",
      set: { f2: "one" },
    },
    "src-one",
  );
  const entity = first.ops[0].target.entity as string;
  let ver = first.ops[0].ver as string;
  const update = async (f2: string, from: string, to: string, text: string, more = {}) => {
    const r = await say(
      {
        intent: "update",
        table: "budget",
        entity,
        ver,
        valid_from: from,
        valid_to: to,
        set: { f2 },
        ...more,
      },
      text,
    );
    ver = r.ops[0].ver;
    return r;
  };
  await update("two", "2026-11-01", "open", "src-two");
  await update("four", "2026-11-15", "open", "src-four");
  await update("three", "2026-10-15", "next_change", "src-three");
  await update("eight", "2026-10-05", "next_change", "src-eight");
  const y = await update("yval", "2026-10-20", "2026-11-20", "src-y", {
    acknowledge: ["overwrite"],
  });
  const undo = await say(
    { intent: "update", table: "budget", entity, ver, revert: { undo: y.seq } },
    "src-u",
  );
  const sourceOf = async (text: string) =>
    (
      (
        await s.store.read((tx) =>
          tx.query(
            "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
            [`%${text}%`],
          ),
        )
      ).rows[0] as Any
    ).source_id as string;
  let h = 0;
  const del = async (text: string): Promise<Any> => {
    const { binding } = (await previewDeletion(s.store, {
      sources: [await sourceOf(text)],
    })) as Any;
    return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++h}` });
  };
  const cancel = (id: string) =>
    resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor } as never);
  const execute = (id: string) =>
    executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id,
      now: "2026-11-30T09:00:00.000Z" as never,
    });
  return { dir, undo, del, cancel, execute };
}

for (const shape of ["redelete", "pending-only"] as const)
  it(
    `an undo whose write-back spans stretches, awaiting (${shape}): once src-four's deletion is carried out, no block holds four or its start`,
    async () => {
      const { dir, undo, del, cancel, execute } = await buildSpan();
      expect(undo.ops[0].fields?.f2?.result ?? null).not.toBe("applied");
      await del("src-two");
      const d1: Any = await del("src-four");
      // While the undo is awaiting, a proposal entry ends at src-four's start.
      expect((await readable("2026-11-15")).some((b) => / proposed\/\d+$/.test(b))).toBe(true);
      let last = d1;
      if (shape === "redelete") {
        await cancel(d1.deletion.id);
        last = await del("src-four");
      }
      await execute(last.deletion.id);
      expect({ start: await readable("2026-11-15"), value: await readable('"four"') }).toEqual({
        start: [],
        value: [],
      });
      await scratch.reset();
      expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
        [],
      );
      rmSync(dir, { recursive: true, force: true });
    },
    T,
  );

/**
 * Entries an older version wrote (a proposal's own item as its only dep), given under a deletion D0
 * that is then cancelled; D1, written by this version, deletes what such an entry holds and is
 * carried out. The entry rests on D1's contribution only by the block D0's cancelled restatement
 * gave its item: no block given now says so. `marker` is what the entry holds that D1 deletes.
 */
const OLD_CANCELLED = [
  { name: "carry", writes: "carry", d0: "P from the tenth", d1: "Q from october", marker: "qval" },
  { name: "span end", writes: "span", d0: "src-two", d1: "src-four", marker: "2026-11-15" },
  { name: "span three", writes: "span", d0: "src-three", d1: "src-eight", marker: '"eight"' },
] as const;

for (const c of OLD_CANCELLED)
  it(
    `old entries given under a deletion later cancelled (${c.name}): once D1 is carried out, no entry holds what it deleted`,
    async () => {
      proposalOwnDepsOnlyForTests(true);
      let built: Awaited<ReturnType<typeof buildSpan>>;
      try {
        built = c.writes === "span" ? await buildSpan() : await buildCarry();
        const d0: Any = await built.del(c.d0);
        expect((await readable(c.marker)).some((b) => / proposed\/\d+$/.test(b))).toBe(true);
        await built.cancel(d0.deletion.id);
      } finally {
        proposalOwnDepsOnlyForTests(false);
      }
      const d1: Any = await built.del(c.d1);
      await built.execute(d1.deletion.id);
      expect(await readable(c.marker)).toEqual([]);
      await scratch.reset();
      expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
        [],
      );
      rmSync(built.dir, { recursive: true, force: true });
    },
    T,
  );

/** The carry history of `build` (Q, P, Y and an undo of Y awaiting), with no deletion yet. */
async function buildCarry() {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-entry-residue-anchor-"));
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "the budget over time",
          time: { type: "state", granularity: "date" },
          fields: [{ name: "f2", type: "text", description: "f2" }],
        },
      ],
    },
  });
  let k = 0;
  const say = (op: Any, text: string): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      idempotency_key: `k${++k}`,
      evidence: [{ kind: "user_message", text }],
      ops: [op],
    });
  const q = await say(
    {
      intent: "insert",
      table: "budget",
      valid_from: "2026-10-01",
      valid_to: "open",
      set: { f2: "qval" },
    },
    "Q from october",
  );
  const entity = q.ops[0].target.entity as string;
  let ver = q.ops[0].ver as string;
  const update = async (f2: string, from: string, to: string, text: string) => {
    const r = await say(
      {
        intent: "update",
        table: "budget",
        entity,
        ver,
        valid_from: from,
        valid_to: to,
        set: { f2 },
      },
      text,
    );
    ver = r.ops[0].ver;
    return r;
  };
  await update("pval", "2026-10-10", "open", "P from the tenth");
  const y = await update("yval", "2026-10-20", "2026-10-25", "Y for five days");
  const undo = await say(
    { intent: "update", table: "budget", entity, ver, revert: { undo: y.seq } },
    "not Y after all",
  );
  const sourceOf = async (text: string) =>
    (
      (
        await s.store.read((tx) =>
          tx.query(
            "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1",
            [`%${text}%`],
          ),
        )
      ).rows[0] as Any
    ).source_id as string;
  let h = 0;
  const del = async (text: string): Promise<Any> => {
    const { binding } = (await previewDeletion(s.store, {
      sources: [await sourceOf(text)],
    })) as Any;
    return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++h}` });
  };
  const cancel = (id: string) =>
    resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor } as never);
  const execute = (id: string) =>
    executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id,
      now: "2026-11-30T09:00:00.000Z" as never,
    });
  return { dir, undo, del, cancel, execute };
}

// ---- Prototype: which criterion, from what is left after execution, finds the residue ----
const OUT = "/tmp/zz-residue-probe.jsonl";
const NEW = process.env.PROBE_NEW === "1";
const old = (on: boolean) => {
  proposalOwnDepsOnlyForTests(on && !NEW);
  oldPlanForTests_(on && !NEW);
};
async function judge(name: string, markers: string[]) {
  const q = (sql: string, p: unknown[] = []) =>
    s.store.read(async (tx) => (await tx.query(sql, p as never)).rows as Any[]);
  // Old-format proposal blocks still readable: one dep only.
  const props = await q(
    `SELECT c.seq, c.path, c.body, e.type FROM log_content c JOIN log_events e ON e.seq = c.seq
     WHERE c.removed_by IS NULL AND c.path ~ '^proposed/[0-9]+$'
       AND (SELECT count(*) FROM block_deps d WHERE d.seq = c.seq AND d.path = c.path) = 1`,
  );
  // Any readable proposal block holding a marker, whatever its deps (for the new-build run).
  const anyHit = (
    await q(
      `SELECT c.seq, c.path, c.body FROM log_content c
       WHERE c.removed_by IS NULL AND c.path ~ '^proposed/[0-9]+$'`,
    )
  ).filter((r) => markers.some((m) => (r.body ?? "").includes(m))).length;
  const itemOfEvent = new Map<number, string>();
  for (const r of await q(
    `SELECT c.seq, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
     WHERE c.path = 'target' AND e.type LIKE 'item.%'`,
  ))
    itemOfEvent.set(Number(r.seq), JSON.parse(r.body).item);
  const types = new Map<number, string>(
    (await q("SELECT seq, type FROM log_events ORDER BY seq")).map((r) => [Number(r.seq), r.type]),
  );
  const executed = await q(
    "SELECT id, confirmed_seq FROM deletions WHERE state = 'executed' ORDER BY confirmed_seq",
  );
  const key = (r: Any) => `${Number(r.seq)} ${r.path}`;
  const truth = props.filter((r) => markers.some((m) => (r.body ?? "").includes(m))).map(key);
  const c1 = new Set<string>();
  const c2 = new Set<string>();
  const c4 = new Set<string>();
  for (const x of executed) {
    const cs = Number(x.confirmed_seq);
    // C1: items refreshed or superseded in X's operation (item events right after the confirmation).
    const touched = new Set<string>();
    for (let t = cs + 1; types.get(t)?.startsWith("item.") === true; t++) {
      const it = itemOfEvent.get(t);
      if (it !== undefined) touched.add(it);
    }
    // C2: items one of whose blocks X's recorded positions list.
    const posRow = (
      await q("SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'", [cs])
    )[0];
    const positions: Any[] = posRow?.body ? JSON.parse(posRow.body) : [];
    const listed = new Set<string>();
    for (const p of positions) {
      const it = itemOfEvent.get(Number(p.seq));
      if (it !== undefined) listed.add(it);
    }
    // C4: item events in the same operation as a block X's positions list (right after that
    // event, item events only), and the listed item events themselves.
    const sameOp = new Set<number>();
    for (const p of positions) {
      const e = Number(p.seq);
      if (types.get(e)?.startsWith("item.") === true) sameOp.add(e);
      for (let t = e + 1; types.get(t)?.startsWith("item.") === true; t++) sameOp.add(t);
    }
    for (const r of props) if (Number(r.seq) < cs && sameOp.has(Number(r.seq))) c4.add(key(r));
    for (const r of props) {
      if (Number(r.seq) >= cs) continue;
      const it = itemOfEvent.get(Number(r.seq));
      if (it === undefined) continue;
      if (touched.has(it)) c1.add(key(r));
      if (listed.has(it)) c2.add(key(r));
    }
  }
  // C5: C4, and the block holds a value or an interval end no unremoved write block holds.
  const writeText = (
    await q(
      `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
       WHERE c.removed_by IS NULL AND c.body IS NOT NULL AND e.type LIKE 'write.%'`,
    )
  )
    .map((r) => r.body as string)
    .join("\n");
  const c5 = new Set<string>();
  for (const r of props) {
    if (!c4.has(key(r))) continue;
    const b = JSON.parse(r.body);
    const parts = [JSON.stringify(b.value), b.valid?.from, b.valid?.to].filter(
      (x) => x !== undefined && x !== null,
    ) as string[];
    if (
      parts.some(
        (x) => !writeText.includes(typeof x === "string" && x.startsWith('"') ? x : String(x)),
      )
    )
      c5.add(key(r));
  }
  // C6: C4, and the block's value or an end is not explained by a live contribution of the same
  // field: the value by one with that typed value whose interval covers the block's start; an end
  // by a start or end of one.
  const live = await q(
    `SELECT b.event_seq, b.field_id, b.k, b.carried_event, b.carried_field, b.carried_k, b.valid_from, b.valid_to
     FROM base_sources b WHERE b.status IN ('applied') AND b.field_id <> 'existence'`,
  );
  const fieldBlock = async (e: number, f: string, k: number) =>
    (
      await q("SELECT body FROM log_content WHERE seq = $1 AND path = $2 AND removed_by IS NULL", [
        e,
        `fields/${f}/${k}`,
      ])
    )[0]?.body;
  const liveItems: {
    field: string;
    value: string | undefined;
    from: string | null;
    to: string | null;
  }[] = [];
  const seenItem = new Set<string>();
  for (const b of live) {
    const id = `${b.event_seq}/${b.field_id}/${b.k}`;
    if (seenItem.has(id)) continue;
    seenItem.add(id);
    const src =
      b.carried_event !== null
        ? await fieldBlock(Number(b.carried_event), b.carried_field, Number(b.carried_k))
        : await fieldBlock(Number(b.event_seq), b.field_id, Number(b.k));
    if (src === undefined) continue; // its write block is cleared: not live
    liveItems.push({
      field: b.field_id,
      value: JSON.stringify(JSON.parse(src).value),
      from: b.valid_from,
      to: b.valid_to,
    });
  }
  const covers = (x: { from: string | null; to: string | null }, t: string | undefined) =>
    t !== undefined && (x.from === null || x.from <= t) && (x.to === null || t < x.to);
  const c6 = new Set<string>();
  for (const r of props) {
    if (!c4.has(key(r))) continue;
    const b = JSON.parse(r.body);
    const same = liveItems.filter((x) => x.field === b.field);
    const valueOk = same.some(
      (x) =>
        x.value === JSON.stringify(b.value) &&
        (b.valid?.from === undefined || covers(x, b.valid.from)),
    );
    const endOk = (e: string | undefined) =>
      e === undefined || same.some((x) => x.from === e || x.to === e);
    if (!(valueOk && endOk(b.valid?.from) && endOk(b.valid?.to))) c6.add(key(r));
  }
  // C7: as C6, explained by any contribution whose write blocks are not removed (a pending
  // deletion's are not): value from its fields block, interval from its span block.
  const spans = await q(
    `SELECT c.seq, c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
     WHERE e.type = 'write.base' AND c.removed_by IS NULL AND c.body IS NOT NULL AND c.path ~ '^span/f[0-9]+/[0-9]+$'`,
  );
  const kept: {
    field: string;
    value: string | undefined;
    from: string | null;
    to: string | null;
  }[] = [];
  for (const sp of spans) {
    const [, f, k] = sp.path.split("/");
    const fb = await fieldBlock(Number(sp.seq), f, Number(k));
    if (fb === undefined) continue;
    const v = JSON.parse(fb);
    const iv = JSON.parse(sp.body);
    kept.push({
      field: f,
      value: JSON.stringify(v.value),
      from: iv.from ?? iv.valid?.from ?? null,
      to: iv.to ?? iv.valid?.to ?? null,
    });
  }
  const c7 = new Set<string>();
  const c7why: Record<string, string> = {};
  for (const r of props) {
    if (!c4.has(key(r))) continue;
    const b = JSON.parse(r.body);
    const same = kept.filter((x) => x.field === b.field);
    const valueOk = same.some(
      (x) =>
        x.value === JSON.stringify(b.value) &&
        (b.valid?.from === undefined || covers(x, b.valid.from)),
    );
    const endOk = (e: string | undefined) =>
      e === undefined || same.some((x) => x.from === e || x.to === e);
    if (!(valueOk && endOk(b.valid?.from) && endOk(b.valid?.to))) {
      c7.add(key(r));
      c7why[key(r)] =
        `${valueOk ? "" : "value "}${endOk(b.valid?.from) ? "" : "from "}${endOk(b.valid?.to) ? "" : "to"}`;
    }
  }
  const all = props.map(key);
  const bodies = Object.fromEntries(
    props.filter((r) => c4.has(key(r))).map((r) => [key(r), r.body]),
  );
  appendFileSync(
    OUT,
    `${JSON.stringify({
      name,
      anyHit,
      oldProposals: all.length,
      truth,
      c7: [...c7],
      c7why,
      kept,
      c6: [...c6],
      c5: [...c5],
      c4: [...c4],
      c1: [...c1],
      c2: [...c2],
      bodies,
      ev: [...types]
        .filter(([q]) => q > 15)
        .map(([q, t]) => `${q}:${t}`)
        .join(" "),
    })}\n`,
  );
}

for (const cancelled of [true, false])
  for (const then of ["pending", "cancelled", "executed"] as const)
    it(
      `probe carry ${cancelled ? "cancel" : "nocancel"} D1 ${then}`,
      async () => {
        old(true);
        let dir = "";
        try {
          const b = await build(cancelled);
          dir = b.dir;
          if (then === "cancelled") await b.cancel(b.d1.deletion.id);
          await b.execute(b.d2.deletion.id);
          if (then === "executed") await b.execute(b.d1.deletion.id);
        } finally {
          old(false);
        }
        await judge(`carry ${cancelled ? "cancel" : "nocancel"} D1 ${then}`, ["qval"]);
        rmSync(dir, { recursive: true, force: true });
      },
      T,
    );

const SPANS = [
  {
    name: "span redelete",
    steps: [
      ["del", "src-two"],
      ["del", "src-four"],
      ["cancel", 1],
      ["del", "src-four"],
    ],
    exec: 2,
    markers: ['"four"', "2026-11-15"],
  },
  {
    name: "span pending-only",
    steps: [
      ["del", "src-two"],
      ["del", "src-four"],
    ],
    exec: 1,
    markers: ['"four"', "2026-11-15"],
  },
  {
    name: "span x",
    steps: [
      ["del", "src-two"],
      ["del", "src-four"],
      ["cancel", 1],
      ["del", "src-three"],
    ],
    exec: 2,
    markers: ['"three"', "2026-10-15"],
  },
  {
    name: "span two-after",
    steps: [
      ["del", "src-four"],
      ["del", "src-two"],
      ["cancel", 1],
      ["del", "src-two"],
    ],
    exec: 2,
    markers: ['"two"', "2026-11-01"],
  },
  {
    name: "span old-cancelled end",
    steps: [
      ["del", "src-two"],
      ["cancel", 0],
      ["del", "src-four"],
    ],
    exec: 1,
    markers: ['"four"', "2026-11-15"],
  },
  {
    name: "span old-cancelled three",
    steps: [
      ["del", "src-three"],
      ["cancel", 0],
      ["del", "src-eight"],
    ],
    exec: 1,
    markers: ['"eight"'],
  },
] as const;
for (const c of SPANS)
  it(
    `probe ${c.name}`,
    async () => {
      old(true);
      let dir = "";
      try {
        const b = await buildSpan();
        dir = b.dir;
        const ds: Any[] = [];
        for (const [k, v] of c.steps) {
          if (k === "del") ds.push(await b.del(v as string));
          else {
            await b.cancel(ds[v as number].deletion.id);
            ds.push(null);
          }
        }
        const live = ds.filter((d) => d !== null);
        await b.execute(live[live.length - 1].deletion.id);
      } finally {
        old(false);
      }
      await judge(c.name, [...c.markers]);
      rmSync(dir, { recursive: true, force: true });
    },
    T,
  );

it(
  "probe carry old-cancelled",
  async () => {
    old(true);
    let dir = "";
    try {
      const b = await buildCarry();
      dir = b.dir;
      const d0: Any = await b.del("P from the tenth");
      await b.cancel(d0.deletion.id);
      const d1: Any = await b.del("Q from october");
      await b.execute(d1.deletion.id);
    } finally {
      old(false);
    }
    await judge("carry old-cancelled", ["qval"]);
    rmSync(dir, { recursive: true, force: true });
  },
  T,
);

type W = { set: Record<string, unknown>; from: string; to: string; text: string; ack?: boolean };
async function buildFrom(writes: W[], undoText: string, extraFields: string[] = []) {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-entry-residue-anchor-"));
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "the budget over time",
          time: { type: "state", granularity: "date" },
          fields: ["f2", ...extraFields].map((name) => ({ name, type: "text", description: name })),
        },
      ],
    },
  });
  let k = 0;
  const say = (op: Any, text: string): Promise<Any> =>
    write(s.store, ctx(), {
      sv: 1,
      idempotency_key: `k${++k}`,
      evidence: [{ kind: "user_message", text }],
      ops: [op],
    });
  let entity = "";
  let ver = "";
  const seqOf = new Map<string, number>();
  for (const w of writes) {
    const to = w.to === "next" ? "next_change" : w.to;
    const r =
      entity === ""
        ? await say(
            { intent: "insert", table: "budget", valid_from: w.from, valid_to: to, set: w.set },
            w.text,
          )
        : await say(
            {
              intent: "update",
              table: "budget",
              entity,
              ver,
              valid_from: w.from,
              valid_to: to,
              set: w.set,
              ...(w.ack ? { acknowledge: ["overwrite"] } : {}),
            },
            w.text,
          );
    if (entity === "") entity = r.ops[0].target.entity;
    ver = r.ops[0].ver;
    seqOf.set(w.text, r.seq);
  }
  await say(
    { intent: "update", table: "budget", entity, ver, revert: { undo: seqOf.get(undoText) } },
    "the undo",
  );
  const sourceOf = async (text: string) =>
    (
      (
        await s.store.read((tx) =>
          tx.query(
            "SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND (c.body::jsonb ->> 'text') = $1",
            [text],
          ),
        )
      ).rows[0] as Any
    )?.source_id as string;
  let h = 0;
  const del = async (text: string): Promise<Any> => {
    const id = await sourceOf(text);
    if (id === undefined) throw new Error(`no source ${text}`);
    const { binding } = (await previewDeletion(s.store, { sources: [id] })) as Any;
    return confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++h}` });
  };
  const cancel = (id: string) =>
    resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor } as never);
  const execute = (id: string) =>
    executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id,
      now: "2026-11-30T09:00:00.000Z" as never,
    });
  return { dir, del, cancel, execute };
}

const SPANW = (fourFrom: string): W[] => [
  { set: { f2: "one" }, from: "2026-10-01", to: "open", text: "src-one" },
  { set: { f2: "two" }, from: "2026-11-01", to: "open", text: "src-two" },
  { set: { f2: "four" }, from: fourFrom, to: "open", text: "src-four" },
  { set: { f2: "three" }, from: "2026-10-15", to: "next", text: "src-three" },
  { set: { f2: "eight" }, from: "2026-10-05", to: "next", text: "src-eight" },
  { set: { f2: "yval" }, from: "2026-10-20", to: "2026-11-20", text: "src-y", ack: true },
];
const NEWH = [
  {
    name: "H1 same value",
    writes: [
      { set: { f2: "same" }, from: "2026-10-01", to: "open", text: "Q" },
      { set: { f2: "pval" }, from: "2026-10-10", to: "open", text: "P" },
      { set: { f2: "same" }, from: "2026-12-01", to: "open", text: "L", ack: true },
      { set: { f2: "yval" }, from: "2026-10-20", to: "2026-10-25", text: "Y" },
    ] as W[],
    undo: "Y",
    extra: [] as string[],
    steps: [
      ["del", "P"],
      ["del", "Q"],
    ],
    exec: [1],
    markers: ['"same"'],
  },
  {
    name: "H6 end on another field",
    writes: [
      ...SPANW("2026-11-15"),
      { set: { f3: "kk" }, from: "2026-11-15", to: "open", text: "src-kk" },
    ] as W[],
    undo: "src-y",
    extra: ["f3"],
    steps: [
      ["del", "src-two"],
      ["del", "src-four"],
    ],
    exec: [1],
    markers: ['"four"', "2026-11-15"],
  },
  {
    name: "H7 deleted start is today",
    writes: SPANW("2026-11-10"),
    undo: "src-y",
    extra: [] as string[],
    steps: [
      ["del", "src-two"],
      ["del", "src-four"],
    ],
    exec: [1],
    markers: ['"four"', "2026-11-10"],
  },
];
for (const c of NEWH)
  it(
    `probe ${c.name}`,
    async () => {
      old(true);
      let dir = "";
      try {
        const b = await buildFrom(c.writes, c.undo, c.extra);
        dir = b.dir;
        const ds: Any[] = [];
        for (const [k, v] of c.steps)
          ds.push(
            k === "del"
              ? await b.del(v as string)
              : (await b.cancel(ds[v as unknown as number].deletion.id), null),
          );
        for (const i of c.exec) await b.execute(ds[i].deletion.id);
      } finally {
        old(false);
      }
      await judge(c.name, [...c.markers]);
      rmSync(dir, { recursive: true, force: true });
    },
    T,
  );

for (const cancelled of [true, false])
  it(
    `probe H8 confirmed old, executed new (${cancelled ? "cancel" : "nocancel"})`,
    async () => {
      old(true);
      let b: Awaited<ReturnType<typeof build>>;
      try {
        b = await build(cancelled);
      } finally {
        old(false);
      }
      await b.execute(b.d2.deletion.id);
      await judge(`H8 confirmed old, executed new ${cancelled ? "cancel" : "nocancel"}`, ["qval"]);
      rmSync(b.dir, { recursive: true, force: true });
    },
    T,
  );
