// The head events a write transaction appended, told to the store's listeners once it has
// committed (kernel log/appended.ts; 05-surfaces section 14): what wakes a waiting `activity`.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AppendedHead,
  appendOperation,
  changeConnectionSlots,
  createOpsContext,
  createTenant,
  issueConnection,
  noteAppended,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { scratchAnchorStore } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"4".repeat(26)}`;
const USER = `u_${"3".repeat(26)}`;

let root = "";
let s: TenantStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-12-18T07:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

const told: (readonly AppendedHead[])[] = [];
let slot = "";

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "saveslot-appended-"));
  s = await testBackend().open({ kind: "pglite", dir: join(root, "tenant") }, { create: true });
  s.listen?.((heads) => told.push(heads));
  await createTenant(s, ctx());
  await schemaDraft(s, ctx(), {
    document: {
      slot: "notes",
      base_version: null,
      timezone: "Asia/Shanghai",
      tables: [
        {
          name: "notes",
          kind: "base",
          description: "free notes",
          time: { type: "none" },
          fields: [{ name: "text", type: "text", description: "the note" }],
        },
      ],
    },
  });
  slot = (
    await s.read((tx) => tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'notes'"))
  ).rows[0]?.id as string;
}, T);
afterAll(async () => {
  await s?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

describe("the head events a write appended", () => {
  it(
    "told once the write commits: its head event alone, with its type, actor and slot",
    async () => {
      expect(typeof s.listen).toBe("function");
      told.length = 0;
      const w = (await write(s, ctx(), {
        sv: 1,
        ops: [
          { intent: "insert", table: "notes", set: { text: "one" } },
          { intent: "insert", table: "notes", set: { text: "two" } },
        ],
      })) as { seq: number };
      expect(told).toEqual([[{ seq: w.seq, type: "write.head", actor: USER, slot }]]);
    },
    T,
  );

  it(
    "a range change says whose range it changed",
    async () => {
      const x = await issueConnection(s, ctx(), {
        name: "Agent X",
        via: "token",
        slots: [slot as never],
      });
      await schemaDraft(s, ctx(), {
        document: {
          slot: "more",
          base_version: null,
          timezone: "Asia/Shanghai",
          tables: [
            {
              name: "more",
              kind: "base",
              description: "more notes",
              time: { type: "none" },
              fields: [{ name: "text", type: "text", description: "the note" }],
            },
          ],
        },
      });
      const more = (
        await s.read((tx) => tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'more'"))
      ).rows[0]?.id as string;
      told.length = 0;
      await changeConnectionSlots(s, scratchAnchorStore(), ctx(), {
        id: x.id,
        slots: [slot, more] as never,
      });
      expect(told).toHaveLength(1);
      expect(told[0]).toMatchObject([
        { type: "principal.scope_changed", actor: USER, slot: null, principal: x.id },
      ]);
    },
    T,
  );

  it(
    "nothing told for a transaction that appends nothing (activity_last_seen, read records), or one rolled back",
    async () => {
      told.length = 0;
      await s.write((tx) =>
        tx.query("INSERT INTO activity_last_seen (actor, at) VALUES ($1, $2)", [
          USER,
          "2026-12-18T07:59:00.000Z",
        ]),
      );
      await s.recordReads?.(async () => {});
      await s.read((tx) => tx.query("SELECT 1"));
      // A transaction that noted a head event and is then rolled back.
      await expect(
        s.write(async (tx) => {
          noteAppended(tx, [{ seq: 999, type: "write.head", actor: USER, slot }]);
          throw new Error("rolled back");
        }),
      ).rejects.toThrow("rolled back");
      expect(told).toEqual([]);
    },
    T,
  );

  // Last: it appends tombstones with nothing applied, as only the log append is under test.
  it(
    "a whole slot's tombstone (its target carries upto) is marked so; one of a deletion by sources is not",
    async () => {
      told.length = 0;
      const tombstone = (target: Record<string, unknown>) =>
        s.write((tx) =>
          appendOperation(tx, {
            actor: "system" as never,
            now: "2026-12-18T07:59:30.000Z" as never,
            events: [
              {
                type: "deletion.executed",
                trigger: "deletion_expiry",
                slot,
                blocks: { target, positions: [] },
              } as never,
            ],
          }),
        );
      await tombstone({ deletion: `pi_${"7".repeat(16)}`, reason: "expiry", upto: 3 });
      await tombstone({ deletion: `pi_${"8".repeat(16)}`, reason: "expiry" });
      expect(told.map((h) => h.map((x) => x.whole_slot))).toEqual([[true], [undefined]]);
    },
    T,
  );
});
