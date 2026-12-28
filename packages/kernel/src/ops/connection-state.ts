// The connection state in the anchor store (docs/zh-CN/spec/03-data-model/03-deletion.md «连接状态：
// 恢复备份不让吊销与范围变化失效»; 02-architecture §4 `openTenant` step 4, §8 the restore flow):
//
// - corrected from the log when a tenant opens (`correctConnectionState`), in the write
//   transaction that reconciles the deletion registry: a revocation or a change of range writes the
//   anchor before its transaction commits, holding the tenant's write lock, and advances the high
//   water mark once it has committed, so under the lock, past the high water check, an anchor
//   entry the log does not have is one whose transaction never committed;
// - brought up to the restored log by the restore flow first (`catchUpConnectionState`), where the
//   anchor store may be the older of the two;
// - then put back by it (`reapplyConnectionState`), after `tenant.restored` and before
//   the deletions are made up: what the anchor has and the restored log lacks is appended by
//   `system` with `trigger: "restore"`, all in one transaction. Each event is an operation of its
//   own: principal events are head events only (09-event-format §5.3). A revocation is at `v` = 2.
//
// Only revocations and changes of range (and of a member's scopes) are kept: they take access back.
// Connections and members go by the same rules. An issue, a member's registration or a rename
// after the backup is lost with it, as any write after the backup is.

import type { Instant } from "@fluxvita/saveslot-contract-core";
import { applyEvents, eventsOf } from "../apply/index.ts";
import { appendOperation, type NewEvent } from "../log/index.ts";
import { RULESET_VERSION } from "../rules/version.ts";
import type { AnchorStore, PrincipalEntry, TenantId } from "../store/anchor.ts";
import type { ReadTx, Tx } from "../store/ports.ts";
import { RestoreRefusal } from "./errors.ts";
import { stateEntry } from "./principals.ts";

/** A connection or a member as the restored or current log has it. */
interface LoggedPrincipal {
  readonly id: string;
  readonly kind: "connection" | "member";
  readonly name: string;
  readonly state: PrincipalEntry["state"];
  readonly scopes: readonly string[];
  /** The stored range; absent: all. */
  readonly slots?: readonly string[];
}

async function loggedPrincipal(tx: ReadTx, id: string): Promise<LoggedPrincipal | undefined> {
  const r = await tx.query<{
    kind: LoggedPrincipal["kind"];
    name: string | null;
    state: PrincipalEntry["state"];
    scopes: string | null;
    slots: string | null;
  }>(
    `SELECT kind, name, state, scopes, slots FROM principals
      WHERE id = $1 AND kind IN ('connection', 'member')`,
    [id],
  );
  const row = r.rows[0];
  if (row === undefined) return undefined;
  return {
    id,
    kind: row.kind,
    name: row.name ?? id,
    state: row.state,
    scopes: JSON.parse(row.scopes ?? "[]") as string[],
    ...(row.slots === null ? {} : { slots: JSON.parse(row.slots) as string[] }),
  };
}

/**
 * The connections and members the log has a `principal.revoked` or `principal.scope_changed` of,
 * ascending, each with the `seq` of its last. Read from the `principal` block, metadata, which no
 * deletion clears. One that is not there all the same (a damaged log) does not say whose change it
 * was, and counts as that of every one of them: passed over, access taken back could be given
 * again.
 */
async function lastChanges(tx: ReadTx) {
  const r = await tx.query<{ seq: unknown; body: string | null }>(
    `SELECT e.seq, c.body FROM log_events e LEFT JOIN log_content c ON c.seq = e.seq AND c.path = 'principal'
      WHERE e.type IN ('principal.revoked', 'principal.scope_changed') ORDER BY e.seq`,
  );
  const last = new Map<string, number>();
  let every: readonly string[] | undefined;
  for (const x of r.rows) {
    const seq = Number(x.seq);
    if (x.body !== null) {
      last.set((JSON.parse(x.body) as { principal: string }).principal, seq);
      continue;
    }
    every ??= (
      await tx.query<{ id: string }>(
        "SELECT id FROM principals WHERE kind IN ('connection', 'member')",
      )
    ).rows.map((c) => c.id);
    for (const id of every) last.set(id, seq);
  }
  return new Map([...last].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** What two lists both have; absent: all. */
const inBoth = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  a === undefined ? b : b === undefined ? a : a.filter((x) => b.includes(x));

const entryOf = (c: LoggedPrincipal): PrincipalEntry =>
  stateEntry(c.id, c.state, c.scopes, c.slots);

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  a === undefined || b === undefined
    ? a === b
    : a.length === b.length && a.every((x, i) => x === b[i]);

const sameEntry = (a: PrincipalEntry, b: PrincipalEntry) =>
  a.state === b.state && sameList(a.scopes, b.scopes) && sameList(a.slots, b.slots);

/**
 * `openTenant` step 4, the connection state: every connection and member the log has a revocation
 * or a change of gets the log's state in the anchor, added when missing and replaced when it
 * differs; so does every one the anchor has an entry of and the log has, without any such event (a
 * revocation or a change of range that failed before its transaction committed). Entries of
 * principals the log does not have stay. Called in a write transaction of the tenant (the deletion
 * registry's reconciling); the principals corrected, ascending.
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
  const corrected: PrincipalEntry[] = [];
  const ids = [...new Set([...(await lastChanges(tx)).keys(), ...held.keys()])].sort();
  for (const id of ids) {
    const logged = await loggedPrincipal(tx, id);
    if (logged === undefined) continue;
    const entry = entryOf(logged);
    const now = held.get(id);
    if (now !== undefined && sameEntry(now, entry)) continue;
    corrected.push(entry);
  }
  await anchor.putPrincipals(tenant, corrected);
  return corrected.map((e) => e.principal);
}

/** A connection or a member the restore flow put back. */
export interface ReappliedPrincipal {
  readonly id: string;
  /** Its name in the restored log. */
  readonly name: string;
}

export interface ReappliedState {
  /** Connections revoked again: the anchor has them revoked, the restored log did not. */
  readonly revoked: readonly ReappliedPrincipal[];
  /** Connections whose range the anchor's replaced: the restored log had another. */
  readonly ranges: readonly ReappliedPrincipal[];
  /** The same of members, a member's scopes being put back with its range. */
  readonly members: {
    readonly revoked: readonly ReappliedPrincipal[];
    readonly changed: readonly ReappliedPrincipal[];
  };
}

/** Why the restore flow cannot put the connection state back. */
export class ConnectionStateError extends RestoreRefusal {
  readonly code = "connection_state_impossible";
  /** The connections and members of those entries. */
  readonly principals: readonly string[];
  constructor(principals: readonly string[]) {
    super(
      `the anchor has these disabled while the restored log has them active, or a connection with other scopes than the restored log's: ${principals.join(", ")}`,
    );
    this.name = "ConnectionStateError";
    this.principals = principals;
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
 * «Connection state», the table there: disabled in the anchor, active in the log; or a connection's
 * scopes not the log's, which never change): the restore flow refuses on them before it begins,
 * changing nothing (`ConnectionStateError`).
 */
export async function impossibleStates(
  tx: ReadTx,
  entries: readonly PrincipalEntry[],
): Promise<string[]> {
  const out: string[] = [];
  for (const entry of entries) {
    const logged = await loggedPrincipal(tx, entry.principal);
    if (logged === undefined) continue;
    if (
      (entry.state === "disabled" && logged.state === "active") ||
      (logged.kind === "connection" && !sameList(entry.scopes, logged.scopes))
    )
      out.push(logged.id);
  }
  return out;
}

/**
 * The restore flow's step before `tenant.restored` and before the high water mark moves: the anchor
 * store brought up to what the restored log knows and it may not (03-deletion «When the connection
 * state may be the older side»). A revocation or a change of range writes the anchor before it
 * commits, so an anchor store has every change up to its own mark. A connection or a member whose
 * last change in the log is past it: revoked there, its entry is; with no entry, it gets the log's;
 * otherwise the slots both have, and the scopes. Never wider than the entry was. The mark, not the
 * larger number the restore numbers on from: that one counts a `seq` the deletion register only
 * names, which a change of range may have taken since. Stopped, the next run finds the mark where
 * it was, or these entries.
 *
 * What an earlier run of the same restore put back (`reapplyConnectionState`) is past the mark too,
 * and changes nothing: the entry and the log agree there but for slots the log does not have, which
 * the tenant's next opening takes off the entry as well (stopped again, and a newer copy that has
 * such a slot put back, the connection goes without it: less, never more). It is not told apart by
 * the restore's own event: an anchor store backed up while the restore ran lacks what the user
 * changed once it ended.
 */
export async function catchUpConnectionState(
  tx: ReadTx,
  anchor: AnchorStore,
  tenant: TenantId,
): Promise<void> {
  const { highWater, principals } = await anchor.read(tenant);
  const held = new Map(principals.map((e) => [e.principal as string, e]));
  const wanted: PrincipalEntry[] = [];
  for (const [id, seq] of await lastChanges(tx)) {
    if (seq <= highWater) continue;
    const logged = await loggedPrincipal(tx, id);
    // Disabled in the log is narrower than an active entry already, and is left so (the table).
    if (logged === undefined || logged.state === "disabled") continue;
    const entry = held.get(id);
    if (entry !== undefined && entry.state !== "active") continue;
    const asLogged = entry === undefined || logged.state === "revoked";
    const slots = asLogged ? logged.slots : inBoth(entry.slots, logged.slots);
    const scopes = asLogged ? logged.scopes : (inBoth(entry.scopes, logged.scopes) ?? []);
    const next = stateEntry(id, logged.state, scopes, slots);
    if (entry === undefined || !sameEntry(entry, next)) wanted.push(next);
  }
  await anchor.putPrincipals(tenant, wanted);
}

/**
 * The restore flow's step after `tenant.restored`: each anchor entry against the restored log, by
 * 03-deletion «Connection state» (the table there), the events wanted appended in this transaction. A
 * re-entry after they committed finds nothing to append. An entry normal running cannot have left
 * is refused before the flow begins (`impossibleStates`); none is acted on here. The connections
 * come first and the members last, as at a member's ordinary revocation.
 */
export async function reapplyConnectionState(
  tx: Tx,
  anchor: AnchorStore,
  tenant: TenantId,
  now: Instant,
): Promise<ReappliedState> {
  const entries = (await anchor.read(tenant)).principals;
  const events: {
    event: NewEvent;
    who: ReappliedPrincipal;
    of: LoggedPrincipal["kind"];
    did: "revoked" | "changed";
  }[] = [];
  const ctx = { now, ruleset_version: RULESET_VERSION };
  for (const entry of entries) {
    const logged = await loggedPrincipal(tx, entry.principal);
    // Not in the restored log: it cannot authenticate. Revoked there: a revocation stays.
    if (logged === undefined || logged.state === "revoked") continue;
    const who = { id: logged.id, name: logged.name };
    if (entry.state === "revoked") {
      // Disabled in the restored log: no revocation of a disabled principal (09 §5.3), and it
      // cannot authenticate either.
      if (logged.state === "disabled") continue;
      events.push({
        did: "revoked",
        of: logged.kind,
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
    const target = entry.slots === undefined ? undefined : await existingSlots(tx, entry.slots);
    const current = logged.slots === undefined ? undefined : await existingSlots(tx, logged.slots);
    // A connection's scopes are the log's (`impossibleStates`); a member's are put back both ways.
    if (sameList(target, current) && sameList(entry.scopes, logged.scopes)) continue;
    events.push({
      did: "changed",
      of: logged.kind,
      who,
      event: {
        type: "principal.scope_changed",
        trigger: "restore",
        blocks: {
          ctx,
          principal: {
            principal: logged.id,
            scopes: [...entry.scopes],
            ...(target === undefined ? {} : { slots: target }),
          },
        },
      },
    });
  }
  events.sort((a, b) => Number(a.of === "member") - Number(b.of === "member"));
  for (const e of events) {
    const op = await appendOperation(tx, { actor: "system", now, events: [e.event] });
    await applyEvents(tx, eventsOf(op));
  }
  const put = (of: LoggedPrincipal["kind"], did: "revoked" | "changed") =>
    events.filter((e) => e.of === of && e.did === did).map((e) => e.who);
  return {
    revoked: put("connection", "revoked"),
    ranges: put("connection", "changed"),
    members: { revoked: put("member", "revoked"), changed: put("member", "changed") },
  };
}
