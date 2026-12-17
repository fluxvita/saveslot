// The deletions that fall due, reached by two server processes at once (02-architecture «Background tasks»;
// §7: several processes may have a tenant open, their writes serialized by its advisory lock): each
// deletion is checked again under that lock, so it is carried out once. On PostgreSQL only: PGlite
// gives one store a database. Fictional names.

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  runDueDeletions,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"9".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const root = mkdtempSync(join(tmpdir(), "saveslot-due-processes-"));
const open: TenantStore[] = [];
afterAll(async () => {
  for (const s of open.splice(0)) await s.close().catch(() => {});
  await rm(root, { recursive: true, force: true });
}, T);

const ctx = (now: string) =>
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

describe.runIf(TEST_BACKEND === "postgres")("two processes reaching the same due deletion", () => {
  it(
    "each runs the due-time pass on its own store of the tenant: the deletion is carried out once",
    async () => {
      const dir = join(root, "tenant");
      const a = await testBackend().open({ kind: "pglite", dir }, { create: true });
      open.push(a);
      const anchor = openFileAnchorStore(join(root, "anchor.json"));
      const at = "2026-11-10T08:00:00.000Z";
      await createTenant(a, ctx(at));
      await schemaDraft(a, ctx(at), {
        document: {
          slot: "home",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "lunches",
              kind: "base",
              description: "one row per lunch",
              time: { type: "none" },
              fields: [
                { name: "amount", type: "text", required: true, description: "what it cost" },
              ],
            },
          ],
        },
      });
      for (const text of ["a lunch of 12", "a lunch of 15"]) {
        await write(a, ctx(at), {
          sv: 1,
          evidence: [{ kind: "user_message", text }],
          ops: [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        });
      }
      const sources = await a.read(async (tx) =>
        (
          await tx.query<{ source_id: string }>("SELECT source_id FROM sources ORDER BY seq")
        ).rows.map((x) => x.source_id),
      );
      for (const source of sources) {
        const { binding } = await previewDeletion(a, { sources: [source] });
        await confirmDeletion(a, anchor, ctx(at), { binding, handle: `dc_${source}` });
      }
      // The other process: its own store of the same tenant's database.
      const b = await testBackend().open({ kind: "pglite", dir });
      open.push(b);
      const due = "2026-11-11T08:00:00.000Z";
      const [ra, rb] = await Promise.all([
        runDueDeletions(a, anchor, { tenant: TENANT as never, now: due }),
        runDueDeletions(b, anchor, { tenant: TENANT as never, now: due }),
      ]);
      expect([...ra.failed, ...rb.failed]).toEqual([]);
      expect([...ra.executed, ...rb.executed]).toHaveLength(2);
      const tombstones = await a.read(async (tx) =>
        (
          await tx.query<{ deletion: string }>(
            `SELECT c.body::jsonb ->> 'deletion' AS deletion FROM log_events e
             JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
             WHERE e.type = 'deletion.executed' ORDER BY 1`,
          )
        ).rows.map((x) => x.deletion),
      );
      expect(tombstones).toHaveLength(2);
      expect(new Set(tombstones).size).toBe(2);
    },
    T,
  );
});
