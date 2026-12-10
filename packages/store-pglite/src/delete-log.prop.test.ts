// A deletion written into the log and read back, three ways (03-deletion «删除结果的定义»,
// «多项删除各自列全位置»; 09-event-format §3.5, §5.9): judged scenarios are written into storage
// operation by operation, then one to three of the sources their writes cite are deleted in turn,
// each by the delete operation's two steps (`planDeletionOf`, `appendDeletion`), which append and
// apply. After each deletion:
//
// - the store as applied live, the same log replayed into an empty store (`reconcileLog`), and the
//   reference evaluator given the same writes and the same deletions agree: the row as the version
//   table's open cells give it (existence, gaps, each field's values and the items giving them),
//   and the source table's items (status and interval); live and replayed agree on the open
//   pending items too;
// - the list of positions the delete operation wrote is the one the block model gives
//   (delete/blocks.fixture.ts: each deletion's list from its replay alone, 09 §3.5 rule 1, worked
//   out apart from the delete operation's code). Paths the model does not hold are left out by name
//   (`SKIPPED`); any other path fails.
//
// Each write cites one source, its operation's number, in the store and in the reference alike
// (the reference's sources are renamed `S<op>`), so deleting a source deletes one operation's
// contributions on both sides. Indices are compared.
//
// After a deletion, in about half the samples, one deletion still pending is cancelled by the
// cancellation's own entry (`cancelDeletion`, 03-deletion «撤回与宽限期»), and the reference given
// the same cancellation: the same three ways agree again, the items held among them (an item a
// cancellation put back is open to every later deletion and cancellation); sent again, the receipt
// gives the same rows, and a row's `ver` is there exactly when the reference has the row.
//
// Not here: field groups (the compiled slot has none). A shape this version refuses is skipped and
// counted by kind; the samples carried to the end and compared have a floor.

import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendDeletion,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  history,
  JudgeError,
  type NewEvent,
  planDeletionOf,
  previewDeletion,
  type ReadTx,
  readBufferOf,
  readTail,
  reconcileLog,
  resolve as resolveOp,
  WriteError,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  asWritten,
  BlockModel,
  createSlotEvents,
  deletedContributions,
  judged,
  SLOT,
  scenario,
  shape,
  writeInTx,
} from "@fluxvita/saveslot-kernel/testing";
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
import {
  bySourceOfOp,
  CHANGES,
  COMPILED,
  citedOf,
  DUE,
  ENTITY,
  filler,
  fromCells,
  itemsHeld,
  NOW_DELETE,
  openItemsOf,
  ROW,
  readable,
  run,
  storedItems,
  TENANT,
  USER,
  WHOLE,
  writeHistory,
} from "./testing/delete-log.fixture.ts";
import { openReusable, type ReusableStore, snapshot } from "./testing/reusable-store.fixture.ts";
import { seenAsVersions } from "./testing/version.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 550_000, markInterruptAsFailure: true });

const RUNS = propRuns(60);
// A fixed seed by default, so that a run says the same as the last one; the soak runs
// (`PROP_COVERAGE` set) keep fast-check's fresh random seed, `PROP_SEED` replays one.
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261127
      : undefined;
/** The deletions' IDs, in turn. */
const DELETIONS = [7, 8, 9].map((d) => `pi_${String(d).repeat(16)}`);
let newItems = 0;

/**
 * Paths a list of positions may hold that the block model does not: the blocks of a write that
 * are not an item's interval or value (its sources, its literal checks), and of its head. Matched
 * by the event's type and the path; any other path fails.
 */
const SKIPPED: readonly { type: string; path: RegExp }[] = [
  // The request's values and intervals as given (data blocks of the head), and the operation's
  // identity blocks (09 §5.1): checked apart, on the fixed histories, to be listed.
  { type: "write.head", path: /^(?:ops\/\d+\/(?:set\/f\d+|valid)|task|request_key|idempotency)$/ },
  // A source's own blocks.
  { type: "source.recorded", path: /^(?:text|request)$/ },
  // A write's value sources, its acknowledgements (listed by their `deps`) and literal checks.
  { type: "write.base", path: /^(?:(?:sources|literal)\/f\d+|ack)\/\d+$/ },
  // An earlier deletion's summary and its results, and an earlier cancellation's results.
  {
    type: "deletion.confirmed",
    path: /^(?:summary|results\/\d+\/(?:existence|fields\/f\d+\/\d+))$/,
  },
  {
    type: "deletion.cancelled",
    path: /^results\/\d+\/(?:existence|fields\/f\d+\/\d+)$/,
  },
  // An item's entries.
  {
    type: "item.created",
    path: /^(?:(?:candidates|current|previous|proposed|impact)\/\d+|scope_valid)$/,
  },
  {
    type: "item.merged",
    path: /^(?:(?:candidates|current|previous|proposed|impact)\/\d+|scope_valid)$/,
  },
  {
    type: "item.refreshed",
    path: /^(?:(?:candidates|current|previous|proposed|impact)\/\d+|scope_valid)$/,
  },
];

/** A list of positions as (giver, item): the block model's terms. Unknown paths are returned apart. */
async function listedOf(
  tx: ReadTx,
  seq: number,
  idOfSeq: ReadonlyMap<number, string>,
): Promise<{ listed: string[]; unknown: string[] }> {
  const r = await tx.query<{ body: string }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
    [seq],
  );
  const positions = JSON.parse(r.rows[0]?.body ?? "[]") as { seq: number; path: string }[];
  const seqs = [...new Set(positions.map((p) => p.seq))];
  const types = new Map(
    (
      await tx.query<{ seq: unknown; type: string }>(
        "SELECT seq, type FROM log_events WHERE seq = ANY($1)",
        [seqs] as never,
      )
    ).rows.map((x) => [Number(x.seq), x.type]),
  );
  const listed = new Set<string>();
  const unknown: string[] = [];
  for (const p of positions) {
    const type = types.get(p.seq) ?? "?";
    const item = /^(?:span|fields)\/(f\d+|existence)\/(\d+)$/.exec(p.path);
    const existence = /^existence\/(\d+)$/.exec(p.path);
    const restated = /^restated\/(\d+)$/.exec(p.path);
    if (type === "write.base" && item !== null) {
      listed.add(`written ${p.seq}/${item[1]}/${item[2]}`);
    } else if (type === "write.base" && existence !== null) {
      listed.add(`written ${p.seq}/existence/${existence[1]}`);
    } else if (
      (type === "deletion.confirmed" || type === "deletion.cancelled") &&
      restated !== null
    ) {
      const b = await tx.query<{ body: string }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path = $2",
        [p.seq, p.path],
      );
      const x = JSON.parse(b.rows[0]?.body ?? "{}") as {
        event: number;
        field?: string;
        k?: number;
        existence?: number;
      };
      const target = x.field ?? "existence";
      const k = x.k ?? x.existence ?? 0;
      listed.add(`${idOfSeq.get(p.seq) ?? `?${p.seq}`} ${x.event}/${target}/${k}`);
    } else if (!SKIPPED.some((s) => s.type === type && s.path.test(p.path))) {
      unknown.push(`${type} ${p.seq} ${p.path}`);
    }
  }
  return { listed: [...listed].sort(), unknown };
}

let main: ReusableStore;
let scratch: ReusableStore;
beforeAll(async () => {
  main = await openReusable("saveslot-delete-log-prop-");
  scratch = await openReusable("saveslot-delete-log-prop-scratch-");
}, 120_000);
afterAll(async () => {
  await main?.close();
  await scratch?.close();
}, 120_000);

const both = [
  ["state", STATE, true],
  ["event", EVENT, false],
] as const;

type Compare = (
  store: PgliteTenantStore,
  entries: readonly LogEntry[],
  model: InstanceType<typeof BlockModel>,
  done: readonly { id: string; seq: number }[],
  confirmed?: readonly { id: string; seq: number }[],
) => Promise<void>;

/**
 * The criterion of a deletion as a change of a row (01-objects «版本标记 `ver`»), against the version
 * table, at confirmation or cancellation `seq` (the run's "event" table is the store's timeless one,
 * `time: none`, which the reference models with the event table's rules): a row its results list with an outcome other than `sources_changed`
 * opened or closed a cell there; a row they do not list moved none, but for a row of an event or
 * timeless table revoked before it and after it (apply settles its values from the sources table).
 */
async function criterionHolds(store: PgliteTenantStore, isState: boolean, seq: number) {
  const table = isState ? "t_t2_v1__ver" : "t_t1_v1__ver";
  const id = isState ? ENTITY : ROW;
  await store.read(async (tx) => {
    const listed = (
      await tx.query<{ body: string }>(
        `SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'`,
        [seq],
      )
    ).rows
      .map((x) => JSON.parse(x.body) as { entity?: string; row?: string; outcome?: string })
      .find((t) => t.entity === id || t.row === id);
    const moved = (
      await tx.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table}
         WHERE row_id = $1 AND (rec_from = $2 OR rec_to = $2) AND intent <> 'schema_switch'`,
        [id, seq],
      )
    ).rows[0]?.n as number;
    const revokedAt = async (at: number) =>
      (
        await tx.query(
          `SELECT 1 FROM ${table} WHERE row_id = $1 AND field_id = 'existence' AND revoked
             AND rec_from <= $2 AND (rec_to IS NULL OR rec_to > $2)`,
          [id, at],
        )
      ).rows.length > 0;
    if (listed !== undefined && listed.outcome !== "sources_changed") {
      expect({ seq, outcome: listed.outcome, moved: moved > 0 }).toEqual({
        seq,
        outcome: listed.outcome,
        moved: true,
      });
    } else if (listed === undefined) {
      const exempt = !isState && (await revokedAt(seq - 1)) && (await revokedAt(seq));
      if (!exempt)
        expect({ seq, unlisted: true, moved }).toEqual({ seq, unlisted: true, moved: 0 });
    }
  });
}

/** The three sides and the block model, after the deletions so far. */
function compareOn(schema: TableSchema, unknownPaths: Set<string>): Compare {
  const isState = schema.kind === "state";
  return async (
    store: PgliteTenantStore,
    entries: readonly LogEntry[],
    model: InstanceType<typeof BlockModel>,
    done: readonly { id: string; seq: number }[],
    /** Every deletion confirmed, cancelled ones too: a list names an earlier one by its seq. */
    confirmed: readonly { id: string; seq: number }[] = done,
  ) => {
    const id = isState ? ENTITY : ROW;
    const ids = ["f2", "f3"];
    const ref = evaluateLog(schema, entries as LogEntry[]).final;
    // What a read shows (`readable`): a field empty all along with no giver is not compared, as
    // the store may keep an empty cell where the reference lists nothing (a row created again).
    const refView = readable({
      exists: ref.exists,
      gaps: ref.gaps,
      fields:
        ref.exists || isState
          ? Object.fromEntries(
              ids.map((f) => [f, (ref.fields as Record<string, unknown>)[f] ?? []]),
            )
          : {},
    });
    // The source table holds the items in effect only: candidates and awaiting writes are in the
    // pending items, compared live against replayed (a deletion finds their contributions from
    // the log, not this table).
    const refItems = ref.items
      .filter((x) => x.status === "applied" || x.status === "corroborated")
      .flatMap((x) => {
        const v = (isState ? x.valid : [WHOLE]) as { from: string | null; to: string | null }[];
        return v.map((s) => `${x.event}/${x.target}/${x.k} ${x.status} ${s.from}..${s.to}`);
      })
      .sort();
    const read = (s: PgliteTenantStore) =>
      s.read(async (tx) => ({
        view: readable(await fromCells(tx, isState, ids)),
        items: await storedItems(tx, id),
        open: await openItemsOf(tx),
        held: await itemsHeld(tx, id),
      }));
    const live = await read(store);
    expect({ view: live.view, items: live.items }).toEqual({ view: refView, items: refItems });
    // The items as the reference evaluator holds them: an open conflict item's candidates are its
    // candidates not closed; an open awaiting item's origin, its awaiting writes not closed.
    const open = ref.items.filter((x) => (x as { closed?: true }).closed !== true);
    expect(live.held).toEqual({
      candidates: [
        ...new Set(
          open.filter((x) => x.status === "candidate").map((x) => `${x.event}/${x.target}`),
        ),
      ].sort(),
      awaiting: [
        ...new Set(open.filter((x) => x.status === "awaiting").map((x) => x.event as number)),
      ].sort((a, b) => a - b),
    });
    await scratch.reset();
    const r = await reconcileLog({ live: store, scratch: scratch.store });
    expect(r.mismatches).toEqual([]);
    expect(await read(scratch.store)).toEqual(live);
    // Each confirmed deletion's list is what apply marks pending (09 §5.9 `pending_blocks`), live
    // and replayed alike.
    for (const d of done) {
      const marked = (s: PgliteTenantStore) =>
        s.read(async (tx) =>
          (
            await tx.query<{ seq: unknown; path: string }>(
              "SELECT seq, path FROM pending_blocks WHERE deletion_seq = $1",
              [d.seq],
            )
          ).rows
            .map((x) => `${Number(x.seq)} ${x.path}`)
            .sort(),
        );
      const listed = await store.read(async (tx) =>
        (
          JSON.parse(
            (
              await tx.query<{ body: string }>(
                "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
                [d.seq],
              )
            ).rows[0]?.body ?? "[]",
          ) as { seq: number; path: string }[]
        )
          .map((x) => `${x.seq} ${x.path}`)
          .sort(),
      );
      expect({ deletion: d.id, pending: await marked(store) }).toEqual({
        deletion: d.id,
        pending: listed,
      });
      expect({ deletion: d.id, pending: await marked(scratch.store) }).toEqual({
        deletion: d.id,
        pending: listed,
      });
    }
    // Rule 1, apart from the delete operation's code: each deletion's list as the block model has it.
    const idOfSeq = new Map(confirmed.map((d) => [d.seq, d.id]));
    for (const d of done) {
      const { listed, unknown } = await store.read((tx) => listedOf(tx, d.seq, idOfSeq));
      for (const u of unknown) unknownPaths.add(u);
      const blocks = model.deletions.get(d.id)?.positions ?? new Set();
      const want = [...blocks]
        .map((b) => `${b.kind === "written" ? "written" : b.from} ${b.item}`)
        .sort();
      expect({ deletion: d.id, listed: [...new Set(listed)] }).toEqual({
        deletion: d.id,
        listed: [...new Set(want)],
      });
    }
  };
}

describe.each(both)("%s table", (_, schema: TableSchema, isState) => {
  const seen = {
    samples: 0,
    compared: 0,
    deletions: 0,
    skipped: 0,
    referenced: 0,
    /** Deletions of an interval's own source (a split write's, or a revoke's). */
    intervalSource: 0,
    revokeInterval: 0,
    cancelled: 0,
  };
  const refused: Record<string, number> = {};
  const unknownPaths = new Set<string>();

  const compare = compareOn(schema, unknownPaths);

  const checkSample = async (
    raw: readonly Op[],
    decisions: readonly import("@fluxvita/saveslot-kernel/testing").Decision[],
    picks: readonly number[],
    mask = 0,
  ) => {
    seen.samples++;
    const written = await writeHistory(schema, raw, decisions, mask, async () => {
      await main.reset();
      expect(await main.store.read(snapshot)).toEqual(main.blank);
      return main.store;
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
    const records = steps.map((x) => x.judgement.record);
    // No table of the compiled slot refers to another: neither may be referred to, as the
    // delete operation reads it from the slot.
    const model = new BlockModel({ ...shape(schema), referable: false }, records);
    const entries: LogEntry[] = [...kept];
    const done: { id: string; seq: number }[] = [];
    /** Every deletion confirmed, cancelled since or not: its seq names it in the lists. */
    const confirmed: { id: string; seq: number }[] = [];
    const anchorDir = mkdtempSync(join(tmpdir(), "saveslot-delete-log-anchor-"));
    const anchor = openFileAnchorStore(join(anchorDir, "anchor.json"));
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
    try {
      for (const [n, pick] of picks.entries()) {
        const cited = (await citedOf(store, isState)).filter(
          (s) => !entries.some((e) => e.kind === "deletion" && e.sources.includes(`S${s}`)),
        );
        if (cited.length === 0) break;
        const src = cited[pick % cited.length] as number;
        const id = DELETIONS[n] as string;
        const out = await store.write(async (tx) => {
          try {
            const plan = await planDeletionOf(tx, { slot: SLOT, sources: [src as never] });
            const { seq } = await appendDeletion(tx, plan, {
              id,
              dueAt: DUE,
              newId: () => `pi_YY${String(++newItems).padStart(14, "0")}`,
              actor: USER as never,
              now: NOW_DELETE as never,
            });
            return { seq: seq as number };
          } catch (e) {
            if (e instanceof JudgeError) return { refused: `judge ${e.reason}` };
            if (e instanceof WriteError && e.detail.reason === "not_implemented")
              return { refused: String((e.detail as { kind?: unknown }).kind) };
            throw e;
          }
        });
        if ("refused" in out) {
          refused[out.refused] = (refused[out.refused] ?? 0) + 1;
          break;
        }
        try {
          model.confirm(id, deletedContributions(kept, new Set([`S${src}`]), isState));
        } catch (e) {
          if (!(e instanceof JudgeError)) throw e;
          refused[`model ${e.reason}: ${e.message}`] =
            (refused[`model ${e.reason}: ${e.message}`] ?? 0) + 1;
          break;
        }
        entries.push({ kind: "deletion", op: out.seq as never, id, sources: [`S${src}`] });
        done.push({ id, seq: out.seq });
        confirmed.push({ id, seq: out.seq });
        seen.deletions++;
        await criterionHolds(store, isState, out.seq);
        // Whose interval the deleted source was: a split write's (its own source) or a revoke's.
        const interval = kept.filter(
          (o) => (o.kind === "write" || o.kind === "revoke") && o.validSources?.includes(`S${src}`),
        );
        if (
          interval.some(
            (o) =>
              o.kind === "revoke" ||
              !Object.values(
                (o as unknown as { fields: Record<string, { sources?: string[] }> }).fields,
              ).some((x) => x?.sources?.includes(`S${src}`)),
          )
        )
          seen.intervalSource++;
        if (interval.some((o) => o.kind === "revoke")) seen.revokeInterval++;
        await compare(store, entries, model, done, confirmed);
        // A deletion still pending cancelled, in about half the samples.
        if (((pick >> 4) & 1) === 1 && done.length > 0) {
          const victim = done[(pick >> 5) % done.length] as { id: string; seq: number };
          const request = { content: JSON.stringify({ id: victim.id, decision: "cancel" }) };
          let receipt: Awaited<ReturnType<typeof cancelDeletion>>;
          try {
            receipt = await cancelDeletion(store, anchor, cancelCtx as never, {
              id: victim.id,
              request,
            });
          } catch (e) {
            if (e instanceof JudgeError) {
              refused[`cancel judge ${e.reason}`] = (refused[`cancel judge ${e.reason}`] ?? 0) + 1;
              break;
            }
            if (e instanceof WriteError && e.detail.reason === "not_implemented") {
              const k = `cancel ${String((e.detail as { kind?: unknown }).kind)}`;
              refused[k] = (refused[k] ?? 0) + 1;
              break;
            }
            throw e;
          }
          const cseq = Number(String(receipt.item_ver).split(".")[1]);
          model.cancel(victim.id);
          entries.push({ kind: "cancel", op: cseq as never, id: victim.id } as LogEntry);
          done.splice(done.indexOf(victim), 1);
          // Its restatements are named by the deletion it cancels, as the block model names them.
          confirmed.push({ id: victim.id, seq: cseq });
          seen.cancelled++;
          // The criterion at a cancellation too (its results by the same rule).
          await criterionHolds(store, isState, cseq);
          // A row's version there exactly when the reference has the row after (04-contract-types
          // `cancelled.rows`: absent for one that does not exist).
          const ref = evaluateLog(schema, entries).final;
          const row = receipt.cancelled.rows.find(
            (r) => (r.target.row ?? r.target.entity) === (isState ? ENTITY : ROW),
          );
          if (row !== undefined)
            expect({ ver: row.ver !== undefined }).toEqual({ ver: ref.exists });
          // Sent again: replayed, the same rows and items put back.
          const again = await cancelDeletion(store, anchor, cancelCtx as never, {
            id: victim.id,
            request,
          });
          expect(again.replayed).toBe(true);
          expect(again.cancelled.rows).toEqual(receipt.cancelled.rows);
          expect(again.cancelled.restored).toEqual(receipt.cancelled.restored);
          await compare(store, entries, model, done, confirmed);
        }
      }
    } finally {
      rmSync(anchorDir, { recursive: true, force: true });
    }
    if (done.length > 0) seen.compared++;
  };

  /** Seed 20261127 of the days check, as the property builds it (the fixed samples below). */
  const cancelledSample = async () => {
    await checkSample(
      [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S6"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 20,
          event: 21,
          seen: 0,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-03" },
          },
          fields: { f2: { value: "9", sources: ["S6"], explicit: false } },
        },
      ] as unknown as Op[],
      [{ after: 1812539571, pick: 0, kind: "previous", flag: 0, focus: false }] as never,
      [34181424, 0],
      0,
    );
  };
  /** The operation of the store's only `deletion.cancelled`, after `cancelledSample`. */
  const cancelledAt = () =>
    main.store.read(async (tx) =>
      Number(
        (
          await tx.query<{ seq: unknown }>(
            "SELECT seq FROM log_events WHERE type = 'deletion.cancelled'",
          )
        ).rows[0]?.seq,
      ),
    );

  it.runIf(isState)(
    "a cancelled deletion's restatement gives no cell its cancellation recorded (fixed sample)",
    async () => {
      // Seed 20261127 of the days check: B from 10-01 (#1, S10); a write over 11-01..11-03 seen
      // before #1, a candidate (#2, S20); its item resolved by taking the previous value, which
      // leaves 11-01..11-03 with no value (#3, deps #1 and #2). Deletion D1 of S10 restates #3 as
      // dropped, with no interval; D1 cancelled; deletion D2 of S20 lists #3's interval block. The
      // cell #3 has from the cancellation on is given by #3's own block, not D1's restatement
      // (03-deletion, undo step 6), and its end 11-01 is not given while D2 is pending
      // (03-deletion «版本表»: the block giving the interval listed by such a deletion).
      await cancelledSample();
      const store = main.store;
      const types = await store.read(async (tx) =>
        (
          await tx.query<{ seq: unknown; type: string }>(
            "SELECT seq, type FROM log_events WHERE type LIKE 'deletion.%' ORDER BY seq",
          )
        ).rows.map((x) => [Number(x.seq), x.type]),
      );
      const cancelled = await cancelledAt();
      const at = await history(store, opsCtx("read", "2026-11-05T05:00:00.000Z"), {
        table: "entities",
        entity: ENTITY,
        mode: "as_of",
        as_of: cancelled,
      } as never);
      expect(types.map((x) => x[1])).toEqual([
        "deletion.confirmed",
        "deletion.cancelled",
        "deletion.confirmed",
      ]);
      // Neither end of 11-01..11-03 is given; the rows are marked.
      expect(
        ((at as unknown as { rows: Record<string, unknown>[] }).rows ?? []).map((r) => ({
          from: r["valid_from"],
          to: r["valid_to"],
          marked: (r["marks"] as { partially_deleted?: true } | undefined)?.partially_deleted,
        })),
      ).toEqual([
        { from: "2026-10-01", to: undefined, marked: true },
        { from: undefined, to: null, marked: true },
      ]);
    },
  );

  /** The sample's deletion events, as `[seq, type]`, asserted: D1 confirmed, cancelled, D2. */
  const deletionEvents = async () => {
    const types = await main.store.read(async (tx) =>
      (
        await tx.query<{ seq: unknown; type: string }>(
          "SELECT seq, type FROM log_events WHERE type LIKE 'deletion.%' ORDER BY seq",
        )
      ).rows.map((x) => [Number(x.seq), x.type] as const),
    );
    expect(types.map((x) => x[1])).toEqual([
      "deletion.confirmed",
      "deletion.cancelled",
      "deletion.confirmed",
    ]);
    const [d1, cancelled, d2] = types.map((x) => x[0]) as [number, number, number];
    return { d1, cancelled, d2 };
  };
  /** A restatement of B's item 11/f2/0, kept, put on event `seq` as `restated/<k>`. */
  const restateB = (seq: number, k: number) =>
    main.store.write(async (tx) => {
      const body = JSON.stringify({ event: 11, field: "f2", k: 0, status: "kept" });
      await tx.query(
        "INSERT INTO log_content (seq, path, body, checksum) VALUES ($1, $2, $3, decode($4, 'hex'))",
        [seq, `restated/${k}`, body, createHash("sha256").update(body).digest("hex")],
      );
    });
  /** Block (`seq`, `path`) listed by the deletion confirmed at `by`, pending. */
  const listedBy = (seq: number, path: string, by: number) =>
    main.store.write((tx) =>
      tx.query("INSERT INTO pending_blocks (seq, path, deletion_seq) VALUES ($1, $2, $3)", [
        seq,
        path,
        by,
      ]),
    );
  /** B's values read as of `at`, and whether the read is marked. */
  const bAsOf = async (at: number) => {
    const read = (await history(main.store, opsCtx("read", "2026-11-05T05:00:00.000Z"), {
      table: "entities",
      entity: ENTITY,
      mode: "as_of",
      as_of: at,
    } as never)) as unknown as {
      rows?: { values?: Record<string, unknown> }[];
      partially_deleted?: true;
    };
    return {
      values: (read.rows ?? []).map((r) => r.values?.["b"]).filter((x) => x !== undefined),
      marked: read.partially_deleted === true,
    };
  };

  // The three cases below exercise the giver lookup's SQL on a state built for it: the sample,
  // then restatements and listings put in the store directly. No operation here produces them
  // (a deletion's restatement of an item whose own block it lists, a listing its positions do
  // not hold); what is tested is which block the lookup takes as the cell's giver.
  it.runIf(isState)(
    "a cancelled deletion's restatement does not keep a cell's value from being withheld (fixed sample, made in the stored state)",
    async () => {
      // The cell the cancellation records for B's [10-01, 11-01) is item 11/f2/0's. A restatement
      // of it on D1's confirmation, and D2 listing 11's `fields/f2/0`: the cell's giver is 11's own
      // block (D1's restatement does not count from the cancellation on), listed by D2, pending and
      // confirmed after the cell: its value is withheld (03-deletion «版本表»).
      await cancelledSample();
      const { d1, cancelled, d2 } = await deletionEvents();
      await restateB(d1, 1);
      await listedBy(11, "fields/f2/0", d2);
      expect(await bAsOf(cancelled)).toEqual({ values: [], marked: true });
    },
  );

  it.runIf(isState)(
    "a cancellation's own restatement gives a cell its cancellation recorded (fixed sample, made in the stored state)",
    async () => {
      // A restatement of 11/f2/0 on the cancellation itself, listed by D2: it counts (only a
      // cancelled deletion's confirmation is left out), so it gives the cell the cancellation
      // records for B's [10-01, 11-01), and that cell's value is withheld. Were it left out too,
      // 11's own block, not listed, would give the cell and its value be read.
      await cancelledSample();
      const { cancelled, d2 } = await deletionEvents();
      await restateB(cancelled, 9);
      await listedBy(cancelled, "restated/9", d2);
      expect(await bAsOf(cancelled)).toEqual({ values: [], marked: true });
    },
  );

  it.runIf(isState)(
    "past a cancelled deletion's restatement, the latest restatement that counts gives the cell (fixed sample, made in the stored state)",
    async () => {
      // The cell D2 records for B from 10-01 is item 11/f2/0's. Restatements of it on D1's
      // confirmation (cancelled by then: not counted), on the cancellation and on D2 itself (both
      // counted); the cancellation's listed by a deletion confirmed after the cell. The latest that
      // counts, D2's, gives the cell, and it is not listed: B's value is read. Taking the earliest
      // that counts would take the cancellation's and withhold it.
      await cancelledSample();
      const { d1, cancelled, d2 } = await deletionEvents();
      await restateB(d1, 1);
      await restateB(cancelled, 9);
      await restateB(d2, 9);
      await listedBy(cancelled, "restated/9", d2 + 100);
      await listedBy(d1, "restated/1", d2 + 100);
      expect((await bAsOf(d2)).values).toContain("1");
    },
  );

  it.runIf(isState)(
    "an undo awaiting confirmation keeps its write's index across a cancelled deletion (fixed sample)",
    async () => {
      // A soak counterexample: write #10 from 11-05; revoke #20 over 11-01..11-07; write #30 over
      // the same stretch, its interval citing a source of its own; an undo of #20 with
      // `include_later`, awaiting confirmation (high impact), whose write gives the restored
      // existence as index 0. Deleting #30's interval source makes the undo take effect; that
      // deletion cancelled, deleting #30's value does again. The restored existence is index 0 throughout
      // (09 §5.7: an original item keeps its index, never numbered anew), in the store and in the
      // reference evaluator alike.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-11-05" }, to: { mode: "open" } },
            fields: {
              f2: { value: "1", sources: ["S10"] },
              f3: { value: "a", sources: ["S10"] },
            },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-07" },
            },
            validSources: ["S20"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-07" },
            },
            fields: { f2: { value: "2", sources: ["S30"] } },
          },
          {
            kind: "resolve",
            op: 40,
            event: 41,
            decision: "take_candidate",
            candidates: [31],
            take: 31,
            unit: "existence",
          },
        ] as unknown as Op[],
        [{ after: 1380385034, pick: 0, kind: "undo", flag: 7, focus: true }] as never,
        [18, 2],
        1494186234,
      );
    },
  );

  it("the store as applied, replayed from empty, and the reference evaluator agree; each list of positions is rule 1's", async () => {
    await fc.assert(
      fc.asyncProperty(
        scenario(isState),
        fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
        // Which ops' intervals cite a source of their own, apart from their values'.
        fc.nat(),
        async ({ ops, decisions }, picks, mask) => checkSample(ops, decisions, picks, mask),
      ),
      {
        numRuns: RUNS,
        ...(SEED !== undefined ? { seed: SEED } : {}),
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      },
    );
    const counts = JSON.stringify({ ...seen, refused, unknownPaths: [...unknownPaths] });
    if (process.env["DELETE_LOG_STATS"])
      appendFileSync(process.env["DELETE_LOG_STATS"], `${schema.kind} ${counts}\n`);
    expect({ unknownPaths: [...unknownPaths], counts }).toEqual({ unknownPaths: [], counts });
    expect({ compared: seen.compared >= Math.ceil(RUNS / 4), counts }).toEqual({
      compared: true,
      counts,
    });
    // An interval's own source deleted, a revoke's among them (state tables have intervals): at the
    // default 60 runs about a third of the deletions, eight a revoke's.
    if (isState && RUNS >= 60)
      expect({ reached: seen.intervalSource > 0 && seen.revokeInterval > 0, counts }).toEqual({
        reached: true,
        counts,
      });
  });
});

// ---------------------------------------------------------------------------------------------
// Fixed histories through the delete operation's entry (`previewDeletion`, then
// `confirmDeletion`): the scenario's ops sent as write requests, operation numbers ten times
// larger, one source each (`s_<op>`, `S<op>` to the reference); each deletion previewed and
// confirmed as a caller would, refused never (a refusal fails the case). The same three ways and
// rule 1 after each; before the first deletion the store and the reference must agree already, so
// that a difference after it is the deletion's, not this test's mapping of ops to requests.

const NAME: Record<string, string> = { f2: "b", f3: "c" };

/** The ops as sent (write-items.prop.test.ts): numbers ten times larger, a source each, `seen` given. */
function asSent(o: Op, i: number): Op {
  const x = asWritten(o, i);
  const op = x.op * 10;
  const event = op + 2;
  const seen = "seen" in x && x.seen !== undefined ? x.seen * 10 : undefined;
  if (x.kind === "write" || x.kind === "revoke") {
    const sent =
      i === 0 ? ({ ...x, op, event } as Op) : ({ ...x, op, event, seen: seen ?? op - 1 } as Op);
    return (o as { keepSources?: true }).keepSources ? sent : bySourceOfOp(sent);
  }
  if (x.kind === "undo")
    return {
      ...x,
      op,
      event,
      target: x.target * 10,
      ...(seen !== undefined ? { seen } : {}),
    } as Op;
  return { ...x, op, event } as Op;
}

/** The write request of an op as sent (write-items.prop.test.ts). */
/** Source names a fixed history's requests recorded, by name: the source ID and the request's op. */
const recorded = new Map<string, { id: string; op: number }>();

function requestOf(o: Op, first: boolean, isState: boolean): Record<string, unknown> {
  const table = isState ? "entities" : "rows";
  const target = first ? {} : isState ? { entity: ENTITY } : { row: ROW };
  const ver = "seen" in o && o.seen !== undefined && !first ? { ver: `v${o.seen}.0` } : {};
  const ack =
    "acknowledge" in o && o.acknowledge !== undefined ? { acknowledge: ["overwrite"] } : {};
  const valid: Record<string, string> = {};
  let correct = false;
  if ((o.kind === "write" || o.kind === "revoke") && o.valid !== undefined) {
    if (o.valid === "corrected_span") correct = true;
    else {
      if (o.valid.from.mode === "given") valid["valid_from"] = o.valid.from.value;
      if (o.valid.to.mode === "given") valid["valid_to"] = o.valid.to.value;
      else valid["valid_to"] = o.valid.to.mode;
    }
  }
  if (o.kind === "undo")
    return {
      sv: 1,
      ops: [
        {
          table,
          ...target,
          ...ver,
          ...ack,
          revert: { undo: o.target, include_later: o.includeLater === true },
        },
      ],
    };
  if (o.kind === "revoke")
    return { sv: 1, ops: [{ intent: "revoke", table, ...target, ...ver, ...valid }] };
  if (o.kind !== "write") throw new Error(`not sent: ${o.kind}`);
  const set = Object.fromEntries(
    Object.entries(o.fields)
      .filter(([f, x]) => x !== undefined && !o.noop?.includes(f as never))
      .map(([f, x]) => [NAME[f] as string, x?.value ?? null]),
  );
  if ((o as { keepSources?: true }).keepSources) {
    // Its own sources: one evidence segment each, a source an earlier request recorded cited by
    // `source_ref`; each field and the interval (`valid`) pointed at theirs (04-contract «按字段指明»).
    const names = [
      ...new Set([
        ...Object.values(o.fields).flatMap((x) => [...(x?.sources ?? [])]),
        ...(o.validSources ?? []),
      ]),
    ];
    const at = (xs: readonly string[]) => xs.map((n) => names.indexOf(n));
    return {
      sv: 1,
      evidence: names.map((n) =>
        recorded.has(n)
          ? { kind: "source_ref", id: recorded.get(n)?.id }
          : { kind: "agent_note", text: `evidence ${n}` },
      ),
      ops: [
        {
          intent: first ? "insert" : correct ? "correct" : "update",
          table,
          ...target,
          ...ver,
          ...ack,
          ...valid,
          set,
          evidence_by_field: {
            ...Object.fromEntries(
              Object.entries(o.fields).map(([f, x]) => [NAME[f] as string, at(x?.sources ?? [])]),
            ),
            ...(o.validSources !== undefined ? { valid: at(o.validSources) } : {}),
          },
        },
      ],
    };
  }
  const explicit = Object.entries(o.fields)
    .filter(([, x]) => x?.explicit === true)
    .map(([f]) => NAME[f] as string);
  return {
    sv: 1,
    ...(explicit.length > 0 ? { evidence: [{ kind: "agent_note", text: `op ${o.op}` }] } : {}),
    ops: [
      {
        intent: first ? "insert" : correct ? "correct" : "update",
        table,
        ...target,
        ...ver,
        ...ack,
        ...valid,
        set,
        ...(explicit.length > 0
          ? { evidence_by_field: Object.fromEntries(explicit.map((n) => [n, [0]])) }
          : {}),
      },
    ],
  };
}

const OTHER_ROW = `r_${"4".repeat(26)}`;
const sourceIdOf = (op: number) => `s_${String(op).padStart(16, "0")}`;

interface Fixed {
  readonly schema: TableSchema;
  readonly ops: readonly Op[];
  /** The deletions in turn, each by the scenario ops whose sources it deletes. */
  /** Each by op (its own source, `S<op>`) or by a source's name (an op that keeps its sources). */
  readonly deletions: readonly (readonly (number | string)[])[];
}

/** A fixed history sent, then deleted from step by step; returns what the checks need after. */
async function runFixed(f: Fixed) {
  const isState = f.schema.kind === "state";
  // A request records one source per new evidence segment before its base event: an op keeping its
  // own sources has its event after all of them (a `source_ref` records none).
  const seenNames = new Set<string>();
  const sent = f.ops.map(asSent).map((o) => {
    if (!(o as { keepSources?: true }).keepSources || (o.kind !== "write" && o.kind !== "revoke"))
      return o;
    const names = [
      ...new Set([
        ...(o.kind === "write"
          ? Object.values(o.fields).flatMap((x) => [...(x?.sources ?? [])])
          : []),
        ...(o.validSources ?? []),
      ]),
    ];
    const fresh = names.filter((n) => !seenNames.has(n));
    for (const n of names) seenNames.add(n);
    return { ...o, event: o.op + 1 + fresh.length } as Op;
  });
  const ops = seenAsVersions(sent, (x) => judged(f.schema, x, []).steps);
  if (ops === undefined) throw new Error("a fixed history's versions are not the scenario's");
  const { steps } = judged(f.schema, ops, []);
  // A fixed history is not refused anywhere: every op judged.
  expect(steps.map((x) => x.op.op)).toEqual(ops.map((o) => o.op));
  await main.reset();
  const store = main.store;
  await createTenant(
    store,
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_key_window: 86_400_000,
      idempotency_window: 600_000,
      now: "2026-11-04T00:00:00.000Z",
      confirmation: null,
    }),
  );
  await run(store, createSlotEvents({ compiled: COMPILED as never, changes: CHANGES as never }));
  let items = 0;
  let fillers = 9_000_000;
  recorded.clear();
  for (const [k, step] of steps.entries()) {
    const o = step.op;
    const tail = (await store.read(readTail))?.seq ?? 0;
    if (tail < o.op - 1)
      await run(store, [
        filler,
        ...Array.from(
          { length: o.op - 2 - tail },
          (): NewEvent => ({
            type: "source.recorded",
            slot: SLOT,
            blocks: {
              target: {
                source_id: `s_${String(++fillers).padStart(16, "0")}`,
                kind: "agent_note",
                level: "agent_inferred",
              },
              text: { text: "filler" },
            },
          }),
        ),
      ]);
    const now = "now" in step.input ? (step.input.now as string) : "2026-11-05";
    if (o.kind === "resolve") {
      // A take of the open conflict item's candidate, at the item's current version.
      const [item] = await store.read(async (tx) =>
        (
          await tx.query<{ id: string; v: unknown }>(
            "SELECT id, version_op AS v FROM pending_items WHERE state = 'open' AND type = 'conflict' ORDER BY id",
          )
        ).rows.map((x) => ({ id: x.id, ver: `iv_${x.id.slice(3)}.${Number(x.v)}.0` })),
      );
      if (item === undefined) throw new Error(`no open conflict item to take at #${o.op}`);
      await resolveOp(store, opsCtx(`step-${k}`, `${now}T04:00:00.000Z`), {
        id: item.id,
        item_ver: item.ver,
        decision: "take_candidate",
        idempotency_key: `step-${k}`,
      });
      continue;
    }
    // The request's new sources, in its evidence's order (a `source_ref` records none).
    const fresh = (o as { keepSources?: true }).keepSources
      ? [
          ...new Set([
            ...Object.values(
              (o as { fields?: Record<string, { sources?: string[] }> }).fields ?? {},
            ).flatMap((x) => x?.sources ?? []),
            ...((o as { validSources?: string[] }).validSources ?? []),
          ]),
        ].filter((n) => !recorded.has(n))
      : [];
    let nth = 0;
    const params = { ...requestOf(o, k === 0, isState), idempotency_key: `step-${k}` };
    await store.write((tx) =>
      writeInTx(tx, {
        actor: USER as never,
        task: `step-${k}`,
        now: `${now}T04:00:00.000Z`,
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
        visibility: { kind: "all" },
        params,
        reads: readBufferOf(store),
        newId: (kind) =>
          kind === "row"
            ? ROW
            : kind === "entity"
              ? ENTITY
              : kind === "item"
                ? `pi_${String(++items).padStart(16, "0")}`
                : fresh.length > 0
                  ? (() => {
                      const name = fresh[nth] as string;
                      const id = `s_${String(o.op * 10 + nth++).padStart(16, "0")}`;
                      recorded.set(name, { id, op: o.op });
                      return id;
                    })()
                  : sourceIdOf(o.op),
      }),
    );
  }
  const kept = steps.map((x) => x.op);
  const records = steps.map((x) => x.judgement.record);
  const model = new BlockModel({ ...shape(f.schema), referable: false }, records);
  const entries: LogEntry[] = [...kept];
  const done: { id: string; seq: number }[] = [];
  const unknownPaths = new Set<string>();
  const check = compareOn(f.schema, unknownPaths);
  // Before any deletion: the mapping of ops to requests gives the reference's state.
  await check(store, entries, model, []);
  const dir = mkdtempSync(join(tmpdir(), "saveslot-delete-log-anchor-"));
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  try {
    for (const [n, del] of f.deletions.entries()) {
      const names = del.map((o) => (typeof o === "number" ? `S${o * 10}` : o));
      const sourceIds = del.map((o) =>
        typeof o === "number" ? sourceIdOf(o * 10) : (recorded.get(o)?.id as string),
      );
      const heads = del.map((o) =>
        typeof o === "number" ? o * 10 : (recorded.get(o)?.op as number),
      );
      const { binding } = await previewDeletion(store, { sources: sourceIds });
      const receipt = await confirmDeletion(store, anchor, deleteCtx(), {
        binding,
        handle: `dc_fixed_${n}`,
      });
      model.confirm(receipt.deletion.id, deletedContributions(kept, new Set(names), isState));
      entries.push({
        kind: "deletion",
        op: receipt.seq as never,
        id: receipt.deletion.id,
        sources: names,
      });
      done.push({ id: receipt.deletion.id, seq: receipt.seq as number });
      await check(store, entries, model, done);
      // The deleted operations' identity blocks (09 §5.1 `task`, `request_key`, `idempotency`) are
      // on the list (§5.9): each one the head has.
      const ids = await store.read(async (tx) => {
        const has = (
          await tx.query<{ seq: unknown; path: string }>(
            `SELECT seq, path FROM log_content WHERE seq = ANY($1) AND body IS NOT NULL
               AND path IN ('task', 'request_key', 'idempotency')`,
            [heads] as never,
          )
        ).rows.map((x) => `${Number(x.seq)} ${x.path}`);
        const listed = JSON.parse(
          (
            await tx.query<{ body: string }>(
              "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
              [receipt.seq],
            )
          ).rows[0]?.body ?? "[]",
        ) as { seq: number; path: string }[];
        return { has: has.sort(), listed: listed.map((x) => `${x.seq} ${x.path}`) };
      });
      expect(ids.has.length).toBeGreaterThan(0);
      expect(ids.has.filter((x) => !ids.listed.includes(x))).toEqual([]);
      // The deleted sources' own blocks (its text or request: everything but the source's
      // `target`) are on the list too (09 §3.5).
      const own = await store.read(async (tx) =>
        (
          await tx.query<{ seq: unknown; path: string }>(
            `SELECT c.seq, c.path FROM log_content c JOIN sources s ON s.seq = c.seq
             WHERE s.source_id = ANY($1) AND c.path <> 'target' AND c.body IS NOT NULL`,
            [sourceIds] as never,
          )
        ).rows.map((x) => `${Number(x.seq)} ${x.path}`),
      );
      expect(own.length).toBeGreaterThan(0);
      expect(own.filter((x) => !ids.listed.includes(x))).toEqual([]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  expect([...unknownPaths]).toEqual([]);
  return { store, entries, model, done, kept, isState };
}

const opsCtx = (task: string, now: string) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 600_000,
    now,
    confirmation: null,
  });

let minuteD = 0;
const deleteCtx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "delete",
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 600_000,
    now: `2026-11-10T07:${String(++minuteD % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

const w = (op: number, seen: number, f2: string, extra: Partial<Op> = {}): Op =>
  ({
    kind: "write",
    op,
    event: op + 1,
    seen,
    fields: { f2: { value: f2, sources: [`S${op}`] } },
    acknowledge: ["overwrite"],
    ...extra,
  }) as Op;
const span = (from: string, to?: string) => ({
  valid: {
    from: { mode: "given", value: from },
    to:
      to === undefined
        ? { mode: "open" }
        : to === "next_change"
          ? { mode: "next_change" }
          : { mode: "given", value: to },
  },
});

const sv = (
  op: number,
  seen: number,
  f2: string,
  from: string,
  to?: string,
  extra: Partial<Op> = {},
) => w(op, seen, f2, { ...span(from, to), ...extra } as Partial<Op>);
const take = (op: number, candidate: number): Op =>
  ({
    kind: "resolve",
    op,
    event: op + 1,
    decision: "take_candidate",
    candidates: [candidate * 10 + 2],
    take: candidate * 10 + 2,
    unit: "f2",
  }) as unknown as Op;
/** The kinds of the deletion's events: what a fixed history is built to reach. */
const eventsOf$ = (store: PgliteTenantStore, seq: number) =>
  store.read(async (tx) =>
    (
      await tx.query<{ type: string }>("SELECT type FROM log_events WHERE op = $1 ORDER BY seq", [
        seq,
      ])
    ).rows.map((x) => x.type),
  );

describe("fixed histories through the delete operation's entry", () => {
  it("one deletion: a correction's words (event table)", async () => {
    await runFixed({ schema: EVENT, ops: [w(1, 0, "45"), w(2, 1, "35")], deletions: [[2]] });
  });

  for (const order of [
    [[2], [3]],
    [[3], [2]],
  ])
    it(`two deletions pending on one row, ${JSON.stringify(order)} (state table)`, async () => {
      await runFixed({
        schema: STATE,
        ops: [
          sv(1, 0, "1", "2026-10-01"),
          sv(2, 1, "2", "2026-11-01", "2026-11-05"),
          sv(3, 2, "3", "2026-11-03", "2026-11-09"),
        ],
        deletions: order,
      });
    });

  it("three deletions pending, a later list holding an earlier one's restatement (state table)", async () => {
    // #4's default end stops at #2's change point. Deleting #2 restates #4 on to #3's, its deps #3;
    // deleting #3 then lists that restatement (rule 1: a dep deleted), not only blocks as written.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        sv(2, 1, "2", "2026-11-05"),
        sv(3, 2, "3", "2026-11-09"),
        sv(4, 3, "4", "2026-11-01", "next_change"),
      ],
      deletions: [[2], [3], [1]],
    });
    const lists = r.done.map((d) => [...(r.model.deletions.get(d.id)?.positions ?? [])]);
    expect(lists.some((xs) => xs.some((b) => b.kind === "confirm"))).toBe(true);
  });

  it("two adjacent stretches of one value from different contributions becoming one is not resegmented (state table)", async () => {
    // 1 from 10-01 (#1); 2 from 11-01 (#2); 1 from 11-01 again (#3, seen at #2). Deleting #2 makes
    // #3 a no-op in the replay: the value is 1 from 10-01 before and after, in two stretches given by
    // #1 and #3 before, one given by #1 after. The segmentation of the outcome is by value (09 §5.9
    // `outcome`): adjacent stretches of one value are one, so only the giver changed:
    // `sources_changed`.
    const r = await runFixed({
      schema: STATE,
      ops: [sv(1, 0, "1", "2026-10-01"), sv(2, 1, "2", "2026-11-01"), sv(3, 2, "1", "2026-11-01")],
      deletions: [[2]],
    });
    const outcome = await r.store.read(async (tx) =>
      (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'results/0/target'",
          [r.done[0]?.seq as number],
        )
      ).rows.map((x) => (JSON.parse(x.body) as { outcome: string }).outcome),
    );
    expect(outcome).toEqual(["sources_changed"]);
  });

  it("a field left with no value either way is not resegmented: an empty item gone where the field had no value (state table)", async () => {
    // From seed 424242 of the property: B from 10-01 (#1); C from 11-03 (#2); a write over
    // 11-01..11-03 seen at #1, a candidate (#3). Deleting #1 leaves the entity on 11-01..11-03
    // alone, B 9 (the candidate), C with an item of no value there (it rests on #2). Deleting #2
    // then takes that item away: C has no value on 11-01..11-03 before and after, the values and
    // their stretches (no-value ones included) are the same, so the outcome is `sources_changed`
    // (09 §5.9 `outcome`), and the version table, which shows the same, moves no cell.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        {
          ...sv(2, 1, "1", "2026-11-03"),
          fields: { f3: { value: "1", sources: ["S20"] } },
        } as Op,
        sv(3, 1, "9", "2026-11-01", "2026-11-03", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[1], [2]],
    });
    const second = r.done[1]?.seq as number;
    const seen = await r.store.read(async (tx) => ({
      outcome: (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'results/0/target'",
          [second],
        )
      ).rows.map((x) => (JSON.parse(x.body) as { outcome: string }).outcome),
      moved: (
        await tx.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM t_t2_v1__ver
           WHERE row_id = $1 AND (rec_from = $2 OR rec_to = $2) AND intent <> 'schema_switch'`,
          [ENTITY, second],
        )
      ).rows[0]?.n,
    }));
    expect(seen).toEqual({ outcome: ["sources_changed"], moved: 0 });
  });

  it("rule 2's carried branch: a take resting on the item it carries, restated as dropped (event table)", async () => {
    // #4 (seen #2) writes 1, a candidate against #3; #5 takes it, carrying it. Deleting #2 makes
    // #4's seen version #1's 1: #4 a no-op, restated as dropped, the take's block resting on it.
    const r = await runFixed({
      schema: EVENT,
      ops: [
        w(1, 0, "1"),
        w(2, 1, "5"),
        w(3, 2, "9"),
        w(4, 2, "1", { acknowledge: undefined } as Partial<Op>),
        take(5, 4),
      ],
      deletions: [[2]],
    });
    const restated = await r.store.read(async (tx) =>
      (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'restated/%'",
          [r.done[0]?.seq as number],
        )
      ).rows.map((x) => JSON.parse(x.body) as { event: number; status: string }),
    );
    expect(restated).toEqual(
      expect.arrayContaining([expect.objectContaining({ event: 42, status: "dropped" })]),
    );
  });

  /** #4 (seen #1, evidence pointed at) a candidate against #2 and #3; #5 takes it. */
  const takenOverTwo = (): Op[] => [
    sv(1, 0, "1", "2026-10-01"),
    sv(2, 1, "2", "2026-11-01", "2026-11-03"),
    sv(3, 2, "2", "2026-11-07", "2026-11-09"),
    sv(4, 1, "1", "2026-11-01", "2026-11-09", {
      acknowledge: undefined,
      fields: { f2: { value: "1", sources: ["S4"], explicit: true } },
    } as Partial<Op>),
    take(5, 4),
  ];

  /** Deletion `n`'s list as written, as (giver, item). */
  const listOf = (r: Awaited<ReturnType<typeof runFixed>>, n: number) => {
    const ids = new Map(r.done.map((d) => [d.seq, d.id]));
    return r.store.read(async (tx) => (await listedOf(tx, r.done[n]?.seq as number, ids)).listed);
  };

  it("a block listed for a dep the deletion alone restates (state table)", async () => {
    // Deleting #2's words restates the take (#5) on #4's candidate, which rests on #2: the take's
    // blocks as written are on the list because this deletion alone restates their dep, not
    // because it deletes one (rule 1's second half). Shrunk from the property's sample that caught
    // a list leaving that half out.
    const r = await runFixed({ schema: STATE, ops: takenOverTwo(), deletions: [[2]] });
    expect(await listOf(r, 0)).toEqual(
      expect.arrayContaining(["written 52/f2/0", "written 52/f2/1"]),
    );
  });

  it("the second of two pending deletions lists from its replay alone (state table)", async () => {
    // #4's words deleted, then #1's with the first still pending. The second's list is from its
    // replay alone: the take's blocks as written, and the first deletion's restatements of them
    // (their deps restated by it alone), whatever the first deletion's replay did. Shrunk from the
    // property's sample that caught a list worked out with the other pending deletions.
    const r = await runFixed({ schema: STATE, ops: takenOverTwo(), deletions: [[4], [1]] });
    const first = r.done[0]?.id as string;
    expect(await listOf(r, 1)).toEqual(
      expect.arrayContaining([
        "written 52/f2/0",
        "written 52/f2/1",
        `${first} 52/f2/0`,
        `${first} 52/f2/1`,
      ]),
    );
  });

  /** A write keeping its own sources (`S…` names), value and interval apart. */
  const own = (
    op: number,
    seen: number,
    f2: string,
    sources: string[],
    validSources: string[],
    from: string,
    to?: string,
  ): Op =>
    ({
      kind: "write",
      op,
      event: op + 1,
      seen,
      ...span(from, to),
      fields: { f2: { value: f2, sources } },
      validSources,
      acknowledge: ["overwrite"],
      keepSources: true,
    }) as unknown as Op;

  it("the source of a revoke's interval deleted: the revoke goes, the value is back (state table)", async () => {
    // 03-deletion «区间参数»: a revoke over an interval has its interval as its only content.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-01", "2026-11-05") } as Op,
      ],
      deletions: [[2]],
    });
    expect(await listOf(r, 0)).toEqual(expect.arrayContaining(["written 22/existence/0"]));
    const [cells] = [await r.store.read((tx) => fromCells(tx, true, ["f2"]))];
    expect(cells.gaps).toEqual([{ from: null, to: "2026-10-01" }]);
  });

  it("a correction's default interval resting on what is deleted (state table)", async () => {
    // #3 corrects the value at its time (`corrected_span`), the item #2 gave there; deleting #2's
    // words leaves #1's item there, and #3's interval is worked out again on it.
    await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        sv(2, 1, "2", "2026-11-01"),
        w(3, 2, "3", { valid: "corrected_span", now: "2026-11-05" } as Partial<Op>),
      ],
      deletions: [[2]],
    });
  });

  it("the source of an interval alone deleted, not the value's: the write goes (state table)", async () => {
    // 03-deletion «区间参数»: the interval's source deleted, the write has no contribution on the
    // entity at all, though its value's source is still there.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        own(2, 1, "2", ["S2v"], ["S2i"], "2026-11-01", "2026-11-05"),
      ],
      deletions: [["S2i"]],
    });
    const [cells] = [await r.store.read((tx) => fromCells(tx, true, ["f2"]))];
    expect(cells.fields["f2"]?.map((x) => x.value)).toEqual(["1"]);
  });

  it("a field citing two sources, one of them cited by a later write too (state table)", async () => {
    // #2's f2 cites S2a and S2b (one field's sources are needed together); #3 cites S2b again by
    // `source_ref`. Deleting S2b takes #2's f2 and the whole of #3 away.
    await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        own(2, 1, "2", ["S2a", "S2b"], ["S2a"], "2026-11-01", "2026-11-05"),
        own(3, 2, "3", ["S2b"], ["S2b"], "2026-11-05", "2026-11-09"),
      ],
      deletions: [["S2b"]],
    });
  });

  it("a deletion opening an awaiting item (state table)", async () => {
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "5000", "2026-10-01"),
        sv(2, 1, "4000", "2026-11-10", "2026-11-20"),
        sv(3, 1, "3000", "2026-09-01", "2026-12-01", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[2]],
    });
    expect(await eventsOf$(r.store, r.done[0]?.seq as number)).toContain("item.created");
    // The item it opens has the entries an awaiting item has (09 §5.8): its target, the interval
    // it covers, what is in effect now, the proposal and what taking it would change.
    const entries = await r.store.read(async (tx) => {
      const x = await tx.query<{ path: string; body: string }>(
        `SELECT c.path, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
         WHERE e.type = 'item.created' AND e.op = $1 AND c.body IS NOT NULL ORDER BY c.path`,
        [r.done[0]?.seq as number],
      );
      return x.rows;
    });
    const groups = [...new Set(entries.map((x) => x.path.replace(/\/\d+$/, "")))].sort();
    expect(groups).toEqual(["current", "impact", "proposed", "scope_valid", "target"]);
    const target = JSON.parse(entries.find((x) => x.path === "target")?.body ?? "{}");
    expect(target).toMatchObject({
      type: "awaiting_confirmation",
      origin_event: 32,
      unit: ["f2"],
    });
  });

  it("a conflict's cause deleted: its item superseded (event table)", async () => {
    const r = await runFixed({
      schema: EVENT,
      ops: [w(1, 0, "45"), w(2, 1, "35"), w(3, 1, "30", { acknowledge: undefined } as Partial<Op>)],
      deletions: [[2]],
    });
    expect(await eventsOf$(r.store, r.done[0]?.seq as number)).toContain("item.superseded");
  });

  it("in the grace period, a write to a row the deletion does not affect: taken, the three ways still agree", async () => {
    const r = await runFixed({
      schema: EVENT,
      ops: [w(1, 0, "45"), w(2, 1, "35")],
      deletions: [[2]],
    });
    const before = await r.store.read(readTail);
    await r.store.write((tx) =>
      writeInTx(tx, {
        actor: USER as never,
        task: "other",
        now: "2026-11-10T08:00:00.000Z",
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
        visibility: { kind: "all" },
        params: { sv: 1, ops: [{ intent: "insert", table: "rows", set: { b: "12" } }] },
        reads: readBufferOf(r.store),
        newId: (kind) => (kind === "row" ? OTHER_ROW : `s_${"8".repeat(16)}`),
      }),
    );
    expect(((await r.store.read(readTail))?.seq ?? 0) > (before?.seq ?? 0)).toBe(true);
    // The row deleted from: as before the write (the three ways, the replay over the whole store).
    const unknown = new Set<string>();
    await compareOn(EVENT, unknown)(r.store, r.entries, r.model, r.done);
    expect([...unknown]).toEqual([]);
    // The row written: in effect as the reference evaluator gives that write alone.
    const base = await r.store.read(async (tx) => {
      const x = await tx.query<{ seq: unknown; op: unknown }>(
        "SELECT seq, op FROM log_events WHERE type = 'write.base' AND target_row = $1",
        [OTHER_ROW],
      );
      return { seq: Number(x.rows[0]?.seq), op: Number(x.rows[0]?.op) };
    });
    const ref = evaluateLog(EVENT, [
      {
        kind: "write",
        op: base.op,
        event: base.seq,
        seen: 0,
        fields: { f2: { value: "12", sources: ["S"] } },
      } as Op,
    ]).final;
    expect(
      readable(
        await r.store.read((tx) => fromCells(tx, false, ["f2", "f3"], undefined, OTHER_ROW)),
      ),
    ).toEqual(
      readable({
        exists: ref.exists,
        gaps: ref.gaps,
        fields: Object.fromEntries(
          ["f2", "f3"].map((f) => [f, (ref.fields as Record<string, unknown>)[f] ?? []]),
        ),
      }),
    );
  });

  it("in the grace period, on the row the deletion affects: no decision, no undo, no write; nothing appended", async () => {
    // As in "a deletion opening an awaiting item": the entity is affected by the pending deletion.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "5000", "2026-10-01"),
        sv(2, 1, "4000", "2026-11-10", "2026-11-20"),
        sv(3, 1, "3000", "2026-09-01", "2026-12-01", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[2]],
    });
    const [item] = await r.store.read(async (tx) =>
      (
        await tx.query<{ id: string; v: unknown }>(
          "SELECT id, version_op AS v FROM pending_items WHERE state = 'open'",
        )
      ).rows.map((x) => ({ id: x.id, ver: `iv_${x.id.slice(3)}.${Number(x.v)}.0` })),
    );
    expect(item).toBeDefined();
    const refused = async (f: () => Promise<unknown>) => {
      const at = (await r.store.read(readTail))?.seq;
      let e: { code?: string; detail?: { reason?: string } } | undefined;
      try {
        await f();
      } catch (x) {
        e = x as typeof e;
      }
      expect((await r.store.read(readTail))?.seq).toBe(at);
      return [e?.code, e?.detail?.reason];
    };
    const [row] = (await r.store.read(
      async (tx) =>
        (
          await tx.query<{ ver: unknown }>(
            "SELECT MAX(rec_from) AS ver FROM t_t2_v1__ver WHERE row_id = $1",
            [ENTITY],
          )
        ).rows,
    )) as { ver: unknown }[];
    const ver = `v${Number(row?.ver)}.0`;
    const send = (params: Record<string, unknown>) =>
      r.store.write((tx) =>
        writeInTx(tx, {
          actor: USER as never,
          task: "grace",
          now: "2026-11-10T08:00:00.000Z",
          windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
          visibility: { kind: "all" },
          params,
          reads: readBufferOf(r.store),
          newId: () => `s_${"8".repeat(16)}`,
        }),
      );
    expect(
      await refused(() =>
        resolveOp(r.store, opsCtx("grace", "2026-11-10T08:00:00.000Z"), {
          id: item?.id,
          item_ver: item?.ver,
          decision: "confirm",
        }),
      ),
    ).toEqual(["invalid_argument", "pending_deletion_target"]);
    expect(
      await refused(() =>
        send({ sv: 1, ops: [{ table: "entities", entity: ENTITY, ver, revert: { undo: 20 } }] }),
      ),
    ).toEqual(["invalid_argument", "pending_deletion_target"]);
    expect(
      await refused(() =>
        send({
          sv: 1,
          ops: [
            {
              intent: "update",
              table: "entities",
              entity: ENTITY,
              ver,
              valid_from: "2026-12-05",
              valid_to: "2026-12-10",
              set: { b: "1" },
            },
          ],
        }),
      ),
    ).toEqual(["internal", "not_implemented"]);
    const unknown = new Set<string>();
    await compareOn(STATE, unknown)(r.store, r.entries, r.model, r.done);
    expect([...unknown]).toEqual([]);
  });

  it("one of an item's candidates deleted, another still in conflict (event table)", async () => {
    const r = await runFixed({
      schema: EVENT,
      ops: [
        w(1, 0, "45"),
        w(2, 1, "35"),
        w(3, 1, "30", { acknowledge: undefined } as Partial<Op>),
        w(4, 1, "25", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[3]],
    });
    expect(await eventsOf$(r.store, r.done[0]?.seq as number)).toContain("item.refreshed");
  });
});
