// The connection state in the anchor store (docs/zh-CN/spec/03-data-model/03-deletion.md «连接状态：
// 恢复备份不让吊销与范围变化失效»; 02-architecture §4 `openTenant` step 4, §8 the restore flow):
//
// - corrected from the log when a tenant opens (`correctConnectionState`), in the write
//   transaction that reconciles the deletion registry: a revocation or a change of range writes the
//   anchor before its transaction commits, holding the tenant's write lock, and advances the high
//   water mark once it has committed, so under the lock, past the high water check, an anchor
//   entry the log does not have is one whose transaction never committed;
// - put back by the restore flow (`reapplyConnectionState`), after `tenant.restored` and before
//   the deletions are made up: what the anchor has and the restored log lacks is appended by
//   `system` with `trigger: "restore"`, all in one transaction. Each event is an operation of its
//   own: principal events are head events only (09-event-format §5.3). A revocation is at `v` = 2.
//
// Only revocations and changes of range are kept: they take access back. An issue or a rename
// after the backup is lost with it, as any write after the backup is.

import type { Instant, Seq } from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf } from "../apply/index.ts";
import { appendOperation, type NewEvent } from "../log/index.ts";
import { RULESET_VERSION } from "../rules/version.ts";
import type { AnchorStore, PrincipalEntry, TenantId } from "../store/anchor.ts";
import type { ReadTx, Tx } from "../store/ports.ts";
import { RestoreRefusal } from "./errors.ts";
import { stateEntry } from "./principals.ts";

/** A connection as the restored or current log has it. */
interface LoggedConnection {
  readonly id: string;
  readonly name: string;
  readonly state: PrincipalEntry["state"];
  readonly scopes: readonly string[];
  /** The stored range; absent: all. */
  readonly slots?: readonly string[];
}

async function loggedConnection(tx: ReadTx, id: string): Promise<LoggedConnection | undefined> {
  const r = await tx.query<{
    name: string | null;
    state: PrincipalEntry["state"];
    scopes: string | null;
    slots: string | null;
  }>("SELECT name, state, scopes, slots FROM principals WHERE id = $1 AND kind = 'connection'", [
    id,
  ]);
  const row = r.rows[0];
  if (row === undefined) return undefined;
  return {
    id,
    name: row.name ?? id,
    state: row.state,
    scopes: JSON.parse(row.scopes ?? "[]") as string[],
    ...(row.slots === null ? {} : { slots: JSON.parse(row.slots) as string[] }),
  };
}

/** The connections the log has a `principal.revoked` or `principal.scope_changed` of, ascending. */
async function changedConnections(tx: ReadTx): Promise<string[]> {
  const r = await tx.query<{ body: string }>(
    `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'principal'
      WHERE e.type IN ('principal.revoked', 'principal.scope_changed') AND c.body IS NOT NULL`,
  );
  const ids = new Set(r.rows.map((x) => (JSON.parse(x.body) as { principal: string }).principal));
  return [...ids].sort();
}

/**
 * The `seq` of the log's last change of range of a connection, 0 for none. Read from the `principal`
 * block, metadata, which no deletion clears. One that is not there all the same (a damaged log) does
 * not say whose change it was, and counts as every connection's: passed over, a slot taken back
 * could be given again.
 */
async function lastRangeChanges(tx: ReadTx): Promise<(id: string) => number> {
  const r = await tx.query<{ seq: unknown; body: string | null }>(
    `SELECT e.seq, c.body FROM log_events e LEFT JOIN log_content c ON c.seq = e.seq AND c.path = 'principal'
      WHERE e.type = 'principal.scope_changed' ORDER BY e.seq`,
  );
  let unknown = 0;
  const last = new Map<string, number>();
  for (const x of r.rows) {
    if (x.body === null) unknown = Number(x.seq);
    else last.set((JSON.parse(x.body) as { principal: string }).principal, Number(x.seq));
  }
  return (id) => Math.max(unknown, last.get(id) ?? 0);
}

/** The slots two ranges both have; absent: all. */
const inBoth = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  a === undefined ? b : b === undefined ? a : a.filter((x) => b.includes(x));

const entryOf = (c: LoggedConnection): PrincipalEntry =>
  stateEntry(c.id, c.state, c.scopes, c.slots);

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  a === undefined || b === undefined
    ? a === b
    : a.length === b.length && a.every((x, i) => x === b[i]);

const sameEntry = (a: PrincipalEntry, b: PrincipalEntry) =>
  a.state === b.state && sameList(a.scopes, b.scopes) && sameList(a.slots, b.slots);

/**
 * `openTenant` step 4, the connection state: every connection the log has a revocation or a
 * change of range of gets the log's state in the anchor, added when missing and replaced when it
 * differs; so does every connection the anchor has an entry of and the log has, without any such
 * event (a revocation or a change of range that failed before its transaction committed). Entries
 * of connections the log does not have stay. Called in a write transaction of the tenant (the
 * deletion registry's reconciling); the connections corrected, ascending.
 *
 * Safe because a committed revocation or change of range advances the high water mark to its seq
 * (`advanceAfterCommit`): a log that went back past one fails the high water check before this
 * runs, so an anchor entry the log lacks here is one whose transaction never committed.
 */
export async function correctConnectionState(
  tx: ReadTx,
  anchor: AnchorStore,
  tenant: TenantId,
): Promise<string[]> {
  const held = new Map((await anchor.read(tenant)).principals.map((e) => [e.principal, e]));
  const corrected: string[] = [];
  const ids = [...new Set([...(await changedConnections(tx)), ...held.keys()])].sort();
  for (const id of ids) {
    const logged = await loggedConnection(tx, id);
    if (logged === undefined) continue;
    const entry = entryOf(logged);
    const now = held.get(id);
    if (now !== undefined && sameEntry(now, entry)) continue;
    await anchor.putPrincipal(tenant, entry);
    corrected.push(id);
  }
  return corrected;
}

/** A connection the restore flow put back. */
export interface ReappliedConnection {
  readonly id: string;
  /** Its name in the restored log. */
  readonly name: string;
}

export interface ReappliedState {
  /** Connections revoked again: the anchor has them revoked, the restored log did not. */
  readonly revoked: readonly ReappliedConnection[];
  /** Connections whose range the anchor's replaced: the restored log had another. */
  readonly ranges: readonly ReappliedConnection[];
}

/** Why the restore flow cannot put the connection state back. */
export class ConnectionStateError extends RestoreRefusal {
  readonly code = "connection_state_impossible";
  /** The connections the anchor has disabled and the restored log has active. */
  readonly connections: readonly string[];
  constructor(connections: readonly string[]) {
    super(
      `the anchor has connections disabled that the restored log has active: ${connections.join(", ")}`,
    );
    this.name = "ConnectionStateError";
    this.connections = connections;
  }
}

/** The slots of `ids` the log has and has not removed, ascending. */
async function existingSlots(tx: ReadTx, ids: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const id of [...new Set(ids)].sort()) {
    if ((await tx.query("SELECT 1 FROM slots WHERE id = $1", [id])).rows.length > 0) out.push(id);
  }
  return out;
}

/**
 * The anchor's entries normal running cannot have left against the restored log (03-deletion
 * «Connection state», the table there: disabled in the anchor, active in the log): the restore flow
 * refuses on them before it begins, changing nothing (`ConnectionStateError`).
 */
export async function impossibleConnections(
  tx: ReadTx,
  entries: readonly PrincipalEntry[],
): Promise<string[]> {
  const out: string[] = [];
  for (const entry of entries) {
    if (entry.state !== "disabled") continue;
    const logged = await loggedConnection(tx, entry.principal);
    if (logged?.state === "active") out.push(logged.id);
  }
  return out;
}

/**
 * The restore flow's step after `tenant.restored`: each anchor entry against the restored log, by
 * 03-deletion «Connection state» (the table there), the events wanted appended in this transaction. A
 * re-entry after they committed finds nothing to append. An entry normal running cannot have left
 * is refused before the flow begins (`impossibleConnections`); none is acted on here.
 *
 * `known`: the high water the restore numbered on from. A change of range writes the anchor before
 * it commits, so an anchor store that has seen a `seq` has every change up to it. The log's last
 * change of a connection's range past `known` is one the anchor store may not have: it may be the
 * older of the two (put back from an earlier backup), and the connection gets the slots both have.
 * Its anchor entry is narrowed to them too, whether or not the log needs an event: a further restore
 * before the next opening finds the high water past the change, and takes the entry as it is.
 */
export async function reapplyConnectionState(
  tx: Tx,
  anchor: AnchorStore,
  tenant: TenantId,
  now: Instant,
  known: Seq,
): Promise<ReappliedState> {
  const entries = (await anchor.read(tenant)).principals;
  const events: { event: NewEvent; who: ReappliedConnection; kind: "revoked" | "ranges" }[] = [];
  const ctx = { now, ruleset_version: RULESET_VERSION };
  const lastChange = await lastRangeChanges(tx);
  for (const entry of entries) {
    const logged = await loggedConnection(tx, entry.principal);
    // Not in the restored log: it cannot authenticate. Revoked there: a revocation stays.
    if (logged === undefined || logged.state === "revoked") continue;
    const who = { id: logged.id, name: logged.name };
    if (entry.state === "revoked") {
      // Disabled in the restored log: no revocation of a disabled principal (09 §5.3), and it
      // cannot authenticate either.
      if (logged.state === "disabled") continue;
      events.push({
        kind: "revoked",
        who,
        event: {
          type: "principal.revoked",
          // `v` = 2: a kernel that knows only `v` = 1 does not accept this trigger (09 §1.6).
          v: 2,
          trigger: "restore",
          blocks: { ctx, principal: { principal: logged.id } },
        },
      });
      continue;
    }
    if (entry.state === "disabled") continue;
    // Active in the anchor; disabled in the log is narrower: left as it is.
    if (logged.state !== "active") continue;
    const held = entry.slots === undefined ? undefined : await existingSlots(tx, entry.slots);
    const current = logged.slots === undefined ? undefined : await existingSlots(tx, logged.slots);
    const older = lastChange(entry.principal) > known;
    const target = older ? inBoth(held, current) : held;
    // Before the commit, as a change of range does: stopped in between, the slots both have are the same.
    if (older && target !== undefined && !sameList(target, held))
      await anchor.putPrincipal(tenant, { ...entry, slots: target });
    if (sameList(target, current)) continue;
    events.push({
      kind: "ranges",
      who,
      event: {
        type: "principal.scope_changed",
        trigger: "restore",
        blocks: {
          ctx,
          principal: {
            principal: logged.id,
            // At `v` = 2, or 3 with `saveslot.artifact` (09 §5.3 «Versions»), scopes stay as issued:
            // the restored log's.
            scopes: [...logged.scopes],
            ...(target === undefined ? {} : { slots: target }),
          },
        },
      },
    });
  }
  for (const e of events) {
    const op = await appendOperation(tx, { actor: "system", now, events: [e.event] });
    await applyEvents(tx, eventsOf(op));
  }
  return {
    revoked: events.filter((e) => e.kind === "revoked").map((e) => e.who),
    ranges: events.filter((e) => e.kind === "ranges").map((e) => e.who),
  };
}
