// The entries deletions carried out before 0.5.0 left behind (#1113; decision record
// residue-in-item-entries-from-carried-out-deletions.md): a log written the way earlier releases
// wrote it (proposal entries with their own item as their only dep, a plan that did not list them)
// is reported as owed where the entry's original was cleared and as inconsistent where that cannot
// be read from the log; a log this version writes reports nothing. Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  logVerify,
  previewDeletion,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  entriesLeftBehind,
  oldPlanForTests,
  proposalOwnDepsOnlyForTests,
} from "@fluxvita/saveslot-kernel/testing";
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

const left = () => s.store.read((tx) => entriesLeftBehind(tx));
const old = (on: boolean) => {
  proposalOwnDepsOnlyForTests(on);
  oldPlanForTests(on);
};

for (const cancelled of [true, false])
  for (const then of ["pending", "executed"] as const)
    for (const earlier of [true, false])
      it(
        `${earlier ? "written as before 0.5.0" : "written by this version"}, ${cancelled ? "a cancellation while D1 was pending" : "no cancellation"}, D1 ${then}: ${earlier ? (then === "executed" ? "the entry holding Q's value is owed, attributed to a carried-out deletion" : "the entry holding Q's value is inconsistent") : "nothing is reported"}`,
        async () => {
          old(earlier);
          let dir = "";
          let d1: Any;
          let d2: Any;
          try {
            const b = await build(cancelled);
            dir = b.dir;
            d1 = b.d1;
            d2 = b.d2;
            await b.execute(b.d2.deletion.id);
            if (then === "executed") await b.execute(b.d1.deletion.id);
          } finally {
            old(false);
          }
          const holding = await readable("qval");
          const r = await left();
          // log.verify gives the same, apart from its problems.
          expect((await logVerify(s.store, ctx())).left_in_entries).toEqual(r);
          if (!earlier) {
            expect(holding).toEqual([]);
            expect(r).toEqual({ owed: [], inconsistent: [] });
          } else {
            const at = (xs: readonly Any[]) => xs.map((x) => `${Number(x.seq)} ${x.path}`);
            expect(holding.length).toBeGreaterThan(0);
            if (then === "executed") {
              expect(at(r.owed)).toEqual(holding);
              expect(r.inconsistent).toEqual([]);
              for (const x of r.owed)
                expect([d1.deletion.id, d2.deletion.id]).toContain(x.deletion);
            } else {
              expect(at(r.inconsistent)).toEqual(holding);
              expect(r.owed).toEqual([]);
            }
            for (const x of [...r.owed, ...r.inconsistent]) expect(x.item).toMatch(/^pi_/);
          }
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

for (const earlier of [true, false])
  it(
    `${earlier ? "written as before 0.5.0" : "written by this version"}, a cleared restatement naming the row after the entry's statements: ${earlier ? "unknowable, so inconsistent, never owed" : "nothing is reported"}`,
    async () => {
      // D0 deletes src-two and stays pending; D1 deletes src-four and is cancelled; D2 deletes
      // src-three and is carried out. The entries giving `four` on [11-15, 11-20) still match their
      // item's own blocks, but D2 cleared restatements of the row after them, which may have been
      // the item's: the log cannot tell, so they are reported as inconsistent.
      old(earlier);
      let dir = "";
      try {
        const b = await buildSpan();
        dir = b.dir;
        await b.del("src-two");
        const d1: Any = await b.del("src-four");
        await b.cancel(d1.deletion.id);
        const d2: Any = await b.del("src-three");
        await b.execute(d2.deletion.id);
      } finally {
        old(false);
      }
      const r = await left();
      if (!earlier) {
        expect(r).toEqual({ owed: [], inconsistent: [] });
      } else {
        expect(r.owed).toEqual([]);
        const holding = await s.store.read(async (tx) =>
          (
            await tx.query(
              `SELECT seq, path FROM log_content WHERE removed_by IS NULL AND path ~ '^proposed/[0-9]+$' AND body LIKE '%"four"%'
                 AND (SELECT count(*) FROM block_deps d WHERE d.seq = log_content.seq AND d.path = log_content.path) = 1
               ORDER BY seq, path`,
            )
          ).rows.map((x: Any) => `${Number(x.seq)} ${x.path}`),
        );
        expect(holding.length).toBeGreaterThan(0);
        // The entries the deletion refreshes gave; the one the item's creation gave precedes every
        // deletion event and is kept.
        const reported = r.inconsistent.map((x) => `${Number(x.seq)} ${x.path}`);
        expect(reported.length).toBeGreaterThan(0);
        expect(holding).toEqual(expect.arrayContaining(reported));
        // The item's creation gave the first one, before any deletion event: kept.
        expect(reported).not.toContain(holding[0]);
      }
      rmSync(dir, { recursive: true, force: true });
    },
    T,
  );

it("a failure working the entries out fails that part of log.verify only", async () => {
  await createTenant(s.store, ctx());
  // A proposal entry whose body cannot be read, and a tombstone, written straight into the log.
  await s.store.write(async (tx: Any) => {
    for (const [seq, type] of [
      [9000, "deletion.executed"],
      [9001, "item.refreshed"],
    ] as const)
      await tx.query(
        "INSERT INTO log_events (seq, header, header_hash_text, type, actor, at, op, slot) VALUES ($1, '{}', 'x', $2, 'system', '2026-11-01T00:00:00.000Z', $1, 'sl')",
        [seq, type],
      );
    await tx.query(
      "INSERT INTO log_content (seq, path, body, checksum_text) VALUES (9001, 'proposed/0', '{', 'x')",
    );
    await tx.query(
      "INSERT INTO block_deps (seq, path, n, dep_event, dep_field, dep_k, dep_kind) VALUES (9001, 'proposed/0', 0, 1, 'f1', 0, 'deps')",
    );
  });
  const r = await logVerify(s.store, ctx());
  expect(r.left_in_entries).toEqual({ failed: true });
  expect(typeof r.removed).toBe("number");
});
