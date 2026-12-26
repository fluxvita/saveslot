// An undo awaiting confirmation that a later op of the same request leaves nothing to revert
// (04-write-and-read «Undoing a write (undo)»; 09-event-format «Item content within one request»):
// the item opens and closes in one operation. What a deletion then does to the row is what it does
// where the two ops came in two requests, and the log replays to the same state. Real write and
// deletion paths. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  previewDeletion,
  query,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
const TENANT = `tn_${"9".repeat(26)}`;
let s: ReusableStore;
let scratch: ReusableStore;
let anchor: AnchorStore;
let dir: string;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-undo-settled-");
  scratch = await openReusable("saveslot-undo-settled-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-undo-settled-anchor-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const op = (o: Record<string, unknown>, said: string) => ({
  table: "home.plans",
  evidence: [{ kind: "user_message", text: said }],
  ...o,
});
const send = (ops: unknown[]): Promise<Any> => write(s.store, ctx(), { sv: 1, ops } as never);

/** a from 01-01; b over April; then the undo of b and c from April on, in one request or two. */
async function history(together: boolean) {
  await s.reset();
  minute = 0;
  anchor = openFileAnchorStore(join(dir, `anchor-${together}.json`));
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
          fields: [{ name: "x", type: "text", required: true, description: "what it is" }],
        },
      ],
    },
  } as never);
  const a = await send([
    op({ intent: "insert", valid_from: "2026-01-01", set: { x: "a" } }, "said a"),
  ]);
  const entity = a.ops[0].target.entity as string;
  const b = await send([
    op(
      {
        intent: "update",
        entity,
        ver: a.ops[0].ver,
        valid_from: "2026-04-01",
        valid_to: "2026-05-11",
        set: { x: "b" },
      },
      "said b",
    ),
  ]);
  const ver = b.ops[0].ver;
  const undo = op({ entity, revert: { undo: b.seq }, ver }, "said undo");
  const later = op(
    { intent: "update", entity, ver, valid_from: "2026-04-01", set: { x: "c" } },
    "said c",
  );
  const sent = together ? [await send([undo, later])] : [await send([undo]), await send([later])];
  return sent.flatMap((r) => r.superseded).map((x: Any) => x.item as string);
}

const values = async () =>
  (
    (await query(s.store, ctx(), {
      table: "home.plans",
      valid_during: ["2025-01-01", null],
      clip: false,
    } as never)) as Any
  ).rows.map((r: Any) => [r.valid_from, r.valid_to, r.values?.x ?? r.x]);
const open = async () =>
  ((await pending(s.store, ctx(), {})) as Any).items
    .filter((x: Any) => x.type !== "deletion")
    .map((x: Any) => [x.type, x.reason]);
const replaysTheSame = async () => {
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
};

/** The row and the open items after the source of `said` is deleted, cancelled or carried out. */
async function deleted(together: boolean, said: string, then: "cancel" | "execute") {
  const items = await history(together);
  expect(items).toHaveLength(1);
  const before = await values();
  const found = (
    await s.store.read((tx) =>
      tx.query<{ id: string }>(
        `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
         WHERE c.path = 'text' AND c.body LIKE $1`,
        [`%${said}%`] as never,
      ),
    )
  ).rows[0]?.id as string;
  const p = (await previewDeletion(s.store, { sources: [found] } as never)) as Any;
  const receipt = (await confirmDeletion(s.store, anchor, ctx(), {
    binding: p.binding,
    handle: "dc_1",
  } as never)) as Any;
  await replaysTheSame();
  const after = { values: await values(), open: await open() };
  const id = receipt.deletion.id as string;
  if (then === "cancel") {
    await resolve(s.store, ctx(), { id, decision: "cancel" } as never, { anchor } as never);
    expect(await values()).toEqual(before);
    expect(await open()).toEqual([]);
  } else {
    await executeDeletion(s.store, anchor, {
      tenant: TENANT as never,
      id,
      now: "2026-12-20T00:00:00.000Z",
    });
  }
  await replaysTheSame();
  return { ...after, end: { values: await values(), open: await open() } };
}

describe("an undo opened and closed in one request, then a deletion", () => {
  it.each([
    ["said c", "execute"],
    ["said c", "cancel"],
    ["said b", "execute"],
    ["said undo", "execute"],
    ["said a", "execute"],
  ] as const)(
    "of the source of %s, %s: as where the two ops came in two requests",
    async (said, then) => {
      const apart = await deleted(false, said, then);
      expect(await deleted(true, said, then)).toEqual(apart);
    },
    T,
  );
});
