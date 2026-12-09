// What a row's read of its history takes from the head events of the operations that wrote it
// (write/reads.ts `rowEvents`, `ownOpsOnly`, the write path's `loadRow`): the blocks outside `ops/`
// and those of the row's own ops, not every op's of a request of many (#500); the same blocks as
// the whole read gives for those, and a block a pending deletion lists read no more either way
// (09 §5.9). Fictional data.

import {
  createOpsContext,
  createTenant,
  type ReadTx,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { rowEvents } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const OPS = 200;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: "2026-11-10T08:00:00.000Z",
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: receipts read as JSON
type Any = any;
type RowEvent = Awaited<ReturnType<typeof rowEvents>>[number];

let s: ReusableStore;
let table: string;
let rows: string[];
let head: number;

beforeAll(async () => {
  s = await openReusable("saveslot-row-events-own-ops-");
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "shop",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "orders",
          kind: "base",
          description: "an order",
          time: { type: "none" },
          fields: [
            { name: "code", type: "text", required: true, description: "the code" },
            { name: "total", type: "integer", description: "the total" },
          ],
        },
      ],
    },
  });
  const r = (await write(s.store, ctx(), {
    sv: 1,
    evidence: [{ kind: "tool_result", text: "200 orders" }],
    ops: Array.from({ length: OPS }, (_, i) => ({
      intent: "insert",
      table: "orders",
      set: { code: `o${i}`, total: i },
    })),
  })) as Any;
  expect(r.status).toBe("saved");
  rows = r.ops.map((o: Any) => o.target.row as string);
  head = Number(r.seq);
  table = (
    await s.store.read((tx: ReadTx) =>
      tx.query<{ table_id: string }>("SELECT table_id FROM row_origins WHERE row_id = $1", [
        rows[0] as string,
      ]),
    )
  ).rows[0]?.table_id as string;
}, T);
afterAll(async () => {
  await s?.close();
}, T);

const headOf = (events: readonly RowEvent[]) =>
  (events.find((e) => e.header.seq === head) as RowEvent).blocks as Record<string, unknown>;
/** The head's blocks a row's own op `i` has, and every block outside `ops/`. */
const ownOf = (blocks: Record<string, unknown>, i: number) =>
  Object.fromEntries(
    Object.entries(blocks).filter(([p]) => !p.startsWith("ops/") || p.startsWith(`ops/${i}/`)),
  );

describe("a row's head event blocks", () => {
  it(
    "of a row written by a request of 200 ops: its own op's and those outside ops/, as the whole read gives them",
    async () => {
      const i = 137;
      const [whole, own] = await s.store.read(async (tx: ReadTx) => [
        await rowEvents(tx, table, rows[i] as string),
        await rowEvents(tx, table, rows[i] as string, { ownOpsOnly: true }),
      ]);
      const wholeHead = headOf(whole);
      const ownHead = headOf(own);
      // The whole read has every op's blocks; the row's own read only its op's.
      expect(Object.keys(wholeHead).filter((p) => p.startsWith("ops/")).length).toBeGreaterThan(
        OPS,
      );
      expect(
        Object.keys(ownHead).filter((p) => p.startsWith("ops/") && !p.startsWith(`ops/${i}/`)),
      ).toEqual([]);
      expect(Object.keys(ownHead).some((p) => p.startsWith(`ops/${i}/`))).toBe(true);
      expect(ownHead).toEqual(ownOf(wholeHead, i));
      // Every other event is read as before.
      expect(own.filter((e) => e.header.seq !== head)).toEqual(
        whole.filter((e) => e.header.seq !== head),
      );
    },
    T,
  );

  it(
    "with a block of the row's own op listed by a pending deletion: read no more, by either read, the rest the same",
    async () => {
      const i = 42;
      const listed = `ops/${i}/set/f1`;
      class Rollback extends Error {}
      let seen: { whole: Record<string, unknown>; own: Record<string, unknown> } | undefined;
      await s.store
        .write(async (tx) => {
          const has = await tx.query("SELECT 1 FROM log_content WHERE seq = $1 AND path = $2", [
            head,
            listed,
          ]);
          expect(has.rows.length).toBe(1);
          await tx.query(
            "INSERT INTO pending_blocks (seq, path, deletion_seq) VALUES ($1, $2, $3)",
            [head, listed, head + 1_000],
          );
          seen = {
            whole: headOf(await rowEvents(tx, table, rows[i] as string)),
            own: headOf(await rowEvents(tx, table, rows[i] as string, { ownOpsOnly: true })),
          };
          throw new Rollback();
        })
        .catch((e: unknown) => {
          if (!(e instanceof Rollback)) throw e;
        });
      if (seen === undefined) throw new Error("not read");
      expect(listed in seen.whole).toBe(false);
      expect(listed in seen.own).toBe(false);
      expect(seen.own).toEqual(ownOf(seen.whole, i));
    },
    T,
  );
});
