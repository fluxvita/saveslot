// Carrying out a privacy deletion: its tombstone (docs/zh-CN/spec/09-event-format.md §5.9
// «deletion.executed (tombstone)», §3.2 «Deleting a block»; 03-data-model/03-deletion.md «After deletion», «deletion register»).
//
// The tombstone lists the blocks the deletion's confirmation listed, less those an earlier
// tombstone cleared already (§5.9: "块已被更早的墓碑清空的跳过，不重复列"); `apply` clears them and
// what the materialized state derived from them (../apply/deletion.ts `planDeletionExecuted`). It
// is appended by `system`, with the trigger its caller gives: `deletion_expiry` when the grace
// period is over (the due-time scan's), `restore_backfill` in the restore flow, `import` for a
// deletion an export held as placeholders (09-event-format §5.2). The tenant's
// transaction commits first, then the registry entry becomes `executed`; normal opening's
// reconciliation covers a crash between the two (registry `pending` × log `executed`).
//
// Whether the deletion is due is the caller's to decide: this carries out the pending deletion it
// is given.

import type { JsonValue, Seq, TenantId } from "@fluxvita/saveslot-contract-core";
import { physicalTablesOf } from "../apply/apply.ts";
import { endAsLogged, settleFromLog } from "../apply/from-log.ts";
import { applyEvents, eventsOf } from "../apply/index.ts";
import type { PhysicalTable } from "../apply/model.ts";
import type { NewEvent } from "../log/build.ts";
import { appendOperation } from "../log/log.ts";
import type { AnchorStore } from "../store/anchor.ts";
import { touchedByDeletion } from "../store/erased.ts";
import { clearedCells, outlivingCells } from "../store/given-cells.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { rawContentOf } from "../store/readable-content.ts";
import { releaseMarks } from "../write/affected-reads.ts";
import { WriteError } from "../write/errors.ts";
import { advanceToEnd } from "./high-water.ts";

/** Why a tombstone is written (09 §5.9 `target.reason`), with the trigger of its operation. */
export type ExecutionReason =
  | { readonly reason: "expiry"; readonly trigger: "deletion_expiry" }
  | { readonly reason: "restore_backfill"; readonly trigger: "restore_backfill" }
  | { readonly reason: "import_placeholder"; readonly trigger: "import" };

/** The tombstone's positions: the confirmation's, less those already cleared. */
async function positionsToClear(tx: ReadTx, confirmed: Seq): Promise<{ seq: Seq; path: string }[]> {
  const r = await tx.query<{ body: string }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions' AND body IS NOT NULL",
    [confirmed],
  );
  const listed = JSON.parse(r.rows[0]?.body ?? "[]") as { seq: Seq; path: string }[];
  if (listed.length === 0) return [];
  const removed = await tx.query<{ seq: unknown; path: string }>(
    `SELECT c.seq, c.path FROM ${rawContentOf("$1", "x.removed_by IS NOT NULL")} c`,
    [[...new Set(listed.map((p) => p.seq))]] as never,
  );
  const gone = new Set(removed.rows.map((x) => `${Number(x.seq)} ${x.path}`));
  return listed.filter((p) => !gone.has(`${p.seq} ${p.path}`)).map((p) => ({ ...p }));
}

/**
 * Appends pending deletion `id`'s tombstone in `tx` and applies it; returns its seq. Refuses a
 * deletion not pending (`inconsistent`) and a whole slot's (`not_implemented`: its tombstone is
 * `appendWholeSlotTombstone`'s, ./slot-deletion-execute.ts, for the due execution, a restore's
 * backfill and an import's placeholder alike). The registry is the caller's to write.
 */
export async function appendTombstone(
  tx: Tx,
  input: { readonly id: string; readonly now: string; readonly why: ExecutionReason },
): Promise<Seq> {
  const row = await pendingRow(tx, input.id);
  if (row === undefined || row.state !== "pending") {
    throw new WriteError("internal", `no pending deletion ${input.id} to carry out`, {
      reason: "inconsistent",
    });
  }
  const confirmed = Number(row.confirmed_seq) as Seq;
  const positions = await positionsToClear(tx, confirmed);
  const touched = await touchedTables(tx, confirmed);
  const unsettled = await settleTouched(tx, row.slot, touched, confirmed);
  await refuseOutliving(tx, input.id, touched, confirmed, unsettled);
  const op = await appendOperation(tx, {
    actor: "system" as never,
    now: input.now as never,
    events: [
      {
        type: "deletion.executed",
        trigger: input.why.trigger,
        slot: row.slot,
        blocks: {
          target: { deletion: input.id, reason: input.why.reason },
          positions: positions as unknown as JsonValue,
        },
      } as NewEvent,
    ],
  });
  // The marks the deletion set aside go, or wait for another deletion on their target; nothing is
  // compared (02-integrity «Querying the reads a correction affects»). The tombstone then drops the
  // stretches of the marks left on what it touched.
  await releaseMarks(tx, input.id);
  try {
    await applyEvents(tx, eventsOf(op));
    await refuseLeft(tx, input.id, touched, op.events[0]?.seq as Seq);
  } catch (e) {
    // Why the rows could not be put right first is why it stopped.
    if (unsettled !== undefined && e instanceof Error) e.cause ??= unsettled;
    throw e;
  }
  return op.events[0]?.seq as Seq;
}

type TouchedTables = readonly {
  readonly table: string;
  readonly id: string;
  readonly physical: readonly PhysicalTable[];
}[];

/** The rows the deletion confirmed at `confirmed` touches, with the physical tables they are in. */
async function touchedTables(tx: ReadTx, confirmed: Seq): Promise<TouchedTables> {
  const { rows } = await touchedByDeletion(tx, confirmed);
  const physical = await physicalTablesOf(tx, new Set(rows.map((x) => x.table)));
  return rows.map((x) => ({ table: x.table, id: x.row, physical: physical.get(x.table) ?? [] }));
}

/** The rows touched, by the physical tables they are in. */
function byTable(touched: TouchedTables): Map<string, { p: PhysicalTable; ids: string[] }> {
  const out = new Map<string, { p: PhysicalTable; ids: string[] }>();
  for (const x of touched)
    for (const p of x.physical) {
      const t = out.get(p.name) ?? { p, ids: [] };
      t.ids.push(x.id);
      out.set(p.name, t);
    }
  return out;
}

/**
 * Puts the rows a tombstone is about to erase from right from the log, where their version cells are
 * not what it gives (03-deletion «The version table when a deletion is executed»): the erasure goes
 * by when a cell was in effect, and would pass by one that is open, or ends, where it should not.
 * Every time, not once it stopped: passed by, a cell stops nothing. First the cells of what earlier
 * deletions cleared go: the log gives none, and no tombstone would reach them again. Rows that
 * cannot be read are left as they are, and the first error is returned: the tables may be right all
 * the same, and the checks before and after the erasure tell.
 */
async function settleTouched(
  tx: Tx,
  slot: string,
  touched: TouchedTables,
  confirmed: Seq,
): Promise<unknown> {
  for (const [name, { ids }] of byTable(touched)) {
    const gone = (await clearedCells(tx, name, ids)).map((c) => c.at);
    if (gone.length > 0) {
      await tx.query(`DELETE FROM "${name}__ver" WHERE ctid = ANY($1::text[]::tid[])`, [
        gone,
      ] as never);
    }
  }
  const inUse = touched.filter((x) => x.physical.some((p) => p.retired === undefined));
  await tx.query("SAVEPOINT settle_touched");
  let failed: unknown;
  try {
    const open = await settleFromLog(tx, slot, inUse, "either");
    const ended = await endAsLogged(tx, slot, inUse, confirmed);
    failed = open.failed ?? ended.failed;
  } catch (e) {
    failed = e;
    await tx.query("ROLLBACK TO SAVEPOINT settle_touched");
  }
  await tx.query("RELEASE SAVEPOINT settle_touched");
  return failed;
}

const wouldLeave = (id: string, n: number, name: string, cause?: unknown) => {
  const e = new WriteError(
    "internal",
    `deletion ${id} would leave ${n} version cells of what it removes in ${name}`,
    { reason: "inconsistent" },
  );
  if (cause !== undefined) e.cause = cause;
  return e;
};

/**
 * Before the erasure, which takes the cells before the confirmation: refuses where one of what the
 * deletion removes, and does not give again, is in effect past it. Asked while the restatements it clears still name their items.
 */
async function refuseOutliving(
  tx: ReadTx,
  id: string,
  touched: TouchedTables,
  confirmed: Seq,
  unsettled: unknown,
): Promise<void> {
  for (const [name, { p, ids }] of byTable(touched)) {
    if (p.retired !== undefined && p.retired <= confirmed) continue;
    const left = (await outlivingCells(tx, name, ids)).filter((c) => c.by === confirmed && !c.kept);
    if (left.length > 0) throw wouldLeave(id, left.length, name, unsettled);
  }
}

/** After it: refuses, and so takes back, one that left a cell of what it cleared. */
async function refuseLeft(
  tx: ReadTx,
  id: string,
  touched: TouchedTables,
  tombstone: Seq,
): Promise<void> {
  for (const [name, { ids }] of byTable(touched)) {
    const left = (await clearedCells(tx, name, ids)).filter((c) => c.by === tombstone);
    if (left.length > 0) throw wouldLeave(id, left.length, name);
  }
}

/** The log's deletion `id`; a whole slot's is refused. */
async function pendingRow(
  tx: ReadTx,
  id: string,
): Promise<
  { state: string; kind: string; confirmed_seq: unknown; slot: string; due_at: string } | undefined
> {
  const d = await tx.query<{
    state: string;
    kind: string;
    confirmed_seq: unknown;
    slot: string;
    due_at: string;
  }>(
    `SELECT d.state, d.kind, d.confirmed_seq, e.slot, d.due_at FROM deletions d
     JOIN log_events e ON e.seq = d.confirmed_seq WHERE d.id = $1`,
    [id],
  );
  const row = d.rows[0];
  // A whole slot's deletion: its tombstone has another form (09-event-format «Deleting a whole slot»:
  // `upto`, `max_ids`, the deletions it closes), written by `executeSlotDeletion`, not here.
  if (row?.kind === "slot") {
    throw new WriteError(
      "internal",
      `deletion ${id} deletes a whole slot; it is carried out by executeSlotDeletion`,
      { reason: "not_implemented" },
    );
  }
  return row;
}

/**
 * Carries out pending deletion `id`: appends its tombstone and applies it, then sets its registry
 * entry to `executed`. Returns the tombstone's seq.
 */
export async function executeDeletion(
  store: TenantStore,
  anchor: AnchorStore,
  input: {
    readonly tenant: TenantId;
    readonly id: string;
    readonly now: string;
    readonly why?: ExecutionReason;
    /**
     * Carry it out only if it is still pending and due by this time (the due-time scan's: what it
     * read before taking the write lock may have been carried out or cancelled since). Without
     * it, a deletion not pending is refused.
     */
    readonly ifDueBy?: string;
    /** Told when the high water mark could not be advanced after the commit (`AfterCommit`). */
    readonly onHighWaterError?: ((error: unknown) => void) | undefined;
  },
): Promise<{ readonly seq: Seq } | undefined> {
  const why = input.why ?? { reason: "expiry", trigger: "deletion_expiry" };
  const seq = await store.write(async (tx) => {
    if (input.ifDueBy !== undefined) {
      const row = await pendingRow(tx, input.id);
      if (row?.state !== "pending" || Date.parse(row.due_at) > Date.parse(input.ifDueBy)) {
        return undefined;
      }
    }
    return appendTombstone(tx, { id: input.id, now: input.now, why });
  });
  if (seq === undefined) return undefined;
  // Committed: the registry entry is executed. A failure here is left to reconciliation.
  try {
    const a = await anchor.read(input.tenant);
    const entry = a.deletions.find((x) => x.deletion === input.id);
    if (entry !== undefined)
      await anchor.putDeletion(input.tenant, { ...entry, state: "executed" });
  } catch {
    // Normal opening's reconciliation moves pending to executed (the log has the tombstone).
  }
  await advanceToEnd(store, anchor, input.tenant, input);
  return { seq };
}
