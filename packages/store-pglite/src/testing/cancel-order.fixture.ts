// Several deletions of one conflict's candidates, cancelled in some order, and what is said of the
// order (`cancel_first`, `still_pending`): one tenant, reset by `setup`. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  pending,
  previewDeletion,
  type ReadTx,
  resolve as resolve$,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { openReusable, type ReusableStore } from "./reusable-store.fixture.ts";

export const T = 240_000;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
export type Any = any;
const START = Date.parse("2026-11-10T08:00:00.000Z");
export const DAY = 86_400_000;

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
let n = 0;
export const open = async () => {
  s = await openReusable("saveslot-cancel-order-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-cancel-order-anchor-"));
};
export const close = async () => {
  await s?.close();
  rmSync(dir, { recursive: true, force: true });
};

const ctx = (later = 0) =>
  createOpsContext({
    tenant: `tn_${"4".repeat(26)}`,
    actor: `u_${"1".repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(START + ++minute * 60_000 + later).toISOString(),
    confirmation: null,
  });

const send = (op: Record<string, unknown>, ...texts: string[]): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    evidence: texts.map((text) => ({ kind: "user_message", text })),
    ops: [{ table: "plans", ...op }],
  } as never);

export const setup = async (together: boolean) => {
  await s.reset();
  minute = 0;
  anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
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
          description: "a price and what it is for",
          time: { type: "state", granularity: "date" },
          fields: [
            { name: "amount", type: "text", required: true, description: "what it cost" },
            { name: "place", type: "text", description: "where to" },
          ],
          ...(together ? { together: [["amount", "place"]] } : {}),
        },
      ],
    },
  } as never);
};

/** An entity and three changes from its first version: the last two are one conflict's candidates. */
export const entity = async (tag = "") => {
  const first = await send(
    { intent: "insert", valid_from: "2026-10-01", set: { amount: "0", place: "home" } },
    `the first${tag}`,
  );
  const by = {
    intent: "update",
    entity: first.ops[0].target.entity,
    ver: first.ops[0].ver,
    valid_from: "2026-10-01",
    valid_to: "2026-12-01",
  };
  await send(
    {
      ...by,
      set: { amount: "1", place: "p1" },
      evidence_by_field: { amount: [0], place: [1], valid: [0] },
    },
    `amount of 1${tag}`,
    `place of 1${tag}`,
  );
  await send(
    { ...by, set: { amount: "2" }, evidence_by_field: { amount: [0], valid: [0] } },
    `amount of 2${tag}`,
  );
  await send(
    {
      ...by,
      set: { amount: "3", place: "p3" },
      evidence_by_field: { amount: [0], place: [1], valid: [2] },
    },
    `amount of 3${tag}`,
    `place of 3${tag}`,
    `dates of 3${tag}`,
  );
};

export const forget = async (...texts: string[]): Promise<{ id: string; due: string }> => {
  const ids: string[] = [];
  for (const t of texts) {
    const r = (await s.store.read((tx: ReadTx) =>
      tx.query(
        "SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND strpos(c.body, $1) > 0",
        [JSON.stringify(t)] as never,
      ),
    )) as Any;
    ids.push(r.rows[0].id);
  }
  const { binding } = await previewDeletion(s.store, { sources: ids } as never);
  const r = (await confirmDeletion(s.store, anchor, ctx(), {
    binding,
    handle: "dc_1",
  } as never)) as Any;
  return { id: r.deletion.id, due: r.deletion.expires_at ?? r.grace_until };
};
export const cancel = async (id: string, key?: string): Promise<Any> =>
  (
    (await resolve$(
      s.store,
      ctx(),
      { id, decision: "cancel", ...(key ? { idempotency_key: key } : {}) } as never,
      { anchor } as never,
    )) as Any
  ).cancelled;
export const refused = async (id: string): Promise<{ still?: Any; kind?: string }> => {
  try {
    return { still: (await cancel(id)).still_pending };
  } catch (e) {
    const kind = (e as Any).detail?.kind;
    if (kind === undefined) throw e;
    return { kind };
  }
};
/**
 * What the details of `id` say is to be cancelled first, in what order and when each is due. The
 * limit each has of its own is cancel-limit.test.ts's.
 */
export const first = async (id: string, later = 0): Promise<Any> =>
  ((await pending(s.store, ctx(later), { id } as never)) as Any).cancel_first?.map((x: Any) => ({
    deletion: x.deletion,
    expires_at: x.expires_at,
  }));

/** An entity whose amount and place were changed once each, by writes that do not conflict. */
export const plain = async (tag = "") => {
  const first = await send(
    { intent: "insert", valid_from: "2026-10-01", set: { amount: "0", place: "home" } },
    `the first${tag}`,
  );
  const by = {
    intent: "update",
    entity: first.ops[0].target.entity,
    ver: first.ops[0].ver,
    valid_from: "2026-10-01",
  };
  await send({ ...by, set: { amount: "1" } }, `the amount${tag}`);
  await send({ ...by, set: { place: "p1" } }, `the place${tag}`);
};
