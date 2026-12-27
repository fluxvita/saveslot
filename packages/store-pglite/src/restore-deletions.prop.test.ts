// The restore flow's deletion step against the reference evaluator (03-deletion «恢复流程里以登记为准，
// 补日志»; 02-architecture §8): the row histories of the delete-log properties are written into
// storage, then one to three of the sources their writes cite are deleted in turn, each confirmed
// with its registry entry written as the confirmation writes it, and in about half the samples one
// still pending is withdrawn by the cancellation's own entry (`cancelDeletion`). A backup is cut
// before one of these deletion actions, chosen at random, or after the last; in about half the
// samples the deletions due are then carried out (`runDueDeletions`). The backup is put back into a
// second store, and the restore flow runs on it with the live tenant's anchor (`restoreTenant`).
//
// A restore that went through, its step 4 having appended the confirmations, withdrawals and
// tombstones the backup lacks (an executed deletion the backup has confirmed gets its tombstone; one
// it has not, its confirmation worked out again, due at once, and its tombstone):
//
// - the restored store and the reference evaluator given the restored log (the scenario's ops and
//   the deletion events in the restored log's order) agree, as testing/delete-log-check.fixture.ts compares
//   them: the row as the version table's open cells give it, the source table's items in effect,
//   and the open items by what they hold;
// - so do the restored store and the reference evaluator given the live order of the deletion
//   actions: the restore makes up what the person did after the backup;
// - the restored log replayed into an empty store (`reconcileLog`) gives the same tables and the
//   same reads.
//
// The harness writes no `source.recorded` for the sources the writes cite (a write cites its own
// operation's number): their rows in `sources` are put in both stores here, as recording them would
// (`present`, the deletion events applied after them setting their state), since the restore finds
// a deletion's sources in the restored log through that table. The replay from empty has no such
// rows: the comparison leaves that table out.
//
// A restore this version refuses (`deletion_again_not_implemented`, a deletion or withdrawal to make
// again in a shape refused as a whole) changes nothing, neither the restored store nor the anchor;
// such samples are counted by code. The restores carried through have a floor.

import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendDeletion,
  applyEvents,
  cancelDeletion,
  createOpsContext,
  JudgeError,
  planDeletionOf,
  type ReadTx,
  RestoreError,
  readEvents,
  readTail,
  reconcileDeletionRegistry,
  reconcileLog,
  restoreTenant,
  runDueDeletions,
  WriteError,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { type Decision, SLOT, scenario } from "@fluxvita/saveslot-kernel/testing";
import {
  evaluateLog,
  type LogEntry,
  type Op,
  type TableSchema,
} from "@fluxvita/saveslot-reference";
import { EVENT, propRuns, STATE } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PgliteTenantStore } from "./backend.ts";
import { insertRows } from "./testing/copy-log.fixture.ts";
import {
  citedOf,
  DUE,
  ENTITY,
  fromCells,
  itemsHeld,
  NOW_DELETE,
  openItemsOf,
  ROW,
  readable,
  storedItems,
  TENANT,
  USER,
  WHOLE,
  writeHistory,
} from "./testing/delete-log.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore, snapshot } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 550_000, markInterruptAsFailure: true });

const RUNS = propRuns(60);
// A fixed seed by default, as in the delete-log properties; `PROP_SEED` replays one, the soak runs
// (`PROP_COVERAGE` set) take a fresh one.
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261210
      : undefined;
/** When the deletions due are carried out: past `DUE`. */
const AFTER_DUE = "2026-11-11T07:00:00.000Z";
/** When the restore runs: past the due time, as a restore some days later would. */
const RESTORE_NOW = "2026-11-12T08:00:00.000Z";
const DELETIONS = [7, 8, 9].map((d) => `pi_${String(d).repeat(16)}`);
let newItems = 0;

let live: ReusableStore;
let put: ReusableStore;
let scratch: ReusableStore;
beforeAll(async () => {
  live = await openReusable("saveslot-restore-deletions-prop-live-");
  put = await openReusable("saveslot-restore-deletions-prop-put-");
  scratch = await openReusable("saveslot-restore-deletions-prop-scratch-");
}, 120_000);
afterAll(async () => {
  await live?.close();
  await put?.close();
  await scratch?.close();
}, 120_000);

/** A state table's write for #870's fixed samples: `from`/`to` as `MM-DD`, `"next"`, or open. */
const write870 = (
  op: number,
  seen: number,
  from: string,
  to: string | null,
  fields: Record<string, string>,
  o: { readonly sources?: string } = {},
) => ({
  kind: "write",
  op,
  event: op + 1,
  seen,
  valid: {
    from: { mode: "given", value: `2026-${from}` },
    to:
      to === null
        ? { mode: "open" }
        : to === "next"
          ? { mode: "next_change" }
          : { mode: "given", value: `2026-${to}` },
  },
  fields: Object.fromEntries(
    Object.entries(fields).map(([f, v]) => [f, { value: v, sources: [o.sources ?? `S${op}`] }]),
  ),
  acknowledge: ["overwrite"],
});
const revoke870 = (op: number, seen: number, from: string) => ({
  kind: "revoke",
  op,
  event: op + 1,
  seen,
  valid: { from: { mode: "given", value: `2026-${from}` }, to: { mode: "open" } },
  validSources: [`S${op}`],
});
/** An event table's write for #870's fixed samples. */
const write870e = (op: number, seen: number, fields: Record<string, string>) => ({
  kind: "write",
  op,
  event: op + 1,
  seen,
  fields: Object.fromEntries(
    Object.entries(fields).map(([f, v]) => [f, { value: v, sources: [`S${op}`] }]),
  ),
  acknowledge: ["overwrite"],
});

const both = [
  ["state", STATE, true],
  ["event", EVENT, false],
] as const;

/** The log up to its end now: what a backup taken now holds of it. */
async function backupOf(store: PgliteTenantStore) {
  return store.read(async (tx) => {
    const end = (await readTail(tx))?.seq ?? 0;
    return {
      end,
      events: (await tx.query("SELECT * FROM log_events WHERE seq <= $1 ORDER BY seq", [end])).rows,
      content: (
        await tx.query("SELECT * FROM log_content WHERE seq <= $1 ORDER BY seq, path", [end])
      ).rows,
    };
  });
}
type Backup = Awaited<ReturnType<typeof backupOf>>;

/** The ID of the source at `seq`, in the log and in the register alike. */
const sourceIdOf = (seq: number) => `s_${String(seq).padStart(16, "0")}`;

/** The `sources` rows of the cited sources the log has no `source.recorded` for, as recorded. */
const sourceRows = (seqs: readonly number[]) =>
  seqs.map((seq) => ({
    seq,
    source_id: sourceIdOf(seq),
    kind: "agent_note",
    level: null,
    slot_id: SLOT,
    deletion_state: "present",
  }));

/** The deletion events of `tx`'s log as the reference evaluator takes them, in the log's order. */
async function deletionEntriesOf(
  tx: ReadTx,
  sourcesOf: ReadonlyMap<string, readonly string[]>,
): Promise<LogEntry[]> {
  const end = (await readTail(tx))?.seq ?? 0;
  const out: LogEntry[] = [];
  for (const e of await readEvents(tx, 1, end)) {
    const type = String(e.header["type"]);
    if (!type.startsWith("deletion.")) continue;
    const b = e.blocks.get("target");
    const id = String((b?.state === "present" ? (b.value as { deletion?: string }) : {}).deletion);
    if (type === "deletion.confirmed") {
      out.push({
        kind: "deletion",
        op: e.seq as never,
        id,
        sources: [...(sourcesOf.get(id) ?? [])],
      });
    } else if (type === "deletion.cancelled") {
      out.push({ kind: "cancel", op: e.seq as never, id });
    } else if (type === "deletion.executed") {
      out.push({ kind: "execute", op: e.seq as never, id });
    }
  }
  return out;
}

describe.each(both)("%s table", (_, schema: TableSchema, isState) => {
  const seen = {
    samples: 0,
    referenced: 0,
    skipped: 0,
    /** Samples with at least one deletion action. */
    withDeletions: 0,
    /** Restores carried through and compared. */
    restored: 0,
    /** Of those, restores that appended a confirmation, a withdrawal or a tombstone again. */
    madeUp: 0,
    confirmedAgain: 0,
    cancelledAgain: 0,
    marked: 0,
    executedAgain: 0,
    dueRun: 0,
    executed: 0,
    /** Entries left `intent`, and those a restore carried through confirmed again. */
    intent: 0,
    intentConfirmedAgain: 0,
    /** Deletions carried out, of an entry without IDs, that a restore gave a grace period again. */
    unsure: 0,
    /** Samples whose live tenant was replayed from empty and exported then imported (`replaysAsLive`). */
    replayedLive: 0,
  };
  const refused: Record<string, number> = {};
  const id = isState ? ENTITY : ROW;
  const ids = ["f2", "f3"];

  /** The row as `store` holds it, with its items: what is compared. */
  const read = (s: PgliteTenantStore) =>
    s.read(async (tx) => ({
      view: readable(await fromCells(tx, isState, ids)),
      items: await storedItems(tx, id),
      open: await openItemsOf(tx),
      held: await itemsHeld(tx, id),
    }));

  /** What the reference evaluator gives for `entries`, in the terms of `read`. */
  const expected = (entries: readonly LogEntry[]) => {
    const ref = evaluateLog(schema, entries as LogEntry[]).final;
    const open = ref.items.filter((x) => (x as { closed?: true }).closed !== true);
    return {
      view: readable({
        exists: ref.exists,
        gaps: ref.gaps,
        fields:
          ref.exists || isState
            ? Object.fromEntries(
                ids.map((f) => [f, (ref.fields as Record<string, unknown>)[f] ?? []]),
              )
            : {},
      }),
      items: ref.items
        .filter((x) => x.status === "applied" || x.status === "corroborated")
        .flatMap((x) => {
          const v = (isState ? x.valid : [WHOLE]) as { from: string | null; to: string | null }[];
          return v.map((s) => `${x.event}/${x.target}/${x.k} ${x.status} ${s.from}..${s.to}`);
        })
        .sort(),
      held: {
        candidates: [
          ...new Set(
            open.filter((x) => x.status === "candidate").map((x) => `${x.event}/${x.target}`),
          ),
        ].sort(),
        awaiting: [
          ...new Set(open.filter((x) => x.status === "awaiting").map((x) => x.event as number)),
        ].sort((a, b) => a - b),
      },
    };
  };

  const checkSample = async (
    raw: readonly Op[],
    decisions: readonly Decision[],
    picks: readonly number[],
    mask: number,
    cutPick: number,
    runDue: boolean,
    /** The register's entries without their sources' IDs, as a release before 0.6.0 left them. */
    earlier = false,
  ) => {
    seen.samples++;
    const written = await writeHistory(schema, raw, decisions, mask, async () => {
      await live.reset();
      return live.store;
    });
    if (written.kind === "referenced") {
      seen.referenced++;
      return;
    }
    if (written.kind === "collides") {
      seen.skipped++;
      return;
    }
    const { store, steps } = written;
    const kept = steps.map((x) => x.op);
    // After each step, the store and the reference evaluator given the actions that went through
    // agree, the items held included: a write left a candidate or awaiting in no open item (which
    // 03-deletion «Cancelling a deletion and the grace period» does not allow) shows at the step
    // that left it, by whichever path, a deletion's confirmation or a cancellation.
    const agreesNow = async (step: string) =>
      expect({ step, ...(await read(store)), open: undefined }).toEqual({
        step,
        ...expected(entries),
        open: undefined,
      });
    // The cited sources' rows, as recording them would have put them.
    const recorded = await store.read(async (tx) =>
      (await tx.query<{ seq: unknown }>("SELECT seq FROM sources")).rows.map((x) => Number(x.seq)),
    );
    const missing = (await citedOf(store, isState)).filter((s) => !recorded.includes(s));
    await store.write((tx) => insertRows(tx, "sources", sourceRows(missing)));

    const anchorDir = mkdtempSync(join(tmpdir(), "saveslot-restore-deletions-prop-anchor-"));
    const anchor: AnchorStore = openFileAnchorStore(join(anchorDir, "anchor.json"));
    const cancelCtx = createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_key_window: 86_400_000,
      idempotency_window: 86_400_000,
      now: NOW_DELETE,
      confirmation: null,
    });
    /** The reference's entries in the live order. */
    const entries: LogEntry[] = [...kept];
    const sourcesOf = new Map<string, readonly string[]>();
    const pendingIds: string[] = [];
    /** Each deletion's confirmation `seq`, and those whose entry was left `intent`. */
    const confirmedSeqOf = new Map<string, number>();
    const leftIntent = new Set<string>();
    /** A backup before each deletion action, then one after the last. */
    const backups: Backup[] = [];
    try {
      for (const [n, pick] of picks.entries()) {
        const cited = (await citedOf(store, isState)).filter(
          (s) => !entries.some((e) => e.kind === "deletion" && e.sources.includes(`S${s}`)),
        );
        if (cited.length === 0) break;
        const src = cited[pick % cited.length] as number;
        const deletion = DELETIONS[n] as string;
        const before = await backupOf(store);
        // Confirmed as the delete operation confirms it: the registry entry written with the seq
        // the event gets, `pending` once the event is in (ops/deletion.ts).
        const out = await store.write(async (tx) => {
          try {
            const plan = await planDeletionOf(tx, { slot: SLOT, sources: [src as never] });
            const { seq } = await appendDeletion(tx, plan, {
              id: deletion,
              dueAt: DUE,
              newId: () => `pi_YY${String(++newItems).padStart(14, "0")}`,
              actor: USER as never,
              now: NOW_DELETE as never,
            });
            return { plan, seq: seq as number };
          } catch (e) {
            if (e instanceof JudgeError) return { refused: `judge ${e.reason}` };
            if (e instanceof WriteError && e.detail.reason === "not_implemented")
              return { refused: String((e.detail as { kind?: unknown }).kind) };
            throw e;
          }
        });
        if ("refused" in out) {
          refused[`delete ${out.refused}`] = (refused[`delete ${out.refused}`] ?? 0) + 1;
          break;
        }
        // In about a quarter of the samples the entry is left `intent`: the confirmation committed,
        // the entry not yet made `pending` (a crash between the two, ops/deletion.ts).
        const intent = ((pick >> 7) & 3) === 0;
        if (intent) {
          leftIntent.add(deletion);
          seen.intent++;
        }
        confirmedSeqOf.set(deletion, out.seq);
        await anchor.putDeletion(TENANT as never, {
          deletion: deletion as never,
          kind: "privacy",
          state: intent ? "intent" : "pending",
          dueAt: DUE as never,
          confirmedSeq: out.seq as never,
          sources: [...out.plan.sources],
          sourceIds: [...out.plan.sources]
            .sort((a, b) => a - b)
            .map((seq) => ({ seq, id: sourceIdOf(seq) })),
          positions: out.plan.positions.map((p) => ({ seq: p.seq, path: p.path })) as never,
        });
        backups.push(before);
        entries.push({
          kind: "deletion",
          op: out.seq as never,
          id: deletion,
          sources: [`S${src}`],
        });
        sourcesOf.set(deletion, [`S${src}`]);
        pendingIds.push(deletion);
        await agreesNow(`confirmed ${deletion}`);
        // A deletion still pending withdrawn, in about half the samples.
        if (((pick >> 4) & 1) === 1) {
          const victim = pendingIds[(pick >> 5) % pendingIds.length] as string;
          const cancelBefore = await backupOf(store);
          let receipt: Awaited<ReturnType<typeof cancelDeletion>>;
          try {
            receipt = await cancelDeletion(store, anchor, cancelCtx as never, {
              id: victim,
              request: { content: JSON.stringify({ id: victim, decision: "cancel" }) },
            });
          } catch (e) {
            const kind =
              e instanceof JudgeError
                ? `judge ${e.reason}`
                : e instanceof WriteError && e.detail.reason === "not_implemented"
                  ? String((e.detail as { kind?: unknown }).kind)
                  : undefined;
            if (kind === undefined) throw e;
            refused[`cancel ${kind}`] = (refused[`cancel ${kind}`] ?? 0) + 1;
            break;
          }
          backups.push(cancelBefore);
          const cseq = Number(String(receipt.item_ver).split(".")[1]);
          entries.push({ kind: "cancel", op: cseq as never, id: victim } as LogEntry);
          pendingIds.splice(pendingIds.indexOf(victim), 1);
          await agreesNow(`cancelled ${victim}`);
        }
      }
      backups.push(await backupOf(store));
      if (backups.length > 1) seen.withDeletions++;
      const backup = backups[cutPick % backups.length] as Backup;

      // After the cut, the deletions due carried out, in about half the samples.
      if (runDue) {
        seen.dueRun++;
        // The live tenant opened to carry them out reconciles its registry first: an entry left
        // `intent` whose confirmation is in the log is `pending` from then on.
        await reconcileDeletionRegistry({ store, anchor, tenant: TENANT as never });
        leftIntent.clear();
        const due = await runDueDeletions(store, anchor, {
          tenant: TENANT as never,
          now: AFTER_DUE,
        });
        expect(due.failed).toEqual([]);
        for (const x of due.executed) {
          entries.push({ kind: "execute", op: x.seq as never, id: x.id });
          seen.executed++;
        }
        await agreesNow("due run");
      }
      // The live tenant, the deletions carried out or still pending, replayed from empty and
      // exported then imported: the same tables (02-architecture K12; a file holding placeholders
      // imports with their tombstones), the `sources` rows put in by hand above apart.
      await replaysAsLive(store, scratch, put, { outsideLog: missing, exportedAt: AFTER_DUE });
      seen.replayedLive++;
      const liveEnd = (await store.read((tx) => readTail(tx)))?.seq ?? 0;
      // The reference given the live order agrees with the live store before anything else.
      expect({ ...(await read(store)), open: undefined }).toEqual({
        ...expected(entries),
        open: undefined,
      });

      // The backup put back: the cited sources' rows as recorded, the log to the cut, applied.
      await put.reset();
      await put.store.write(async (tx) => {
        await insertRows(tx, "sources", sourceRows(missing.filter((s) => s <= backup.end)));
        await insertRows(tx, "log_events", backup.events);
        await insertRows(tx, "log_content", backup.content);
        await applyEvents(tx, await readEvents(tx, 1, backup.end as never));
      });
      // The live tenant had gone on: the high water mark is its end.
      await anchor.advanceHighWater(TENANT as never, liveEnd as never);
      if (earlier)
        for (const { sourceIds: _, ...e } of (await anchor.read(TENANT as never)).deletions)
          await anchor.putDeletion(TENANT as never, e);
      const stateBefore = await put.store.read(snapshot);
      const anchorBefore = await anchor.read(TENANT as never);
      let r: Awaited<ReturnType<typeof restoreTenant>>;
      try {
        r = await restoreTenant({
          store: put.store,
          anchor,
          tenant: TENANT as never,
          now: RESTORE_NOW as never,
        });
      } catch (e) {
        if (e instanceof RestoreError && e.code === "deletion_again_not_implemented") {
          // Refused before anything changed.
          expect(await put.store.read(snapshot)).toEqual(stateBefore);
          expect(await anchor.read(TENANT as never)).toEqual(anchorBefore);
          const k = `restore ${e.code}${e.kind === undefined ? "" : ` ${e.kind}`}`;
          refused[k] = (refused[k] ?? 0) + 1;
          return;
        }
        throw e;
      }
      seen.restored++;
      seen.confirmedAgain += r.deletions.confirmed.length;
      seen.cancelledAgain += r.deletions.cancelled.length;
      seen.marked += r.deletions.marked.length;
      seen.executedAgain += r.deletions.executed.length;
      if (
        r.deletions.confirmed.length + r.deletions.cancelled.length + r.deletions.executed.length >
        0
      )
        seen.madeUp++;

      const restored = await read(put.store);
      // On the restored log: the scenario's ops, then its deletion events in its order.
      const onLog = [...kept, ...(await put.store.read((tx) => deletionEntriesOf(tx, sourcesOf)))];
      expect({ ...restored, open: undefined }).toEqual({ ...expected(onLog), open: undefined });
      // An entry without IDs whose confirmation the backup lacks: its source is found by the `seq`
      // alone, so a deletion carried out is confirmed again, not carried out.
      const unsure = (d: string) => earlier && (confirmedSeqOf.get(d) ?? 0) > backup.end;
      const madeUp = entries.filter((e) => !(e.kind === "execute" && unsure(e.id)));
      seen.unsure += entries.length - madeUp.length;
      // In the live order: the restore made up what was done after the backup.
      expect({ ...restored, open: undefined }).toEqual({ ...expected(madeUp), open: undefined });
      // The registry after the restore: each deletion in the state the live tenant left it, an
      // `intent` one `pending` now; the due time it had, but for an `intent` one the backup lacks,
      // confirmed again with a new grace period from when the restore began, as an `unsure` one is.
      const regrace = new Date(Date.parse(RESTORE_NOW) + 24 * 3600_000).toISOString();
      const stateOf = (d: string) =>
        madeUp.some((e) => e.kind === "execute" && e.id === d)
          ? "executed"
          : entries.some((e) => e.kind === "cancel" && e.id === d)
            ? "cancelled"
            : "pending";
      const again = (d: string) =>
        (leftIntent.has(d) || unsure(d)) &&
        stateOf(d) === "pending" &&
        (confirmedSeqOf.get(d) ?? 0) > backup.end;
      seen.intentConfirmedAgain += [...confirmedSeqOf.keys()].filter(
        (d) => leftIntent.has(d) && again(d),
      ).length;
      expect(
        (await anchor.read(TENANT as never)).deletions.map((e) => ({
          deletion: e.deletion,
          state: e.state,
          dueAt: e.dueAt,
        })),
      ).toEqual(
        [...confirmedSeqOf.keys()].map((d) => ({
          deletion: d,
          state: stateOf(d),
          dueAt: again(d) ? regrace : DUE,
        })),
      );
      // And the next opening finds the registry and the restored log agreeing: nothing to correct.
      const registryAfter = await anchor.read(TENANT as never);
      expect(
        await reconcileDeletionRegistry({ store: put.store, anchor, tenant: TENANT as never }),
      ).toEqual({ kind: "agrees", corrected: [], connections: [] });
      expect(await anchor.read(TENANT as never)).toEqual(registryAfter);
      // Replayed from empty: the same tables, the `sources` rows put in by hand left out.
      await scratch.reset();
      const rec = await reconcileLog({ live: put.store, scratch: scratch.store });
      expect(rec.mismatches.filter((m) => m.table !== "sources")).toEqual([]);
      expect(await read(scratch.store)).toEqual(restored);
    } finally {
      rmSync(anchorDir, { recursive: true, force: true });
    }
  };

  it.runIf(isState)(
    "a deletion carried out that cleared the blocks of a take's write-back: replayed from empty and imported as live (fixed sample)",
    async () => {
      // Seed -59320826 of the property. #10 f2 1, f3 a from 11-01; #20 f2 7 from 11-09, its
      // interval citing a source of its own; #30 f2 2 over 11-03..11-05; #40 a revoke from 11-11;
      // #50, with #20's version, f2 5 and f3 b from 11-03 to the next change: candidates, in an f2
      // item and an existence item; #60 a no-op. The existence item resolved by taking #50's
      // candidate: its write-back gives f3 b from 11-03, the revoke's stretch included. Deleting
      // #20's interval source lists the write-back's f2 blocks; the deletion carried out clears
      // them. Replayed from empty, and imported, the log gives the tables live has.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            valid: { from: { mode: "given", value: "2026-11-09" }, to: { mode: "open" } },
            fields: { f2: { value: "7", sources: ["S12"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-05" },
            },
            fields: { f2: { value: "2", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 40,
            event: 41,
            seen: 30,
            valid: { from: { mode: "given", value: "2026-11-11" }, to: { mode: "open" } },
            validSources: ["S30"],
          },
          {
            kind: "write",
            op: 50,
            event: 51,
            seen: 20,
            valid: { from: { mode: "given", value: "2026-11-03" }, to: { mode: "next_change" } },
            fields: { f2: { value: "5", sources: ["S40"] }, f3: { value: "b", sources: ["S40"] } },
          },
          {
            kind: "write",
            op: 60,
            event: 61,
            seen: 50,
            valid: { from: { mode: "given", value: "2026-11-03" }, to: { mode: "next_change" } },
            fields: {},
            noop: ["f2"],
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [{ after: 1262716451, pick: 110359761, kind: "take", flag: 0, focus: false }] as never,
        [713249793],
        1647677932,
        0,
        true,
      );
    },
  );

  /** What `scripted` does in turn after the history is written. */
  type Act =
    /** Delete the source `S<del>` (its seq): confirmed, the entry `pending`. */
    | { readonly del: number; readonly due?: string }
    /** Cancel the `cancel`th deletion confirmed. */
    | { readonly cancel: number }
    /** Carry out the deletions due at `run`. */
    | { readonly run: string }
    /** The live tenant replayed from empty and exported at `check`, then imported (`replaysAsLive`). */
    | { readonly check: string }
    /**
     * The same with a `sources` row put into the live tenant by hand that the fixture did not put
     * there: the check fails on it (its filter leaves out only the fixture's rows).
     */
    | { readonly checkSees: string };
  /**
   * Fixed histories for #870's shapes: `raw` and `decisions` written as the property writes them,
   * then `acts` in turn; a deletion, cancellation, run or write refused fails the case.
   */
  const scripted = async (
    raw: readonly Op[],
    decisions: readonly Decision[],
    mask: number,
    acts: readonly Act[],
  ) => {
    const written = await writeHistory(schema, raw, decisions, mask, async () => {
      await live.reset();
      return live.store;
    });
    expect(written.kind).toBe("written");
    if (written.kind !== "written") return;
    const { store } = written;
    const recorded = await store.read(async (tx) =>
      (await tx.query<{ seq: unknown }>("SELECT seq FROM sources")).rows.map((x) => Number(x.seq)),
    );
    const missing = (await citedOf(store, isState)).filter((x) => !recorded.includes(x));
    await store.write((tx) => insertRows(tx, "sources", sourceRows(missing)));
    const anchorDir = mkdtempSync(join(tmpdir(), "saveslot-restore-deletions-scripted-"));
    const anchor: AnchorStore = openFileAnchorStore(join(anchorDir, "anchor.json"));
    const cancelCtx = createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_key_window: 86_400_000,
      idempotency_window: 86_400_000,
      now: NOW_DELETE,
      confirmation: null,
    });
    const confirmed: string[] = [];
    try {
      for (const a of acts) {
        if ("del" in a) {
          const id = `pi_${String(confirmed.length + 1).repeat(16)}`;
          const out = await store.write(async (tx) => {
            const plan = await planDeletionOf(tx, { slot: SLOT, sources: [a.del as never] });
            const { seq } = await appendDeletion(tx, plan, {
              id,
              dueAt: (a.due ?? DUE) as never,
              newId: () => `pi_YY${String(++newItems).padStart(14, "0")}`,
              actor: USER as never,
              now: NOW_DELETE as never,
            });
            return { plan, seq: seq as number };
          });
          await anchor.putDeletion(TENANT as never, {
            deletion: id as never,
            kind: "privacy",
            state: "pending",
            dueAt: (a.due ?? DUE) as never,
            confirmedSeq: out.seq as never,
            sources: [...out.plan.sources],
            sourceIds: [...out.plan.sources]
              .sort((a, b) => a - b)
              .map((seq) => ({ seq, id: sourceIdOf(seq) })),
            positions: out.plan.positions.map((x) => ({ seq: x.seq, path: x.path })) as never,
          });
          confirmed.push(id);
        } else if ("cancel" in a) {
          const id = confirmed[a.cancel] as string;
          await cancelDeletion(store, anchor, cancelCtx as never, {
            id,
            request: { content: JSON.stringify({ id, decision: "cancel" }) },
          });
        } else if ("run" in a) {
          await reconcileDeletionRegistry({ store, anchor, tenant: TENANT as never });
          const due = await runDueDeletions(store, anchor, {
            tenant: TENANT as never,
            now: a.run as never,
          });
          expect(due.failed).toEqual([]);
        } else if ("checkSees" in a) {
          const stray = 999_999;
          await store.write((tx) => insertRows(tx, "sources", sourceRows([stray])));
          await expect(
            replaysAsLive(store, scratch, put, { outsideLog: missing, exportedAt: a.checkSees }),
          ).rejects.toThrow();
          await store.write((tx) => tx.query("DELETE FROM sources WHERE seq = $1", [stray]));
        } else {
          await replaysAsLive(store, scratch, put, { outsideLog: missing, exportedAt: a.check });
        }
      }
    } finally {
      rmSync(anchorDir, { recursive: true, force: true });
    }
  };
  /** #870's history: an existence item resolved by `take_candidate` (seed -59320826). */
  const TAKEN = [
    write870(10, 0, "11-01", null, { f2: "1", f3: "a" }, { sources: "S10" }),
    write870(20, 10, "11-09", null, { f2: "7" }, { sources: "S12" }),
    write870(30, 20, "11-03", "11-05", { f2: "2" }, { sources: "S20" }),
    {
      kind: "revoke",
      op: 40,
      event: 41,
      seen: 30,
      valid: { from: { mode: "given", value: "2026-11-11" }, to: { mode: "open" } },
      validSources: ["S30"],
    },
    {
      ...write870(50, 20, "11-03", "next", { f2: "5", f3: "b" }, { sources: "S40" }),
      acknowledge: undefined,
    },
    {
      ...write870(60, 50, "11-03", "next", {}, { sources: "S60" }),
      noop: ["f2"],
    },
  ] as unknown as Op[];
  const TAKE = [
    { after: 1262716451, pick: 110359761, kind: "take", flag: 0, focus: false },
  ] as unknown as Decision[];
  /** An item taken away whose place a candidate the deletion puts in effect takes (state table). */
  const TAKEN_OVER = [
    write870(10, 0, "11-01", null, { f2: "1", f3: "a" }),
    revoke870(20, 10, "11-09"),
    write870(30, 20, "11-09", null, { f2: "7" }),
    write870(40, 30, "11-09", null, { f3: "b" }),
    { ...write870(50, 20, "11-09", null, { f2: "5" }), acknowledge: undefined },
  ] as unknown as Op[];
  /** The same, a corroboration taking the place (state table). */
  const CORROBORATED = [
    write870(10, 0, "11-01", null, { f2: "1", f3: "a" }),
    revoke870(20, 10, "11-09"),
    write870(30, 20, "11-09", null, { f2: "7" }),
    write870(40, 30, "11-09", null, { f3: "b" }),
    write870(50, 40, "11-09", null, { f2: "7" }),
  ] as unknown as Op[];
  /** An item restated unchanged on its own field (`sources_changed`; state table). */
  const UNCHANGED = [
    write870(10, 0, "11-01", null, { f2: "1", f3: "a" }),
    write870(20, 10, "11-09", null, { f2: "7" }),
    write870(30, 20, "11-09", null, { f2: "8" }),
    write870(40, 30, "11-03", "next", { f3: "b" }),
  ] as unknown as Op[];

  it.runIf(isState)(
    "#870 shapes: an item a deletion restates bears on another field through existence, the deletion carried out (fixed samples)",
    async () => {
      await scripted(TAKEN, TAKE, 1647677932, [
        { del: 19 },
        { run: AFTER_DUE },
        { check: AFTER_DUE },
      ]);
      // Exported while the deletion is pending: its blocks held as placeholders.
      await scripted(TAKEN, TAKE, 1647677932, [{ del: 19 }, { check: NOW_DELETE }]);
    },
  );
  it.runIf(isState)(
    "#870 shapes: an item taken away whose place a candidate or a corroboration the deletion puts in effect takes (fixed samples)",
    async () => {
      await scripted(TAKEN_OVER, [], 0, [{ del: 30 }, { run: AFTER_DUE }, { check: AFTER_DUE }]);
      await scripted(TAKEN_OVER, [], 0, [{ del: 30 }, { check: NOW_DELETE }]);
      await scripted(CORROBORATED, [], 0, [{ del: 30 }, { run: AFTER_DUE }, { check: AFTER_DUE }]);
      await scripted(UNCHANGED, [], 0, [{ del: 20 }, { run: AFTER_DUE }, { check: AFTER_DUE }]);
    },
  );
  it.runIf(isState)(
    "#870 shapes: two deletions on the row in three orders, and a cancellation between (fixed samples)",
    async () => {
      // Both carried out together; the first cancelled after the second; the second carried out first.
      await scripted(TAKEN, TAKE, 1647677932, [
        { del: 19 },
        { del: 20 },
        { run: AFTER_DUE },
        { check: AFTER_DUE },
      ]);
      await scripted(TAKEN, TAKE, 1647677932, [
        { del: 19 },
        { del: 20 },
        { cancel: 0 },
        { run: AFTER_DUE },
        { check: AFTER_DUE },
      ]);
      await scripted(TAKEN, TAKE, 1647677932, [
        { del: 19, due: "2026-11-12T06:00:00.000Z" },
        { del: 20 },
        { run: AFTER_DUE },
        { run: "2026-11-12T07:00:00.000Z" },
        { check: "2026-11-12T08:00:00.000Z" },
      ]);
      // Deleted, cancelled, deleted again, carried out.
      await scripted(TAKEN, TAKE, 1647677932, [
        { del: 19 },
        { cancel: 0 },
        { del: 19 },
        { run: AFTER_DUE },
        { check: AFTER_DUE },
      ]);
    },
  );
  it.runIf(isState)(
    "#870 shapes: exported after an earlier deletion pending at the confirmation is cancelled, a later one listing the block: imported as live (fixed sample)",
    async () => {
      // D1 (S10) pending at E (S20); D1 cancelled after E; D2 (S10 again), confirmed after E and
      // pending at the export. E does not list S10's contribution blocks on the row (f2's and f3's
      // values, sources and stretches); the export holds them as placeholders of D2. In the
      // import's replay, at E they are cleared ahead and listed by D1, a deletion pending there,
      // and not by E: the row is case (2) by the placeholders naming the later deletion, read as
      // its tombstone would clear them, and held to E's result only. Blocks E does not list leave
      // its before/after comparisons as they are, so this passes with placeholders read as present
      // too: it holds the order, the sample below holds the change.
      await scripted(TAKEN_OVER, [], 0, [
        { del: 10 },
        { del: 20 },
        { cancel: 0 },
        { del: 10 },
        { check: NOW_DELETE },
      ]);
      // E itself listing the block (S19 deleted at D1 and D2, S20 at E): E's own result blocks are
      // placeholders, of E, still pending at the export, so the row is case (3) by its third sign.
      // Without placeholders read as cleared ahead, the import's replay stops at E.
      await scripted(TAKEN, TAKE, 1647677932, [
        { del: 19 },
        { del: 20 },
        { cancel: 0 },
        { del: 19 },
        { check: NOW_DELETE },
      ]);
    },
  );
  it.runIf(isState)(
    "the replayed and imported tables' check leaves out only the sources rows the fixture put in by hand (fixed sample)",
    async () => {
      // While the deletion is pending the export holds placeholders, so the import is compared
      // with its own replay: the replay from empty alone sees the row. After the execution the
      // import is compared with the live tables, which see it too.
      await scripted(TAKEN_OVER, [], 0, [
        { del: 30 },
        { checkSees: NOW_DELETE },
        { run: AFTER_DUE },
        { checkSees: AFTER_DUE },
        { check: AFTER_DUE },
      ]);
    },
  );
  it.runIf(!isState)(
    "#870 shapes: an item taken away whose place a candidate the deletion puts in effect takes, on an event table (fixed sample)",
    async () => {
      await scripted(
        [
          write870e(10, 0, { f2: "1" }),
          write870e(20, 10, { f3: "b" }),
          { ...write870e(30, 0, { f2: "5" }), acknowledge: undefined },
        ] as unknown as Op[],
        [],
        0,
        [{ del: 10 }, { run: AFTER_DUE }, { check: AFTER_DUE }],
      );
    },
  );

  // An earlier cancellation is worked out again on the log as it stood then: the write's words are
  // read from the block a deletion pending now lists, which the row's own reading leaves out.
  it.runIf(!isState).each([false, true])(
    "a cancellation looked back at, a write's block listed by a deletion pending now (fixed sample, register without source IDs: %s)",
    async (withoutSourceIds) => {
      const write = (op: number, seen: number, fields: object, more: object = {}) => ({
        kind: "write",
        op,
        event: op + 1,
        seen,
        fields,
        ...more,
      });
      await checkSample(
        [
          write(10, 0, { f2: { value: "1", sources: ["S6"] } }, { acknowledge: ["overwrite"] }),
          write(20, 0, { f2: { value: "9", sources: ["S5"], explicit: false } }),
          write(30, 20, { f2: { value: "3", sources: ["S1"], explicit: false } }),
        ] as unknown as Op[],
        [{ after: 4, pick: 0, kind: "take", flag: 0, focus: false }],
        [0, 227839668, 1364159760],
        0,
        0,
        false,
        withoutSourceIds,
      );
    },
  );

  it("a restore that makes up the deletions agrees with the reference evaluator, on the restored log and in the live order, and replays the same", async () => {
    await fc.assert(
      fc.asyncProperty(
        scenario(isState),
        fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
        fc.nat(),
        // Where the backup is cut: before which deletion action, or after the last.
        fc.nat(),
        // Whether the deletions due are carried out after the cut.
        fc.boolean(),
        async ({ ops, decisions }, picks, mask, cut, due) =>
          checkSample(ops, decisions, picks, mask, cut, due),
      ),
      {
        numRuns: RUNS,
        ...(SEED !== undefined ? { seed: SEED } : {}),
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      },
    );
    const counts = JSON.stringify({ ...seen, refused });
    if (process.env["RESTORE_DELETIONS_STATS"])
      appendFileSync(process.env["RESTORE_DELETIONS_STATS"], `${schema.kind} ${counts}\n`);
    expect({ restored: seen.restored >= Math.ceil(RUNS / 3), counts }).toEqual({
      restored: true,
      counts,
    });
    expect({ madeUp: seen.madeUp >= Math.ceil(RUNS / 10), counts }).toEqual({
      madeUp: true,
      counts,
    });
  });

  // The same with the entries of a release before 0.6.0 (03-deletion «Source data is recognized by
  // its ID»): what the backup lacks the confirmation of is not carried out at once.
  it("a restore whose register has no source IDs gives the deletions the backup lacks a grace period, and agrees with the reference evaluator", async () => {
    const before = { restored: seen.restored, unsure: seen.unsure };
    const runs = Math.ceil(RUNS / 5);
    await fc.assert(
      fc.asyncProperty(
        scenario(isState),
        fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
        fc.nat(),
        fc.nat(),
        fc.boolean(),
        async ({ ops, decisions }, picks, mask, cut, due) =>
          checkSample(ops, decisions, picks, mask, cut, due, true),
      ),
      { numRuns: runs, ...(SEED !== undefined ? { seed: SEED } : {}) },
    );
    expect(seen.restored - before.restored).toBeGreaterThanOrEqual(Math.ceil(runs / 3));
    if (process.env["RESTORE_DELETIONS_STATS"])
      appendFileSync(
        process.env["RESTORE_DELETIONS_STATS"],
        `${schema.kind} earlier ${JSON.stringify({ runs, restored: seen.restored - before.restored, unsure: seen.unsure - before.unsure })}\n`,
      );
  });

  // The history of the two cases below: #51 writes f2 and f3 at a version before #31, so its f3 is
  // a candidate of a conflict item; D1 deletes #11's words (S10), D2 #51's (S40).
  const orphanHistory = (() => {
    const g = (from: string, to?: string | "next") => ({
      valid: {
        from: { mode: "given", value: from },
        to:
          to === undefined
            ? { mode: "open" }
            : to === "next"
              ? { mode: "next_change" }
              : { mode: "given", value: to },
      },
    });
    return [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        ...g("2026-11-01"),
        fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "write",
        op: 20,
        event: 21,
        seen: 10,
        ...g("2026-11-09"),
        fields: { f2: { value: "7", sources: ["S12"] } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "write",
        op: 30,
        event: 31,
        seen: 20,
        ...g("2026-11-03", "2026-11-05"),
        fields: { f2: { value: "2", sources: ["S20"] } },
        acknowledge: ["overwrite"],
      },
      { kind: "revoke", op: 40, event: 41, seen: 30, ...g("2026-11-11"), validSources: ["S30"] },
      {
        kind: "write",
        op: 50,
        event: 51,
        seen: 20,
        ...g("2026-11-03", "next"),
        fields: { f2: { value: "5", sources: ["S40"] }, f3: { value: "b", sources: ["S40"] } },
      },
    ] as unknown as Op[];
  })();

  // D1 and D2 are confirmed, D1 is cancelled (superseding the conflict item that held #51's f3),
  // D3 is confirmed, then D2 is cancelled while D3 is pending: without D2, #51's f3 is a candidate
  // again, its item superseded by D1's cancellation, and no open item would hold it. This version
  // puts no such item back and opens none, so it is refused as a whole (07-scope «Cancellations in this version»: `cancellation_opens_item`), nothing recorded,
  // never a candidate restated with no item of its own. Found by the property soak (seed
  // -892659623, path "55:0:0:0:0:0:0:0:0:0:0:0:0:0:0:0:2:41:38:41:34:34:35:35:36").
  it.runIf(isState)(
    "a cancellation making a write a candidate again in an item an earlier cancellation superseded is refused",
    async () => {
      const before = refused["cancel cancellation_opens_item"] ?? 0;
      const s0 = seen.samples;
      await checkSample(orphanHistory, [], [0, 1763355408, 1720133776], 4, 0, true);
      expect({
        samples: seen.samples - s0,
        refused: (refused["cancel cancellation_opens_item"] ?? 0) - before,
      }).toEqual({ samples: 1, refused: 1 });
      // The one refused is D2's: D1's cancellation is the only one in the live log.
      const cancelled = await live.store.read(async (tx) =>
        (
          await tx.query<{ body: string }>(
            `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
             WHERE e.type = 'deletion.cancelled' AND c.path = 'target'`,
          )
        ).rows.map((x) => (JSON.parse(x.body) as { deletion: string }).deletion),
      );
      expect(cancelled).toEqual([DELETIONS[0]]);
    },
  );

  /**
   * `orphanHistory` written into the live store, with each deletion confirmed (its registry entry
   * `pending`) and cancelled as the operations do, the reference's entries kept in step; `run`
   * gets the actions and what is read from the store, and the anchor's directory is removed after.
   */
  const withOrphanHistory = async (
    run: (x: {
      store: PgliteTenantStore;
      entries: LogEntry[];
      del: (deletion: string, src: number) => Promise<void>;
      cancel: (deletion: string) => Promise<void>;
    }) => Promise<void>,
  ) => {
    const written = await writeHistory(schema, orphanHistory, [], 4, async () => {
      await live.reset();
      return live.store;
    });
    if (!("store" in written)) throw new Error(`the history is not written: ${written.kind}`);
    const { store, steps } = written;
    const recorded = await store.read(async (tx) =>
      (await tx.query<{ seq: unknown }>("SELECT seq FROM sources")).rows.map((x) => Number(x.seq)),
    );
    const missing = (await citedOf(store, isState)).filter((x) => !recorded.includes(x));
    await store.write((tx) => insertRows(tx, "sources", sourceRows(missing)));
    const anchorDir = mkdtempSync(join(tmpdir(), "saveslot-restore-deletions-prop-anchor-"));
    try {
      const anchor: AnchorStore = openFileAnchorStore(join(anchorDir, "anchor.json"));
      const ctx = createOpsContext({
        tenant: TENANT,
        actor: USER,
        trigger: null,
        task: null,
        visibility: { kind: "all" },
        idempotency_key_window: 86_400_000,
        idempotency_window: 86_400_000,
        now: NOW_DELETE,
        confirmation: null,
      });
      const entries: LogEntry[] = steps.map((x) => x.op);
      const del = async (deletion: string, src: number) => {
        const out = await store.write(async (tx) => {
          const plan = await planDeletionOf(tx, { slot: SLOT, sources: [src as never] });
          const { seq } = await appendDeletion(tx, plan, {
            id: deletion,
            dueAt: DUE,
            newId: () => `pi_YY${String(++newItems).padStart(14, "0")}`,
            actor: USER as never,
            now: NOW_DELETE as never,
          });
          return { plan, seq: seq as number };
        });
        await anchor.putDeletion(TENANT as never, {
          deletion: deletion as never,
          kind: "privacy",
          state: "pending",
          dueAt: DUE as never,
          confirmedSeq: out.seq as never,
          sources: [...out.plan.sources],
          sourceIds: [...out.plan.sources]
            .sort((a, b) => a - b)
            .map((seq) => ({ seq, id: sourceIdOf(seq) })),
          positions: out.plan.positions.map((p) => ({ seq: p.seq, path: p.path })) as never,
        });
        entries.push({
          kind: "deletion",
          op: out.seq as never,
          id: deletion,
          sources: [`S${src}`],
        });
      };
      const cancel = async (deletion: string) => {
        const receipt = await cancelDeletion(store, anchor, ctx as never, {
          id: deletion,
          request: { content: JSON.stringify({ id: deletion, decision: "cancel" }) },
        });
        const cseq = Number(String(receipt.item_ver).split(".")[1]);
        entries.push({ kind: "cancel", op: cseq as never, id: deletion } as LogEntry);
      };
      await run({ store, entries, del, cancel });
    } finally {
      rmSync(anchorDir, { recursive: true, force: true });
    }
  };
  /** The kind `act` is refused with (`not_implemented`), or "accepted". */
  /** What `act` is refused with (`not_implemented`): its kind and the members it names. */
  const refusalOf = (act: Promise<void>) =>
    act.then(
      () => "accepted",
      (e: unknown) => {
        if (!(e instanceof WriteError)) return String(e);
        const d = e.detail as { kind?: unknown; members?: unknown };
        return { kind: d.kind, members: d.members };
      },
    );
  /** The refusal of the check this version makes: #51's f3 named. */
  const unheld = (kind: string) => ({ kind, members: ["51/f3"] });

  // The same with no third deletion: D1, D2, D1 cancelled, D2 cancelled. D3 is not what leaves #51's
  // f3 in no open item: D1's cancellation superseded its item, and D2's would make it a candidate
  // again. Refused the same way, nothing recorded; the live store and the reference evaluator
  // given the actions that went through agree.
  it.runIf(isState)("refused as well with no other deletion pending", async () => {
    await withOrphanHistory(async ({ store, entries, del, cancel }) => {
      const [d1, d2] = DELETIONS as [string, string];
      await del(d1, 10);
      await del(d2, 40);
      await cancel(d1);
      const tail = (await store.read((tx) => readTail(tx)))?.seq;
      expect(await refusalOf(cancel(d2))).toEqual(unheld("cancellation_opens_item"));
      expect((await store.read((tx) => readTail(tx)))?.seq).toBe(tail);
      expect({ ...(await read(store)), open: undefined }).toEqual({
        ...expected(entries),
        open: undefined,
      });
    });
  });

  // The same candidate reached through a deletion: D1, D2, D1 cancelled (its item superseded),
  // then D3 deletes S10 again while D2 is pending. D3's replay leaves #51's f3 a candidate in that
  // item, which this version does not put back: D3 is refused as a whole (07-scope «Deletions
  // refused whole in this version»: `items_restored`), nothing recorded, and cancelling D2 after
  // it is refused as before.
  it.runIf(isState)(
    "a deletion leaving a candidate in an item a cancellation superseded is refused",
    async () => {
      await withOrphanHistory(async ({ store, entries, del, cancel }) => {
        const [d1, d2, d3] = DELETIONS as [string, string, string];
        await del(d1, 10);
        await del(d2, 40);
        await cancel(d1);
        const tail = (await store.read((tx) => readTail(tx)))?.seq;
        expect(await refusalOf(del(d3, 10))).toEqual(unheld("items_restored"));
        expect((await store.read((tx) => readTail(tx)))?.seq).toBe(tail);
        expect(await refusalOf(cancel(d2))).toEqual(unheld("cancellation_opens_item"));
        expect((await store.read((tx) => readTail(tx)))?.seq).toBe(tail);
        expect({ ...(await read(store)), open: undefined }).toEqual({
          ...expected(entries),
          open: undefined,
        });
      });
    },
  );

  // One deletion, confirmed and carried out live after a backup cut before it, the entry left
  // `intent`; the restore works its confirmation out again on the backup (`restored_executed`) and
  // appends its tombstone. The restored log replayed from empty must apply that confirmation: here
  // it stopped, the row changing where the event lists nothing for it. Found by the property soak
  // (seed -84209588).
  it.runIf(isState)("a confirmation a restore works out again replays from empty", async () => {
    const g = (from: string, to?: string) => ({
      valid: {
        from: { mode: "given", value: from },
        to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
      },
    });
    const ops = [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        ...g("2026-10-01"),
        fields: { f2: { value: "9", sources: ["S5"] } },
      },
      {
        kind: "write",
        op: 20,
        event: 21,
        seen: 10,
        ...g("2026-11-01", "2026-11-03"),
        fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
      },
      {
        kind: "write",
        op: 30,
        event: 31,
        seen: 0,
        ...g("2026-11-01", "2026-11-03"),
        fields: { f2: { value: "9", sources: ["S4"], explicit: false } },
      },
      {
        kind: "write",
        op: 40,
        event: 41,
        seen: 30,
        ...g("2026-11-01", "2026-11-03"),
        fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
        acknowledge: ["overwrite"],
      },
    ] as unknown as Op[];
    const decisions = [
      { after: 13572986, pick: 0, kind: "previous", flag: 0, focus: false },
    ] as unknown as Decision[];
    const at = { samples: seen.samples, restored: seen.restored };
    await checkSample(ops, decisions, [127171147], 0, 0, true);
    expect({ samples: seen.samples - at.samples, restored: seen.restored - at.restored }).toEqual({
      samples: 1,
      restored: 1,
    });
    // Its entry without the source's ID: confirmed again, and due after a new grace period.
    const unsure = seen.unsure;
    await checkSample(ops, decisions, [127171147], 0, 0, true, true);
    expect({ restored: seen.restored - at.restored, unsure: seen.unsure - unsure }).toEqual({
      restored: 2,
      unsure: 1,
    });
  });
});
