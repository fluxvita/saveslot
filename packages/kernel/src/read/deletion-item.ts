// A `deletion` item (04-contract «pending», 04-contract-types §4.8 `DeletionDetail`): the deletion
// itself (the deletion table and its events), not a row of `pending_items`. About its slot as a
// whole, so within the visible range only with every table of the slot in it, as a
// `schema_change` item.
// - open while pending: `cancel` while in its grace period; past it and not carried out, no
//   decision and `overdue`;
// - resolved once cancelled (`resolution` by the decision `cancel`) or carried out (`resolution`
//   `executed`, the tombstone's seq, time and reason; no actor);
// - its version: the latest of its confirmation, cancellation and tombstone (as the cancellation's
//   receipt gives `item_ver`); its `sv` the slot's version when it was last open;
// - its states as the receipt gives them (../ops/deletion-states.ts, which the caller passes in:
//   the residue's part is the operations' to work out).
// Its `totals.derived` is the number of derived writes its confirmation appended (one for each
// derived partition, `derivedWritesOf`), as a replayed receipt gives it: the values they changed
// are not in the log (a derived write is recomputed, not copied), so the first receipt's count of
// derived values changed is not rebuilt, and the two are not to be compared.

import type { Instant, ItemId, TombstoneReason } from "@fluxvita/saveslot-contract-core";
import { itemVer } from "../pending/detail.ts";
import { slotVersions } from "../schema/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { closedItemVersion } from "./item-version.ts";
import { type VisibleSlot, wholeSlot } from "./slots.ts";
import { actors } from "./timeline.ts";
import type { Actor } from "./types.ts";

/** A place's state (04-contract-types §4.8 `DeletionState`), as ../ops/deletion-states.ts gives it. */
export interface PlaceStateOut {
  readonly place: "store" | "backups" | "residue";
  readonly state: "logically_deleted" | "physically_deleted" | "retained" | "expired";
  readonly since: Instant;
  readonly due?: Instant;
  readonly overdue?: true;
  readonly deferred_to_next_start?: true;
  readonly managed?: boolean;
  readonly missing?: readonly ("pg_maintain" | "pg_checkpoint" | "pg_switch_wal" | "wal_recycle")[];
}

/** Each place's state of deletion `id` now. */
export type DeletionStates = (tx: ReadTx, id: string) => Promise<readonly PlaceStateOut[]>;

export interface DeletionItemOut {
  readonly id: ItemId;
  readonly item_ver: string;
  readonly type: "deletion";
  readonly status: "open" | "resolved";
  readonly slot: string;
  readonly sv: number;
  readonly reason: "request";
  readonly opened_at: Instant;
  readonly opened_by: Actor;
  readonly decisions: "cancel"[];
  readonly resolution?:
    | { decision: "cancel"; seq: number; at: Instant; actor: Actor }
    | { executed: true; seq: number; at: Instant; reason: TombstoneReason };
  readonly kind: "privacy";
  readonly expires_at: Instant;
  readonly overdue?: true;
  readonly totals: { sources: number; rows: number; derived: number };
  readonly states: readonly PlaceStateOut[];
}

/**
 * The number of derived writes (`write.derived`, one for each derived partition) of the operation
 * the event at `seq` is in: what a deletion's replayed receipt and its item give as
 * `totals.derived`. Their headers stay through the deletion's execution.
 */
export async function derivedWritesOf(tx: ReadTx, seq: number): Promise<number> {
  const r = await tx.query<{ n: unknown }>(
    `SELECT count(*) AS n FROM log_events
       WHERE type = 'write.derived' AND op = (SELECT op FROM log_events WHERE seq = $1)`,
    [seq],
  );
  return Number(r.rows[0]?.n ?? 0);
}

/** The deletion item `id` as the caller sees it, with its version's operation; undefined: none. */
export async function deletionItemOf(
  tx: ReadTx,
  o: {
    readonly id: string;
    readonly slots: readonly VisibleSlot[];
    readonly restore: number;
    readonly now: Instant;
    readonly states: DeletionStates;
  },
): Promise<
  { readonly out: DeletionItemOut; readonly versionOp: number; readonly slotId: string } | undefined
> {
  const r = await tx.query<{
    state: string;
    due_at: string;
    confirmed_seq: unknown;
    at: string;
    actor: string;
    slot: string;
  }>(
    `SELECT d.state, d.due_at, d.confirmed_seq, e.at, e.actor, e.slot FROM deletions d
       JOIN log_events e ON e.seq = d.confirmed_seq WHERE d.id = $1 AND d.kind = 'privacy'`,
    [o.id],
  );
  const d = r.rows[0];
  if (d === undefined) return undefined;
  const slot = o.slots.find((s) => s.slot === d.slot);
  if (slot === undefined || !wholeSlot(slot)) return undefined;
  const confirmed = Number(d.confirmed_seq);
  // Its confirmation's metadata blocks (`target`: the sources; `results/<k>/target`: each row),
  // and what closed it, by its `target` naming the deletion.
  const blocks = await tx.query<{ path: string; body: string }>(
    `SELECT path, body FROM log_content WHERE seq = $1 AND body IS NOT NULL
       AND (path = 'target' OR path LIKE 'results/%/target')`,
    [confirmed],
  );
  let sources = 0;
  let rows = 0;
  for (const b of blocks.rows) {
    if (b.path === "target") {
      sources = ((JSON.parse(b.body) as { sources?: unknown[] }).sources ?? []).length;
    } else rows++;
  }
  const closing = await tx.query<{
    seq: unknown;
    type: string;
    at: string;
    actor: string;
    body: string;
  }>(
    `SELECT e.seq, e.type, e.at, e.actor, c.body FROM log_events e
       JOIN log_content c ON c.seq = e.seq AND c.path = 'target' AND c.body IS NOT NULL
       WHERE e.type IN ('deletion.cancelled', 'deletion.executed') AND e.seq > $1
         AND (c.body::jsonb ->> 'deletion') = $2
       ORDER BY e.seq LIMIT 1`,
    [confirmed, o.id],
  );
  const c = closing.rows[0];
  const who = await actors(tx, [d.actor, ...(c !== undefined ? [c.actor] : [])]);
  const actorOf = (p: string): Actor =>
    who.get(p) ?? { kind: p === "system" ? "system" : "user", id: p, name: p };
  const versionOp = c !== undefined ? Number(c.seq) : confirmed;
  const open = c === undefined;
  const sv = open ? slot.sv : closedItemVersion(await slotVersions(tx, slot.slot), versionOp).sv;
  const inGrace = Date.parse(o.now) < Date.parse(d.due_at);
  const resolution =
    c === undefined
      ? undefined
      : c.type === "deletion.cancelled"
        ? {
            decision: "cancel" as const,
            seq: Number(c.seq),
            at: c.at as Instant,
            actor: actorOf(c.actor),
          }
        : {
            executed: true as const,
            seq: Number(c.seq),
            at: c.at as Instant,
            reason: (JSON.parse(c.body) as { reason: TombstoneReason }).reason,
          };
  return {
    versionOp,
    slotId: slot.slot,
    out: {
      id: o.id as ItemId,
      item_ver: itemVer(o.id, versionOp, o.restore),
      type: "deletion",
      status: open ? "open" : "resolved",
      slot: slot.name,
      sv,
      reason: "request",
      opened_at: d.at as Instant,
      opened_by: actorOf(d.actor),
      decisions: open && inGrace ? ["cancel"] : [],
      ...(resolution !== undefined ? { resolution } : {}),
      kind: "privacy",
      expires_at: d.due_at as Instant,
      ...(open && !inGrace ? { overdue: true as const } : {}),
      totals: { sources, rows, derived: await derivedWritesOf(tx, confirmed) },
      states: await o.states(tx, o.id),
    },
  };
}
