// The latest executed deletion of a slot (02-architecture §4 «Contract operations and internal
// operations», `lastExecutedDeletion`): the `seq` of its latest tombstone, none before any, and
// only the slot's own. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  lastExecutedDeletion,
  loadRsql,
  previewDeletion,
  type ReadTx,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"5".repeat(26)}`;

const roots: string[] = [];
const tempDir = (): string => {
  const root = mkdtempSync(join(tmpdir(), "saveslot-executed-deletion-"));
  roots.push(root);
  return root;
};
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, T);

let minute = 0;
const now = () => `2026-12-12T05:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

const slotDoc = (slot: string) => ({
  slot,
  base_version: null,
  timezone: "Asia/Shanghai",
  tables: [
    {
      name: "notes",
      kind: "base",
      description: "one row per note",
      time: { type: "event", field: "day" },
      fields: [
        { name: "day", type: "date", required: true, description: "the day" },
        { name: "text", type: "text", description: "the note" },
      ],
    },
  ],
});

/** The ID of a slot by its name. */
const slotId = (s: TenantStore, name: string) =>
  s.read(async (tx: ReadTx) => {
    const r = await tx.query<{ id: string }>("SELECT id FROM slots WHERE name = $1", [name]);
    return r.rows[0]?.id as string;
  });
/** The ID of the source whose text is `text`. */
const sourceId = (s: TenantStore, text: string) =>
  s.read(async (tx: ReadTx) => {
    const r = await tx.query<{ source_id: string }>(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    );
    return r.rows[0]?.source_id as string;
  });

beforeAll(async () => {
  await loadRsql();
}, T);

describe("lastExecutedDeletion", () => {
  it(
    "none before a deletion is executed; then its tombstone's seq, the latest one, and only in its slot",
    async () => {
      const root = tempDir();
      const s = await testBackend().open(
        { kind: "pglite", dir: join(root, "tenant") },
        { create: true },
      );
      const anchor = openFileAnchorStore(join(root, "anchor.json"));
      try {
        await createTenant(s, ctx());
        for (const slot of ["ledger", "diary"]) {
          await schemaDraft(s, ctx(), { document: slotDoc(slot) });
          await write(s, ctx(), {
            sv: 1,
            evidence: [{ kind: "user_message", text: `first note in ${slot}` }],
            ops: [
              { intent: "insert", table: `${slot}.notes`, set: { day: "2026-12-01", text: "a" } },
            ],
          } as never);
          await write(s, ctx(), {
            sv: 1,
            evidence: [{ kind: "user_message", text: `second note in ${slot}` }],
            ops: [
              { intent: "insert", table: `${slot}.notes`, set: { day: "2026-12-02", text: "b" } },
            ],
          } as never);
        }
        const ledger = await slotId(s, "ledger");
        const diary = await slotId(s, "diary");
        expect(await lastExecutedDeletion(s, ledger as never)).toBeUndefined();

        const remove = async (text: string, handle: string) => {
          const { binding } = await previewDeletion(s, { sources: [await sourceId(s, text)] });
          const confirmed = (await confirmDeletion(s, anchor, ctx(), { binding, handle })) as {
            deletion: { id: string };
          };
          // Confirmed but not executed: still none.
          return confirmed.deletion.id;
        };
        const first = await remove("first note in ledger", "dc_first");
        expect(await lastExecutedDeletion(s, ledger as never)).toBeUndefined();
        const one = await executeDeletion(s, anchor, {
          tenant: TENANT as never,
          id: first,
          now: now() as never,
        });
        expect(await lastExecutedDeletion(s, ledger as never)).toBe(Number(one?.seq));

        const second = await remove("second note in ledger", "dc_second");
        const two = await executeDeletion(s, anchor, {
          tenant: TENANT as never,
          id: second,
          now: now() as never,
        });
        expect(Number(two?.seq)).toBeGreaterThan(Number(one?.seq));
        expect(await lastExecutedDeletion(s, ledger as never)).toBe(Number(two?.seq));
        expect(await lastExecutedDeletion(s, diary as never)).toBeUndefined();
      } finally {
        await s.close();
      }
    },
    T,
  );
});
