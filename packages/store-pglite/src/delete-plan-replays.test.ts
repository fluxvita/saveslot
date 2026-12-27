// How often a deletion's preview replays a row that other deletions touched before: as often with
// many writes on the row as with few. Each replay is of the whole row, so one for each block an
// earlier deletion gave would grow with the square of the row. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  previewDeletion,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const count = vi.hoisted(() => ({ replays: 0 }));
// Each replay of a row starts from an empty state, those within `deletionResult` too.
vi.mock("../../kernel/src/judge/judge.ts", async (importOriginal) => {
  const m = await importOriginal<{ emptyState: (...args: unknown[]) => unknown }>();
  return {
    ...m,
    emptyState: (...args: unknown[]) => {
      count.replays += 1;
      return m.emptyState(...args);
    },
  };
});

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
let s: ReusableStore;
let dir: string;
beforeAll(async () => {
  s = await openReusable("saveslot-delete-plan-replays-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-plan-replays-anchor-"));
}, T);
afterAll(async () => {
  await s?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

/**
 * The replays of the preview of a row's fourth deletion, after `writes` writes on it. The first
 * three take away a revoke each, whose results list every stretch the revoke reached: more blocks
 * with more writes.
 */
async function replays(writes: number): Promise<number> {
  await s.reset();
  let second = 0;
  const ctx = () =>
    createOpsContext({
      tenant: `tn_${"4".repeat(26)}`,
      actor: `u_${"1".repeat(26)}`,
      trigger: null,
      task: "w",
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: new Date(Date.UTC(2026, 10, 10, 8) + ++second * 1000).toISOString(),
      confirmation: null,
    });
  const anchor = openFileAnchorStore(join(dir, `${writes}.json`));
  const text = (name: string) => ({ name, type: "text", description: "one line" });
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "plans",
          kind: "base",
          description: "a plan over time",
          time: { type: "state", granularity: "date" },
          fields: [text("x"), text("y")],
        },
      ],
    },
  });
  let row: Record<string, unknown> = {};
  for (let i = 0; i < writes; i++) {
    const r: Any = await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: `said ${i}.` }],
      idempotency_key: `k${i}`,
      ops: [
        {
          table: "plans",
          ...row,
          valid_from: `2026-${String(1 + i).padStart(2, "0")}-04`,
          ...(i >= 1 && i <= 3
            ? { intent: "revoke" }
            : { intent: i === 0 ? "insert" : "update", set: { x: `x${i}`, y: `y${i}` } }),
        },
      ],
    } as never);
    const { target, ver } = r.ops[0];
    row = { entity: target.entity ?? row["entity"], ver };
  }
  const preview = async (i: number) => {
    const source_id = await s.store.read(
      async (tx) =>
        (
          await tx.query<{ source_id: string }>(
            `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%said ${i}.%`],
          )
        ).rows[0]?.source_id,
    );
    return previewDeletion(s.store, { sources: [source_id] } as never);
  };
  for (const i of [1, 2, 3]) {
    const { binding } = await preview(i);
    await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${i}` } as never);
  }
  count.replays = 0;
  await preview(4);
  return count.replays;
}

it(
  "a deletion's preview replays the row no more often when more was written on it",
  async () => {
    const few = await replays(5);
    // The row before this deletion, once; without any pending deletion; with this one alone; with all
    // four; and as each of the three left it.
    expect(few).toBe(4 + 3);
    expect(await replays(12)).toBe(few);
  },
  T,
);
