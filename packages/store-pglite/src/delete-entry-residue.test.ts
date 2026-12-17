// An awaiting item's entries hold no deleted content once a deletion is carried out: a proposal's
// value and interval ends rest on the contributions they come from (09-event-format §5.8 `deps`),
// and a deletion lists an entry whose item rests on what it takes away (09 §3.5 rule 1), also where
// an earlier version wrote the entry with the proposal's own item as its only dep. Fictional names
// and values.

import { mkdtempSync, rmSync } from "node:fs";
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
import { proposalOwnDepsOnlyForTests } from "@fluxvita/saveslot-kernel/testing";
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
