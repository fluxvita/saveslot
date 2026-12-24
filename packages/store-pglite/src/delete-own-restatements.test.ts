// A deletion's list of positions holds what it deletes and what it restates on its own (09-event-format
// §3.5 rule 1), worked out against the row with no pending deletion. A cancellation made while
// another deletion was pending gave the row blocks with that deletion in effect; a later deletion
// on the row must not take them for its own restatements. Before, it did: its list held blocks of
// writes and deletion events it has nothing to do with, and carrying it out erased the row's
// history back to them, so reading the row as of a moment before the deleted write gave nothing.
// Fictional names and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  history,
  previewDeletion,
  query,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  evaluateLog,
  type LogEntry,
  type TableSchema,
  type ToParam,
  type WriteOp,
} from "@fluxvita/saveslot-reference";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 180_000;
const TENANT = `tn_${"5".repeat(26)}`;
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
  s = await openReusable("saveslot-own-restatements-");
  scratch = await openReusable("saveslot-own-restatements-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
});

type Shape = "plain" | "value" | "group" | "same_day" | "under";

/**
 * The history, on a state table with f2, f3 and f4 (f2 and f4 one field group in `group`):
 * f2 1 from 10-01; 2 from 11-01 (S2); 4 from 11-15 (S14); X, 3 from 10-15 to the next change;
 * L, 8 from 10-05 to the next change (its end X's start); in `value`, Y 9 on [10-20, 10-25)
 * undone, its write-back carrying X's value; f3 z from 10-03 (S40), in `same_day` from 10-01. D1 deletes S2 and stays
 * pending; D0 deletes S14 and is cancelled while D1 is pending; D2 deletes S40, which holds f3
 * alone. In `under`, the write of 2 cites two sources, and D2 deletes the second instead. Gives D2's
 * receipt, the operation of the write of f3, of L, and the entity.
 */
async function build(shape: Shape) {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-own-restatements-anchor-"));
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
          fields: [
            { name: "f2", type: "text", description: "f2" },
            { name: "f3", type: "text", description: "f3" },
            { name: "f4", type: "text", description: "f4" },
          ],
          ...(shape === "group" ? { together: [["f2", "f4"]] } : {}),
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
      set: shape === "group" ? { f2: "1", f4: "a" } : { f2: "1" },
    },
    "one from october",
  );
  const entity = first.ops[0].target.entity as string;
  let ver = first.ops[0].ver as string;
  const update = async (set: object, from: string, to: string, text: string, more = {}) => {
    const r = await say(
      {
        intent: "update",
        table: "budget",
        entity,
        ver,
        valid_from: from,
        valid_to: to,
        set,
        ...more,
      },
      text,
    );
    ver = r.ops[0].ver;
    return r;
  };
  if (shape === "under") {
    // Two sources for one write: D1 deletes the first, D2 the second.
    const r: Any = await write(s.store, ctx(), {
      sv: 1,
      idempotency_key: `k${++k}`,
      evidence: [
        { kind: "user_message", text: "two from november" },
        { kind: "user_message", text: "yes, two from november" },
      ],
      ops: [
        {
          intent: "update",
          table: "budget",
          entity,
          ver,
          valid_from: "2026-11-01",
          valid_to: "open",
          set: { f2: "2" },
        },
      ],
    } as never);
    ver = r.ops[0].ver;
  } else await update({ f2: "2" }, "2026-11-01", "open", "two from november");
  await update({ f2: "4" }, "2026-11-15", "open", "four from mid november");
  await update(
    shape === "group" ? { f2: "3", f4: "c" } : { f2: "3" },
    "2026-10-15",
    "next_change",
    "three from mid october",
  );
  const l = await update({ f2: "8" }, "2026-10-05", "next_change", "eight from the fifth");
  if (shape === "value") {
    const y = await update({ f2: "9" }, "2026-10-20", "2026-10-25", "nine for five days", {
      acknowledge: ["overwrite"],
    });
    const u = await say(
      { intent: "update", table: "budget", entity, ver, revert: { undo: y.seq } },
      "not nine after all",
    );
    ver = u.ops[0].ver;
  }
  const f3From = shape === "same_day" ? "2026-10-01" : "2026-10-03";
  const deleted = await update({ f3: "z" }, f3From, "open", "the zed note");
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
  const d1: Any = await del("two from november");
  const d0: Any = await del("four from mid november");
  await cancel(d0.deletion.id);
  const d2: Any = await del(shape === "under" ? "yes, two from november" : "the zed note");
  return {
    anchor,
    dir,
    entity,
    deletedOp: Number(deleted.seq),
    lOp: Number(l.seq),
    d1,
    d2,
    cancel,
  };
}

/** The entity as of every operation from the first one to `upTo` (excluded), row by row. */
async function asOfEach(entity: string, upTo: number) {
  const out: Record<number, unknown> = {};
  for (let at = 1; at < upTo; at++) {
    const r: Any = await history(s.store, ctx(), {
      table: "budget",
      entity,
      mode: "as_of",
      as_of: at,
    } as never).catch((e: Any) => ({ error: e.code }));
    out[at] = r.error ?? {
      partially_deleted: r.partially_deleted ?? false,
      rows: (r.rows ?? []).map((x: Any) => [x.valid_from ?? null, x.valid_to ?? null, x.values]),
    };
  }
  return out;
}

const DAYS = ["2026-10-03", "2026-10-07", "2026-10-17", "2026-10-22", "2026-11-05", "2026-11-20"];
const shown = async () => {
  const out: Record<string, unknown> = {};
  for (const day of DAYS)
    out[day] = (
      (await query(s.store, ctx(), { table: "budget", valid_at: day } as never)) as Any
    ).rows.map((x: Any) => x.values);
  return out;
};

for (const shape of ["plain", "value", "group", "same_day"] as const)
  it(
    `${shape}: the later deletion lists only the write it deletes, and carrying it out keeps the history before that write`,
    async () => {
      const { anchor, dir, entity, deletedOp, d1, d2, cancel } = await build(shape);
      // Its list of positions: the deleted write's blocks and its own, nothing else. In `same_day`
      // also the entity's gaps, in the three deletion events before: no field is required here, so
      // f3 decides where the entity exists as f2 does, and the deleted write begins on the day the
      // gap ends (09-event-format §3.5: every contribution with an end there, covered ones too).
      const { listed, ofDeleted, own } = await s.store.read(async (tx) => {
        const own = Number(
          (
            (
              await tx.query(
                "SELECT seq FROM log_events WHERE type = 'deletion.confirmed' ORDER BY seq DESC LIMIT 1",
              )
            ).rows[0] as Any
          ).seq,
        );
        const positions = JSON.parse(
          (
            (
              await tx.query("SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'", [
                own,
              ])
            ).rows[0] as Any
          ).body,
        ) as { seq: number; path: string }[];
        const ofDeleted = (
          await tx.query("SELECT seq FROM log_events WHERE COALESCE(op, seq) = $1", [deletedOp])
        ).rows.map((x: Any) => Number(x.seq));
        return { listed: positions, ofDeleted, own };
      });
      expect(
        listed.filter((p) => !ofDeleted.includes(p.seq) && p.seq !== own).map((p) => p.path),
      ).toEqual(shape === "same_day" ? Array(3).fill("results/0/existence") : []);
      expect(listed.some((p) => p.path.startsWith("fields/"))).toBe(true);
      // Cancelled first, the pending deletion; then the later one carried out. The history before
      // the deleted write reads as it did just before; the values now are as before.
      await cancel(d1.deletion.id);
      const before = await asOfEach(entity, deletedOp);
      const now = await shown();
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: d2.deletion.id,
        now: "2026-11-30T09:00:00.000Z" as never,
      });
      expect(await asOfEach(entity, deletedOp)).toEqual(before);
      expect(Object.values(before).some((x: Any) => (x.rows?.length ?? 0) > 0)).toBe(true);
      expect(await shown()).toEqual(now);
      await scratch.reset();
      expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
        [],
      );
      rmSync(dir, { recursive: true, force: true });
    },
    T,
  );

it(
  "under: a later deletion that restates X on its own lists what rests on X, L's span among it",
  async () => {
    // D2 deletes the write of 2 (its second source; D1 has its first): on its own it moves X's end
    // from 11-01 to 11-15, as the cancellation's blocks, made with D1 pending, already had it. Against
    // those blocks it would find nothing restated and list nothing resting on X; against the row with
    // no pending deletion it restates X and lists L's span, whose end X's start gives.
    const { dir, lOp } = await build("under");
    const { listed, ofL } = await s.store.read(async (tx) => {
      const own = Number(
        (
          (
            await tx.query(
              "SELECT seq FROM log_events WHERE type = 'deletion.confirmed' ORDER BY seq DESC LIMIT 1",
            )
          ).rows[0] as Any
        ).seq,
      );
      const listed = JSON.parse(
        (
          (
            await tx.query("SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'", [
              own,
            ])
          ).rows[0] as Any
        ).body,
      ) as { seq: number; path: string }[];
      const ofL = (
        await tx.query("SELECT seq FROM log_events WHERE COALESCE(op, seq) = $1", [lOp])
      ).rows.map((x: Any) => Number(x.seq));
      return { listed, ofL };
    });
    expect(listed.filter((p) => ofL.includes(p.seq) && p.path.startsWith("span/"))).toHaveLength(1);
    rmSync(dir, { recursive: true, force: true });
  },
  T,
);

it("the reference evaluator: the later deletion restates on its own only the write it deletes, the pending one more", () => {
  const schema: TableSchema = { kind: "state", required: ["f2"] };
  const to = (x: string): ToParam =>
    x === "open"
      ? { mode: "open" }
      : x === "next"
        ? { mode: "next_change" }
        : { mode: "given", value: `2026-${x}` as never };
  const put = (
    op: number,
    field: string,
    value: string,
    source: string,
    from: string,
    end: string,
  ): WriteOp => ({
    kind: "write",
    op: op as never,
    event: (op + 1) as never,
    valid: { from: { mode: "given", value: `2026-${from}` as never }, to: to(end) },
    fields: { [field]: { value, sources: [source] } } as never,
  });
  const log: LogEntry[] = [
    put(10, "f2", "1", "S1", "10-01", "open"),
    put(20, "f2", "2", "S2", "11-01", "open"),
    put(30, "f2", "4", "S14", "11-15", "open"),
    put(40, "f2", "3", "SX", "10-15", "next"),
    put(50, "f2", "8", "SL", "10-05", "next"),
    put(60, "f3", "z", "S40", "10-01", "open"),
    { kind: "deletion", op: 70 as never, id: "D1", sources: ["S2"] },
    { kind: "deletion", op: 80 as never, id: "D0", sources: ["S14"] },
    { kind: "cancel", op: 90 as never, id: "D0" },
    { kind: "deletion", op: 100 as never, id: "D2", sources: ["S40"] },
  ];
  const steps = evaluateLog(schema, log).steps;
  const alone = (id: string) =>
    steps.find((x) => x.entry.kind === "deletion" && (x.entry as { id: string }).id === id)
      ?.restatedAlone;
  // The oracle for the samples above (it held before the fix too): D1 restates X on its own; D2
  // only the write it deletes (event 61), nothing on f2.
  expect(alone("D1")?.length ?? 0).toBeGreaterThan(0);
  expect(alone("D2")).toEqual(["61/f3"]);
});
