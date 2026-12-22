// The `write` operation (docs/zh-CN/spec/04-contract-types.md §5.1): the call context and the
// request into the write pipeline, in one transaction of the tenant store.
//
// Not reachable from any surface yet: the pending item contents (entries, items a write refreshes
// or supersedes) are not produced, so the receipt and the log lack them until they are.

import { readBufferOf } from "../audit/index.ts";
import { noteEffect, restoresAt, restoresOf } from "../log/index.ts";
import type { TenantStore } from "../store/ports.ts";
import { type WriteReceipt, writeInTx } from "../write/index.ts";
import type { OpsContext } from "./context.ts";
import { randomCrockford } from "./ids.ts";

const PREFIX = { row: "r_", entity: "e_", source: "s_", item: "pi_", partition: "p_" } as const;
const LENGTH = { row: 26, entity: 26, source: 16, item: 16, partition: 16 } as const;

/** Writes `params` (a `WriteParams` as the caller sent it) as `ctx.actor`. */
export async function write(
  store: TenantStore,
  ctx: OpsContext,
  params: unknown,
): Promise<WriteReceipt> {
  // The reads so far are written first by the store's write, in a transaction of their own: they
  // stay written even if this write is refused and rolled back (02-architecture §7 «Durability of
  // read_log», ./flush-reads.ts `writeBufferedReads`).
  return store.write(async (tx) => {
    const r = await writeInTx(tx, {
      actor: ctx.actor,
      task: ctx.task,
      now: ctx.now,
      windows: { requestKey: ctx.idempotency_window, idempotencyKey: ctx.idempotency_key_window },
      visibility: ctx.visibility,
      params,
      newId: (kind) => `${PREFIX[kind]}${randomCrockford(LENGTH[kind])}`,
      reads: readBufferOf(store),
      ...(ctx.shown_chars !== undefined ? { shownChars: ctx.shown_chars } : {}),
      ...(ctx.reads_unrecorded === true ? { readsUnrecorded: true as const } : {}),
    });
    // No operation number: every op keyed by its source and unchanged or skipped, nothing appended.
    return noteEffect(
      r,
      r.seq === undefined
        ? { effect: "none" }
        : {
            effect: r.replayed === true ? "replayed" : "appended",
            seq: r.seq,
            // A replay's: its operation's time's, so that (restores, seq) names that operation.
            restores:
              r.replayed === true ? await restoresAt(tx, r.seq) : await restoresOf(store, tx),
            status: r.status,
          },
    );
  });
}

/** What a write touched, by ID (13-web-viewer/05-browsing §8): its slot, one table, one record. */
export interface WritePlace {
  readonly slot: string;
  /** Given when every op the log records went to one table. */
  readonly table?: string;
  /** A row's or an entity's ID; given when every op the log records went to it. */
  readonly record?: string;
}

/**
 * The page of what operation `op` wrote (04-contract-types `WriteResult.link`): from the log's
 * index columns (IDs only, never a name or a block's content). Undefined when `op` is not there.
 */
export async function writePlace(store: TenantStore, op: number): Promise<WritePlace | undefined> {
  return store.read(async (tx) => {
    const r = await tx.query<{
      slot: string | null;
      type: string;
      target_table: string | null;
      target_row: string | null;
    }>(
      "SELECT slot, type, target_table, target_row FROM log_events WHERE op = $1 AND type IN ('write.head', 'write.base') ORDER BY seq",
      [op] as never,
    );
    const slot = r.rows.find((x) => x.slot !== null)?.slot;
    if (slot === undefined || slot === null) return undefined;
    const bases = r.rows.filter((x) => x.type === "write.base" && x.target_table !== null);
    const tables = new Set(bases.map((x) => x.target_table as string));
    if (tables.size !== 1) return { slot };
    const table = [...tables][0] as string;
    const records = new Set(bases.map((x) => x.target_row));
    const record = records.size === 1 ? [...records][0] : null;
    return record !== null && record !== undefined ? { slot, table, record } : { slot, table };
  });
}
