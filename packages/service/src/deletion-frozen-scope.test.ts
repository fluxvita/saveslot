// A privacy deletion in a slot a whole slot's deletion froze, or carried out, is no item for any
// caller (03-deletion «Deleting a whole slot»: answered as out of range or not there): `resolve`
// on it is answered byte for byte as on an ID no deletion has, to a connection without
// `saveslot.delete` (whose decision scope the service judges by the item's type) and to the user,
// and the scope named for a credential with no decision scope is the same too. Before the
// freeze the connection is told the scope it lacks. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendOperation,
  applyEvents,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  eventsOf,
  previewDeletion,
  previewSlotDeletion,
  readMetaBlocks,
  type TenantStore,
} from "@fluxvita/saveslot-kernel";
import { scratchAnchorStore, slotDeletionEntriesForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import type { Principal } from "./auth.ts";
import type { ServedTenant } from "./callers.ts";
import { kernelCall, type Operation } from "./calls.ts";
import { CursorKeys } from "./cursor.ts";
import { resolveScopeNeeded, runOperation } from "./operations.ts";
import { rowsSlot } from "./testing/confirm-item.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}` as const;
const USER = `u_${"4".repeat(26)}` as const;
const ABSENT = `pi_${"9".repeat(16)}`;
const NOW = "2026-11-21T08:00:00.000Z";
const windows = { requestKey: 600_000, idempotencyKey: 86_400_000 };
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const user: Principal = {
  kind: "user",
  actor: USER,
  scopes: ["saveslot.read", "saveslot.write", "saveslot.schema", "saveslot.delete"],
  visibility: { kind: "all" },
};
/** Reads and writes, decides no deletion. */
const writer: Principal = {
  kind: "connection",
  actor: `ci_${"2".repeat(26)}`,
  scopes: ["saveslot.read", "saveslot.write"],
  visibility: { kind: "all" },
};
/** Reads only: no decision scope at all. */
const reader: Principal = {
  kind: "connection",
  actor: `ci_${"3".repeat(26)}`,
  scopes: ["saveslot.read"],
  visibility: { kind: "all" },
};

let root: string;
let store: TenantStore;
let anchor: AnchorStore;
let cursors: CursorKeys;
let minute = 0;
const at = () => new Date(Date.parse(NOW) + 60_000 * ++minute).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: at(),
    confirmation: null,
  });
const served = (): ServedTenant => ({
  tenant: TENANT,
  store,
  anchor,
  connections: {
    issue: async () => {
      throw new Error("not here");
    },
    revoke: async () => {
      throw new Error("not here");
    },
  },
});
const run = (principal: Principal, operation: Operation, body: object): Promise<Any> => {
  const now = at();
  return runOperation({
    tenant: served(),
    cursors,
    operation,
    call: kernelCall({ principal, tenant: served(), operation, body, now, windows, cursors }),
    warn: () => {},
  });
};
/** The refusal as the service raises it: code, message and every detail, or none. */
const answer = async (p: Promise<unknown>): Promise<Any> => {
  try {
    await p;
  } catch (e) {
    const x = e as Any;
    return { code: x.code, message: x.message, detail: x.detail ?? x.extra ?? null };
  }
  return { code: "none" };
};
const cancelBy = (principal: Principal, id: string) =>
  answer(run(principal, "resolve", { id, decision: "cancel" }));
const scopeFor = (principal: Principal, id: string) =>
  resolveScopeNeeded({ tenant: served(), principal, id, now: at() });

let accepting = false;
beforeAll(async () => {
  accepting = slotDeletionEntriesForTests(true);
}, T);
afterAll(() => {
  slotDeletionEntriesForTests(accepting);
});
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "saveslot-deletion-frozen-scope-"));
  minute = 0;
  store = await testBackend().open({ kind: "pglite", dir: join(root, "tenant") }, { create: true });
  anchor = scratchAnchorStore();
  await createTenant(store, ctx());
  const keyFile = join(root, "handle-key");
  await CursorKeys.createFile(keyFile);
  cursors = await CursorKeys.fromFile(keyFile);
  await rowsSlot(store, USER, at());
}, T);
afterEach(async () => {
  await store?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

/** A row said, and a privacy deletion of its words confirmed: its ID. */
async function aPrivacyDeletion(): Promise<string> {
  await run(user, "write", {
    sv: 1,
    evidence: [{ kind: "user_message", text: "the blue box" }],
    ops: [{ intent: "insert", table: "rows", set: { b: "box", c: "blue" } }],
  });
  const source = (
    await store.read((tx) => tx.query<{ source_id: string }>("SELECT source_id FROM sources"))
  ).rows[0]?.source_id as string;
  const { binding } = await previewDeletion(store, { sources: [source] });
  return (await confirmDeletion(store, anchor, ctx(), { binding, handle: "dc_p" })).deletion.id;
}
/** The slot's whole deletion confirmed: its ID. */
async function freeze(): Promise<string> {
  const slot = (await store.read((tx) => tx.query<{ id: string }>("SELECT id FROM slots"))).rows[0]
    ?.id as string;
  const c = ctx();
  const { binding } = await previewSlotDeletion(store, c, { slot_id: slot });
  return (await confirmSlotDeletion(store, anchor, c, { binding, handle: "dc_w" })).deletion.id;
}
/** The tombstone of whole slot deletion `id`, appended by hand (no operation carries one out yet). */
async function carryOut(id: string): Promise<void> {
  const [d] = (
    await store.read((tx) =>
      tx.query<{ confirmed_seq: unknown; due_at: string; slot: string }>(
        `SELECT d.confirmed_seq, d.due_at, e.slot FROM deletions d
         JOIN log_events e ON e.seq = d.confirmed_seq WHERE d.id = $1`,
        [id],
      ),
    )
  ).rows;
  const confirmed = Number(d?.confirmed_seq);
  const head = (await store.read((tx) => readMetaBlocks(tx, [confirmed as never]))).get(
    confirmed as never,
  ) as Map<string, Any>;
  const listed: Any[] = [];
  for (const x of head.get("deletions") as { deletion: string; kind: string }[]) {
    const [o] = (
      await store.read((tx) =>
        tx.query<{ confirmed_seq: unknown; due_at: string; state: string }>(
          "SELECT confirmed_seq, due_at, state FROM deletions WHERE id = $1",
          [x.deletion],
        ),
      )
    ).rows;
    listed.push({
      deletion: x.deletion,
      kind: x.kind,
      seq: Number(o?.confirmed_seq),
      due_at: o?.due_at,
      state: o?.state === "pending" ? "executed" : o?.state,
    });
  }
  await store.write(async (tx) => {
    const op = await appendOperation(tx, {
      actor: "system" as never,
      now: at() as never,
      events: [
        {
          type: "deletion.executed",
          v: 2,
          slot: d?.slot as never,
          trigger: "deletion_expiry",
          blocks: {
            target: { deletion: id, reason: "expiry", upto: head.get("target").upto },
            positions: [],
            confirmed: { seq: confirmed, due_at: d?.due_at as string },
            max_ids: head.get("max_ids"),
            ...Object.fromEntries(listed.map((x, k) => [`deletions/${k}`, x])),
          },
        },
      ],
    });
    await applyEvents(tx, eventsOf(op));
  });
}
/** Every caller's answer on `id`. */
const answers = async (id: string) => ({
  writer: await cancelBy(writer, id),
  user: await cancelBy(user, id),
  readerScope: await scopeFor(reader, id),
});

describe("a privacy deletion whose slot a whole slot's deletion froze or carried out", () => {
  it(
    "before the freeze: the connection is told it lacks saveslot.delete",
    async () => {
      const p = await aPrivacyDeletion();
      expect(await cancelBy(writer, p)).toMatchObject({
        code: "insufficient_scope",
        detail: { required_scope: "saveslot.delete" },
      });
      expect(await scopeFor(reader, p)).toBe("saveslot.delete");
    },
    T,
  );

  it(
    "frozen: every caller is answered as for an ID no deletion has",
    async () => {
      const p = await aPrivacyDeletion();
      await freeze();
      const absent = await answers(ABSENT);
      expect(absent.writer.code).toBe("not_found");
      expect(await answers(p)).toEqual(absent);
    },
    T,
  );

  it(
    "carried out: every caller is answered as for an ID no deletion has",
    async () => {
      const p = await aPrivacyDeletion();
      await carryOut(await freeze());
      const absent = await answers(ABSENT);
      expect(absent.user.code).toBe("not_found");
      expect(await answers(p)).toEqual(absent);
    },
    T,
  );
});
