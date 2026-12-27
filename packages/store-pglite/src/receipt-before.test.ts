// The stretches without a value a write filled (04-contract-types `ResolvedInterval.filled`), told
// by the entity right before each op: the first receipt takes it from what the op was judged on,
// a resend's rebuilds it from the log, and the two are the same. And a write reads the entity's
// history once, not again for its receipt, and keeps no state for each op until then. Fictional
// data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { queryObjects } from "node:v8";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { RowState } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const PLAN = {
  name: "plan",
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "amount", type: "text", required: true, description: "how much" },
    { name: "note", type: "text", description: "a note" },
  ],
};

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;

const ctx = () =>
  createOpsContext({
    tenant: `tn_${"3".repeat(26)}`,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

/** Writes the ops, and sends the same request again: the first receipt, held to the resend's. */
async function put(words: string, ...ops: Record<string, unknown>[]): Promise<Any> {
  const request = {
    sv: 1,
    evidence: [{ kind: "user_message", text: words }],
    idempotency_key: `k-${++n}`,
    ops: ops.map((op) => ({ table: "plan", acknowledge: ["overwrite"], ...op })),
  } as Any;
  const first = (await write(s.store, ctx(), request)) as Any;
  const again = (await write(s.store, ctx(), request)) as Any;
  expect(again.seq).toBe(first.seq);
  expect(again.ops).toEqual(first.ops);
  return first;
}

const filled = (receipt: Any, op = 0, field = "amount") =>
  (receipt.ops[op].resolved[field].filled ?? []).map((x: Any) => [x.valid_from, x.valid_to]);

/** An entity with an amount in March and in May, and nothing between. */
async function withGap(): Promise<{ entity: string; ver: string }> {
  const a = await put("march is 10", {
    intent: "insert",
    acknowledge: undefined,
    valid_from: "2026-03-01",
    valid_to: "2026-04-01",
    set: { amount: "10" },
  });
  const entity = a.ops[0].target.entity as string;
  const b = await put("may is 20", {
    intent: "update",
    entity,
    ver: a.ops[0].ver,
    valid_from: "2026-05-01",
    valid_to: "2026-06-01",
    set: { amount: "20" },
  });
  return { entity, ver: b.ops[0].ver };
}

beforeAll(async () => {
  s = await openReusable("receipt-before-");
  dir = mkdtempSync(join(tmpdir(), "receipt-before-"));
}, T);
afterAll(async () => {
  await s.close();
  rmSync(dir, { recursive: true, force: true });
}, T);
beforeEach(async () => {
  await s.reset();
  anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [PLAN] },
  } as Any);
}, T);

it("a write over a gap: the gap, as it was before the write", async () => {
  const { entity, ver } = await withGap();
  const r = await put("all of spring is 30", {
    intent: "update",
    entity,
    ver,
    valid_from: "2026-03-10",
    valid_to: "2026-05-10",
    set: { amount: "30" },
  });
  expect(filled(r)).toEqual([["2026-04-01", "2026-05-01"]]);
});

it("two ops of one request on an entity: the second sees what the first filled", async () => {
  const { entity, ver } = await withGap();
  const op = (from: string, to: string, amount: string) => ({
    intent: "update",
    entity,
    ver,
    valid_from: from,
    valid_to: to,
    set: { amount },
  });
  const r = await put(
    "the first half of april is 11, all of april 12",
    op("2026-04-01", "2026-04-15", "11"),
    op("2026-04-01", "2026-05-01", "12"),
  );
  expect(filled(r, 0)).toEqual([["2026-04-01", "2026-04-15"]]);
  expect(filled(r, 1)).toEqual([["2026-04-15", "2026-05-01"]]);
});

it("a write over what a pending deletion emptied: as the entity stands without it", async () => {
  const { entity } = await withGap();
  const id = await s.store.read(
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          `SELECT so.source_id AS id FROM sources so JOIN log_content c ON c.seq = so.seq
           WHERE c.path = 'text' AND c.body LIKE '%may is 20%'`,
        )
      ).rows[0]?.id as string,
  );
  const { binding } = (await previewDeletion(s.store, { sources: [id] } as Any)) as Any;
  await confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_1" } as Any);
  const seq = await s.store.read(
    async (tx) =>
      (
        await tx.query<{ seq: unknown }>(
          "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.confirmed'",
        )
      ).rows[0]?.seq,
  );
  const ver = `v${seq}.0`;
  const r = await put("may is 25", {
    intent: "update",
    entity,
    ver,
    valid_from: "2026-05-01",
    valid_to: "2026-06-01",
    set: { amount: "25" },
  });
  expect(filled(r)).toEqual([["2026-05-01", "2026-06-01"]]);
});

/** The store, `seen` told of each statement a write runs and of its rows. */
const watching = (seen: (sql: string, rows: readonly Record<string, unknown>[]) => void) => {
  const own = s.store.write.bind(s.store);
  return new Proxy(s.store, {
    get: (of, k) => {
      if (k !== "write") return Reflect.get(of, k, of);
      return (fn: Any) =>
        own((tx) =>
          fn(
            new Proxy(tx, {
              get: (t, q) => {
                if (q !== "query") return Reflect.get(t, q, t);
                return async (sql: string, params: Any) => {
                  const r = await t.query<Record<string, unknown>>(sql, params);
                  seen(sql, r.rows);
                  return r;
                };
              },
            }),
          ),
        );
    },
  });
};

it("a write reads each earlier write of the entity once", async () => {
  let { entity, ver } = await withGap();
  for (let i = 0; i < 3; i++) {
    const r = await put(`april is ${i}`, {
      intent: "update",
      entity,
      ver,
      valid_from: "2026-04-01",
      set: { amount: `${i}` },
    });
    ver = r.ops[0].ver ?? ver;
  }
  const read = new Map<string, number>();
  const store = watching((_, rows) => {
    for (const x of rows) {
      if (x["path"] !== "target" || x["seq"] === undefined) continue;
      read.set(`${x["seq"]}`, (read.get(`${x["seq"]}`) ?? 0) + 1);
    }
  });
  const r = (await write(store, ctx(), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "june is 7" }],
    ops: [
      {
        table: "plan",
        intent: "update",
        entity,
        ver,
        valid_from: "2026-06-01",
        set: { amount: "7" },
      },
    ],
  } as Any)) as Any;
  expect(r.ops[0].fields.amount[0].result).toBe("applied");
  const earlier = [...read].filter(([seq]) => Number(seq) < r.seq);
  expect(earlier).toHaveLength(5);
  expect(earlier.map(([, times]) => times)).toEqual([1, 1, 1, 1, 1]);
});

it("a request keeps no state of the entity for each of its ops until the receipt", async () => {
  /** The states still held as the receipt of a request of `ops` ops on one entity begins. */
  const held = async (ops: number): Promise<number> => {
    const { entity, ver } = await withGap();
    const counts: number[] = [];
    const store = watching((sql) => {
      // The receipt's first statement here: the versions the operation opened (its events are the
      // ones the write appended, not read back). Counts what a full collection leaves.
      if (/__ver"\s+WHERE row_id = ANY\(\$1\) AND rec_from = \$2/.test(sql)) {
        counts.push(queryObjects(RowState, { format: "count" }));
      }
    });
    const r = (await write(store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "june, day by day" }],
      ops: Array.from({ length: ops }, (_, i) => ({
        table: "plan",
        intent: "update",
        entity,
        ver,
        valid_from: new Date(Date.UTC(2026, 5, 1 + i)).toISOString().slice(0, 10),
        set: { amount: `${i}` },
      })),
    } as Any)) as Any;
    expect(r.ops).toHaveLength(ops);
    expect(r.ops.at(-1).fields.amount[0].result).toBe("applied");
    expect(counts).toHaveLength(1);
    return counts[0] as number;
  };
  const few = await held(4);
  expect(few).toBeGreaterThan(0);
  expect(await held(40)).toBe(few);
});
