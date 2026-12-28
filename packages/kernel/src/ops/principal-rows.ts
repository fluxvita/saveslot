// What the operations on principals share (./principals.ts for connections, ./members.ts for
// members): their rows in `principals`, the checks of a name and a slot range, and appending one
// principal event as an operation. Not exported from the package.

import type { JsonValue, PrincipalId, Scope, SlotId } from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf } from "../apply/index.ts";
import { appendOperation, type NewEvent, noteEffect, restoresOf } from "../log/index.ts";
import { RULESET_VERSION } from "../rules/version.ts";
import type { PrincipalEntry } from "../store/anchor.ts";
import type { ReadTx, Tx } from "../store/ports.ts";
import type { OpsContext } from "./context.ts";
import { OpsError } from "./errors.ts";

export interface Row {
  id: string;
  kind: string;
  name: string | null;
  scopes: string | null;
  slots: string | null;
  via: string | null;
  client: string | null;
  state: "active" | "revoked" | "disabled";
  registered_seq: unknown;
  created_at: string;
  revoked_at: string | null;
  issuer: string | null;
  issuer_name: string | null;
}

/** The principals' columns, with the times of their registration and revocation, and the issuer's name. */
export const PRINCIPALS = `SELECT p.*, r.at AS created_at,
  (SELECT e.at FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'principal'
   WHERE e.type = 'principal.revoked' AND c.body IS NOT NULL
     AND (c.body::jsonb ->> 'principal') = p.id
   ORDER BY e.seq DESC LIMIT 1) AS revoked_at,
  (SELECT i.name FROM principals i WHERE i.id = p.issuer) AS issuer_name
  FROM principals p JOIN log_events r ON r.seq = p.registered_seq`;

export async function principal(tx: ReadTx, id: string): Promise<Row | undefined> {
  const r = await tx.query<Row>(`${PRINCIPALS} WHERE p.id = $1`, [id]);
  return r.rows[0];
}

/**
 * Whether another connection or member already holds `name` (revoked and disabled ones included): in
 * the history one name is one principal.
 */
export async function nameTaken(tx: ReadTx, name: string, except?: string): Promise<boolean> {
  // Code point comparison: the column's collation is "C" (UTF-8 bytes order and equality).
  const r = await tx.query(
    "SELECT 1 FROM principals WHERE kind IN ('connection', 'member') AND name = $1 AND id <> $2",
    [name, except ?? ""],
  );
  return r.rows.length > 0;
}

export function duplicateName(): OpsError {
  return new OpsError("invalid_argument", "another connection or member has this name", {
    reason: "duplicate_name",
    param: "name",
  });
}

/** Appends `event` as an operation of its own; its operation number. */
export async function commit(
  tx: Tx,
  ctx: OpsContext,
  actor: PrincipalId,
  event: NewEvent,
): Promise<number> {
  const op = await appendOperation(tx, { actor, now: ctx.now, events: [event] });
  await applyEvents(tx, eventsOf(op));
  return op.op;
}

/** `result`, noted as appending the operation `seq` (log/effect.ts). */
export async function appended<T>(store: object, tx: ReadTx, result: T, seq: number): Promise<T> {
  return noteEffect(result, { effect: "appended", seq, restores: await restoresOf(store, tx) });
}

export const ctxBlock = (ctx: OpsContext): JsonValue => ({
  now: ctx.now,
  ruleset_version: RULESET_VERSION,
});

export async function slotsOf(
  tx: ReadTx,
  ctx: OpsContext,
  given: readonly SlotId[] | undefined,
): Promise<SlotId[] | undefined> {
  if (given === undefined) return undefined;
  if (given.length === 0) {
    throw new OpsError("invalid_argument", "slots is empty", {
      reason: "empty_slots",
      param: "slots",
    });
  }
  const unique = [...new Set(given)].sort();
  for (const slot of unique) {
    const visible =
      ctx.visibility.kind === "all" || ctx.visibility.slots.some((s) => s.slot === slot);
    // A slot frozen by a whole slot's deletion is no slot (09 §5.9 «Deleting a whole slot»).
    const exists =
      (await tx.query("SELECT 1 FROM slots WHERE id = $1 AND frozen_by IS NULL", [slot])).rows
        .length > 0;
    if (!visible || !exists) {
      throw new OpsError("not_found", `no slot ${slot}`, { reason: "slot", param: "slots" });
    }
  }
  return unique;
}

export const sameRange = (a: readonly SlotId[] | "all", b: readonly SlotId[] | "all") =>
  a === "all" || b === "all" ? a === b : a.length === b.length && a.every((x) => b.includes(x));

/** The slots of `ids` that are not removed, ascending; one frozen by a whole slot's deletion is not. */
export async function notRemoved(tx: ReadTx, ids: readonly SlotId[]): Promise<SlotId[]> {
  const out: SlotId[] = [];
  for (const id of [...ids].sort()) {
    const r = await tx.query("SELECT 1 FROM slots WHERE id = $1", [id]);
    if (r.rows.length > 0) out.push(id);
  }
  return out;
}
