// What the delete-log properties check (delete-log-{state,event,added-field,days-apart,samples}
// .prop.test.ts, a file each so that CI spreads them over its shards).
//
// A deletion written into the log and read back, three ways (03-deletion «Definition of the result of a deletion»,
// «Each deletion lists all its positions on its own»; 09-event-format §3.5, §5.9): judged scenarios are written into storage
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
// cancellation's own entry (`cancelDeletion`, 03-deletion «Cancelling a deletion and the grace period»), and the reference given
// the same cancellation: the same three ways agree again, the items held among them (an item a
// cancellation put back is open to every later deletion and cancellation); sent again, the receipt
// gives the same rows, and a row's `ver` is there exactly when the reference has the row.
//
// Not here: field groups (the compiled slot has none). A shape this version refuses is skipped and
// counted by kind; the samples carried to the end and compared have a floor.

import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  appendDeletion,
  cancelDeletion,
  createOpsContext,
  executeDeletion,
  history,
  JudgeError,
  pending,
  planDeletionOf,
  type ReadTx,
  readBufferOf,
  readTail,
  reconcileLog,
  resolve as resolveOp,
  schemaDraft,
  WriteError,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  BlockModel,
  deletedContributions,
  judgeAsWrittenForTests,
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
import {
  DAYS,
  EVENT,
  enoughSamples,
  propRuns,
  STATE,
  soaking,
} from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { PgliteTenantStore } from "../backend.ts";
import { asGivenSeen, expectAsGiven, expectNoGuard } from "./as-given.fixture.ts";
import { confirmationsOver } from "./confirmed-entries.fixture.ts";
import {
  COMPILED,
  cellsTable,
  citedOf,
  DUE,
  ENTITY,
  fields,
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
} from "./delete-log.fixture.ts";
import { endsOf, type Scope } from "./kept-days.fixture.ts";
import { noneSaid, saysWhatChanges } from "./preview-says.fixture.ts";
import { replaysAsLive } from "./replays-as-live.fixture.ts";
import { openReusable, type ReusableStore, snapshot } from "./reusable-store.fixture.ts";

// A hung run fails rather than stalls: each property has a time limit, and the test a little more.
// The limit is not what the property checks: it still has to finish and pass all its runs. It is
// about four times the usual time, for a slow machine: on the CI runner the slower of the two
// properties takes 241 to 308 s on Node 24, 242 to 326 s on Node 26.
vi.setConfig({ testTimeout: 1_200_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 1_100_000, markInterruptAsFailure: true });

export const RUNS = propRuns(60);
/** The seed by default, so that a run says the same as the last one. */
const DEFAULT_SEED = 20261127;
// The soak runs (`PROP_COVERAGE` set) take a new one each time, drawn here rather than by fast-check so
// that every message has it; `PROP_SEED` replays one.
export const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : soaking()
      ? Math.floor(Math.random() * 2 ** 31)
      : DEFAULT_SEED;
/**
 * Beside the soak's coverage of this run (`PROP_COVERAGE`), which it keeps of every run: what a passing
 * run prints is not kept. The seed as the file starts, so that it is known of a run stopped too.
 */
const note = (x: Record<string, unknown>) => {
  const beside = process.env["PROP_COVERAGE"];
  if (beside) appendFileSync(`${beside}.seeds`, `${JSON.stringify({ seed: SEED, ...x })}\n`);
};
note({ runs: RUNS });
/** The deletions' IDs, in turn. */
// The property takes at most three; the fixed samples, up to six.
const DELETIONS = [7, 8, 9, 6, 5, 4].map((d) => `pi_${String(d).repeat(16)}`);
let newItems = 0;

/**
 * A write sent after the deletions with a `ver` from before at least one deletion event on the
 * row (a confirmation or a cancellation), through the write path: it missed those events, which
 * are L of the conflict criterion (09-references-conflict-sync «Conflict criteria»).
 */
interface StaleWrite {
  /**
   * A revoke instead of an update: `fields` and `value` are not sent; on state tables the interval
   * is, `whole` a revoke of the entity over the whole time (no interval given).
   */
  readonly revoke?: "interval" | "whole";
  /**
   * The version sent: an index, taken modulo their number, into the row's versions earlier than
   * the last deletion event, ascending.
   */
  readonly ver: number;
  readonly fields: readonly ("f2" | "f3")[];
  readonly value: string;
  /** State tables: the interval, `to` null for open, `next_change` for the default end. */
  readonly from: string;
  readonly to: string | null | "next_change";
  readonly acknowledge?: true;
}
/** What a stale write sent came to: its version, operation and each field's results. */
interface StaleSent {
  readonly ver: number;
  readonly op: number;
  /** The version lies between a deletion's confirmation and its cancellation. */
  readonly between: boolean;
  /** The version was current, as the write recorded it (and the test found it). */
  readonly current: boolean;
  readonly results: Record<string, string[]>;
}
/** When the stale writes are sent: after the deletions, within their grace period. */
const STALE_NOW = "2026-11-10T08:00:00.000Z";
/** The days a stale write's interval is drawn from: the scenarios', and some far from them. */
const STALE_DAYS = ["2026-09-01", "2026-10-01", ...DAYS, "2026-12-01", "2027-01-01"];
/**
 * A random stale write (the property's stale step): an update of one or both fields, or a revoke;
 * on state tables over two of `STALE_DAYS`, open, or to the next change (updates only).
 */
const staleWrite = fc
  .record({
    ver: fc.nat(),
    revoke: fc.constantFrom(undefined, undefined, undefined, "interval" as const, "whole" as const),
    fields: fc.constantFrom<readonly ("f2" | "f3")[]>(["f2"], ["f3"], ["f2", "f3"]),
    value: fc.constantFrom("1", "5", "x"),
    ends: fc.uniqueArray(fc.nat(STALE_DAYS.length - 1), { minLength: 2, maxLength: 2 }),
    to: fc.constantFrom("given" as const, "given" as const, "open" as const, "next" as const),
    acknowledge: fc.boolean(),
  })
  .map(({ revoke, ends, to, acknowledge, ...rest }): StaleWrite => {
    const [a, b] = [...ends].sort((x, y) => x - y) as [number, number];
    return {
      ...rest,
      ...(revoke !== undefined ? { revoke } : {}),
      from: STALE_DAYS[a] as string,
      to:
        to === "open"
          ? null
          : to === "next" && revoke === undefined
            ? "next_change"
            : (STALE_DAYS[b] as string),
      ...(acknowledge ? { acknowledge: true as const } : {}),
    };
  });
/** None in some samples, one in most, two in some. */
export const staleWrites = fc.oneof(
  { weight: 1, arbitrary: fc.constant([] as StaleWrite[]) },
  { weight: 3, arbitrary: fc.array(staleWrite, { minLength: 1, maxLength: 1 }) },
  { weight: 1, arbitrary: fc.array(staleWrite, { minLength: 2, maxLength: 2 }) },
);
/** The ops of the fixed sample of a deletion leaving the entity with no value (state table). */
export const STALE_GAP_OPS = [
  {
    kind: "write",
    op: 20,
    event: 21,
    seen: 10,
    valid: {
      from: {
        mode: "given",
        value: "2026-10-01",
      },
      to: {
        mode: "open",
      },
    },
    fields: {
      f2: {
        value: "1",
        sources: ["S1"],
        explicit: false,
      },
    },
    acknowledge: ["overwrite"],
  },
  {
    kind: "write",
    op: 40,
    event: 41,
    seen: 30,
    valid: {
      from: {
        mode: "given",
        value: "2026-11-01",
      },
      to: {
        mode: "given",
        value: "2026-11-03",
      },
    },
    fields: {
      f3: {
        value: "1",
        sources: ["S6"],
        explicit: false,
      },
    },
    acknowledge: ["overwrite"],
  },
  {
    kind: "write",
    op: 60,
    event: 61,
    seen: 50,
    valid: {
      from: {
        mode: "given",
        value: "2026-11-01",
      },
      to: {
        mode: "given",
        value: "2026-11-05",
      },
    },
    fields: {
      f3: {
        value: "1",
        sources: ["S4"],
        explicit: false,
      },
    },
    acknowledge: ["overwrite"],
  },
  {
    kind: "write",
    op: 70,
    event: 71,
    seen: 30,
    valid: {
      from: {
        mode: "given",
        value: "2026-11-07",
      },
      to: {
        mode: "open",
      },
    },
    fields: {
      f2: {
        value: "9",
        sources: ["S6"],
        explicit: false,
      },
    },
  },
];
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

/**
 * A list of positions as (giver, item): the block model's terms. The checksums of switches
 * (`<seq> tables/<t>`) are returned apart, the hashes of decisions (`<seq> confirmation`, those still
 * there) too, and so are unknown paths.
 */
export async function listedOf(
  tx: ReadTx,
  seq: number,
  idOfSeq: ReadonlyMap<number, string>,
): Promise<{
  listed: string[];
  checksums: string[];
  confirmations: { listed: string[]; due: string[] };
  unknown: string[];
}> {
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
  const checksums: string[] = [];
  const confirmations: string[] = [];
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
    } else if (type === "schema.switched" && /^tables\/t\d+$/.test(p.path)) {
      checksums.push(`${p.seq} ${p.path}`);
    } else if (type === "item.resolved" && p.path === "confirmation") {
      const there = await tx.query(
        "SELECT 1 FROM log_content WHERE seq = $1 AND path = 'confirmation' AND body IS NOT NULL",
        [p.seq],
      );
      if (there.rows.length > 0) confirmations.push(`${p.seq} ${p.path}`);
    } else if (!SKIPPED.some((s) => s.type === type && s.path.test(p.path))) {
      unknown.push(`${type} ${p.seq} ${p.path}`);
    }
  }
  return {
    listed: [...listed].sort(),
    checksums: checksums.sort(),
    confirmations: { listed: confirmations, due: await confirmationsOver(tx, positions) },
    unknown,
  };
}

export let main: ReusableStore;
let scratch: ReusableStore;
/** A second empty storage, for an import's log replayed from empty (`replaysAsLive`). */
let spare: ReusableStore;
/** The storages, opened for a test file and closed after it. */
export function useStores(): void {
  beforeAll(async () => {
    main = await openReusable("saveslot-delete-log-prop-");
    scratch = await openReusable("saveslot-delete-log-prop-scratch-");
    spare = await openReusable("saveslot-delete-log-prop-spare-");
  }, 120_000);
  afterAll(async () => {
    await main?.close();
    await scratch?.close();
    await spare?.close();
  }, 120_000);
}

/** `STATE` with no required field. */
export const LOOSE: TableSchema = { kind: "state", required: [] };

export const both = [
  ["state", STATE, true],
  ["event", EVENT, false],
] as const;

type Compare = (
  store: PgliteTenantStore,
  entries: readonly LogEntry[],
  model: InstanceType<typeof BlockModel>,
  done: readonly { id: string; seq: number }[],
  confirmed?: readonly { id: string; seq: number }[],
  /** The reference evaluator's options (`forcedWhole`, as the stale step gives it). */
  options?: Parameters<typeof evaluateLog>[2],
) => Promise<void>;

/**
 * Where the kernel counts a deletion event a write missed as changing a unit whole (09-references
 * «Conflict criteria», "The interval of L": a block of its results for the unit on the list of
 * positions of a deletion in the current deleted set, `write/deletion-external.ts` `untrusted`),
 * from the store: by the event's operation, the fields whose `results/<k>/fields/…` blocks a pending
 * deletion lists or a carried-out one cleared, and "existence" where its `results/<k>/existence`
 * block is. The reference evaluator has no real deps and approximates this by ends; it is given
 * the kernel's, for the current deleted set only (`forcedWhole`), as replay-deletion.prop.test.ts
 * gives it. Every other deleted set keeps the approximation.
 */
/** Set by a fixed sample: the reference evaluator left to its own approximation, no kernel's lists. */
let approximateOnly = false;
export const setApproximateOnly = (on: boolean): void => {
  approximateOnly = on;
};
async function forcedWholeOf(
  store: PgliteTenantStore,
  row: string,
  entries: readonly LogEntry[],
): Promise<Parameters<typeof evaluateLog>[2]> {
  if (approximateOnly) return {};
  const rows = await store.read(
    async (tx) =>
      (
        await tx.query<{ seq: unknown; path: string }>(
          `SELECT b.seq, b.path FROM log_content t
           JOIN log_events e ON e.seq = t.seq AND e.type IN ('deletion.confirmed', 'deletion.cancelled')
           JOIN log_content b ON b.seq = t.seq
             AND (b.path LIKE 'results/' || split_part(t.path, '/', 2) || '/fields/%'
               OR b.path = 'results/' || split_part(t.path, '/', 2) || '/existence')
           WHERE t.path LIKE 'results/%/target' AND t.body IS NOT NULL
             AND (t.body::jsonb ->> 'row' = $1 OR t.body::jsonb ->> 'entity' = $1)
             AND (b.removed_by IS NOT NULL
               OR EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = b.seq AND p.path = b.path))`,
          [row],
        )
      ).rows,
  );
  const whole = new Map<number, Set<string>>();
  for (const r of rows) {
    const unit = r.path.endsWith("/existence") ? "existence" : (r.path.split("/")[3] as string);
    const at = Number(r.seq);
    whole.set(at, (whole.get(at) ?? new Set()).add(unit));
  }
  // The current deleted set: the sources of the deletions neither cancelled nor carried out.
  const over = new Set(
    entries.flatMap((e) =>
      e.kind === "cancel" || e.kind === "execute" ? [(e as { id: string }).id] : [],
    ),
  );
  const now = new Set(
    entries.flatMap((e) =>
      e.kind === "deletion" && !over.has((e as { id: string }).id)
        ? [...(e as { sources: readonly string[] }).sources]
        : [],
    ),
  );
  return {
    forcedWhole: (op, deleted) =>
      deleted.size === now.size && [...now].every((x) => deleted.has(x as never))
        ? ((whole.get(op) ?? new Set()) as unknown as ReadonlySet<never>)
        : undefined,
  };
}

/**
 * The criterion of a deletion as a change of a row (01-objects «The version mark ver»), against the version
 * table, at confirmation or cancellation `seq` (the run's "event" table is the store's timeless one,
 * `time: none`, which the reference models with the event table's rules): a row its results list with an outcome other than `sources_changed`
 * opened or closed a cell there; a row they do not list moved none, but for a row of an event or
 * timeless table revoked before it and after it (apply settles its values from the sources table).
 */
async function criterionHolds(store: PgliteTenantStore, isState: boolean, seq: number) {
  const id = isState ? ENTITY : ROW;
  await store.read(async (tx) => {
    const table = await cellsTable(tx, isState);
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

export const READ_CTX = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 86_400_000,
    now: "2026-11-11T05:00:00.000Z",
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
export type Json = any;
/** The days a result gives under `keys`, at any depth. */
export const daysUnder = (x: unknown, keys: readonly string[]): Set<string> =>
  new Set(
    [...JSON.stringify(x).matchAll(new RegExp(`"(${keys.join("|")})":"([0-9-]+)"`, "g"))].map(
      (m) => m[2] as string,
    ),
  );

/**
 * On the timeless table, under the deletions pending, cancelled or carried out: whether the row
 * exists, replayed from `changes` oldest first, is whether the version table has a cell of it
 * open now (04-contract «The entries of changes»). An entry makes the row exist, unless its single
 * `"*"` has `before` only (a deletion takes it away from there on); a result marked
 * `partially_deleted` with no entry for the row says it cannot be followed, and is not compared.
 */
async function presenceReplays(store: PgliteTenantStore, seen: { presenceChecked: number }) {
  const ch: Json = await history(store, READ_CTX(), {
    table: "rows",
    mode: "changes",
    since: 0,
  } as never);
  const mine = (ch.changes as Json[]).filter((e) => e.target?.row === ROW);
  if (mine.length === 0 && ch.partially_deleted === true) return;
  let exists = false;
  for (const e of [...mine].sort((a, b) => a.seq - b.seq)) {
    const star = e.fields?.["*"];
    exists = !(star !== undefined && !Array.isArray(star) && !("after" in star));
  }
  const open = await store.read(async (tx) =>
    tx.query(
      `SELECT 1 FROM ${await cellsTable(tx, false)} WHERE row_id = $1 AND rec_to IS NULL LIMIT 1`,
      [ROW],
    ),
  );
  seen.presenceChecked++;
  expect({ exists, from: mine.map((e) => [e.seq, e.intent, e.fields?.["*"]]) }).toEqual({
    exists: open.rows.length > 0,
    from: mine.map((e) => [e.seq, e.intent, e.fields?.["*"]]),
  });
}

/**
 * A state-table history with its days spread out: each stated day its own, their order kept, one in
 * three stated again where its rank comes back. The scenario takes its days from a handful, so a
 * removed write's day is mostly stated by a kept one as well, and the check then has nothing to say. A no-op is left out: whether a value is the one in effect depends on the days.
 */
export function daysApart<A, B>(ops: readonly A[], stale: readonly B[]): [A[], B[]] {
  const text = JSON.stringify([ops, stale], (k, v) => (k === "noop" ? undefined : v));
  const DAY = /"(2026-\d\d-\d\d)"/g;
  const ranks = [...new Set([...text.matchAll(DAY)].map((m) => m[1] as string))].sort();
  const spread = new Map<string, string[]>();
  const out = text.replace(DAY, (_, d: string) => {
    const had = spread.get(d) ?? [];
    spread.set(d, had);
    if (had.length % 3 === 2 || had.length > 23) had.push(had[had.length - 2] as string);
    else
      had.push(
        new Date(Date.UTC(2026, 0, 1 + ranks.indexOf(d) * 24 + had.length))
          .toISOString()
          .slice(0, 10),
      );
    return JSON.stringify(had.at(-1));
  });
  return JSON.parse(out) as [A[], B[]];
}

/**
 * On a state table, under the deletions, checks of the days the reads give, by the definition of
 * 03-deletion «Version table» as kept-days.fixture.ts has it, both ways. `as_of` is read at each
 * `changes` entry's operation and the one before.
 *
 * - Every end `as_of` or an entry gives, a date or open, is stated by a request still kept: on a
 *   field read that has an end there, on the entry's field, or, on existence, on any.
 * - An end left out has a reason: one of the ends the stretch may have is not to be given.
 * - On a row no pending deletion touches nothing is left out.
 * - A stretch with a value withheld and no other value is not listed.
 * - Every day the details of an item give (its previous, effective and current stretches) is one a
 *   request still kept states.
 * `valid_to_inclusive` is not checked: it is `valid_to` less a day, and `valid_to` is.
 */
export async function changesDaysInAsOf(
  store: PgliteTenantStore,
  seen: {
    daysChecked: number;
    endsLeftOut: number;
    asOfEndsChecked: number;
    stretchesChecked: number;
    itemDays: number;
  },
  /** Changes what `changes` gave before it is checked, for the cases that try the check itself. */
  alter?: (changes: Json[]) => void,
) {
  const ctx = READ_CTX();
  const ends = await endsOf(store, await store.read((tx) => cellsTable(tx, true)), ENTITY);
  const ENDS = ["valid_from", "valid_to"] as const;
  /** One stretch's two ends against the definition; how many it gives. */
  const check = async (
    ats: readonly number[],
    scope: Scope,
    stretch: Json,
    where: Json,
  ): Promise<number> => {
    let given = 0;
    for (const end of ENDS) {
      const other = stretch[end === "valid_from" ? "valid_to" : "valid_from"];
      if (end in stretch) {
        const day = stretch[end] as string | null;
        // An open start is said by nobody, and always given.
        if (end === "valid_from" && day === null) continue;
        given++;
        expect({ end, day, given: await ends.given(ats, scope, day), where }).toEqual({
          end,
          day,
          given: true,
          where,
        });
        continue;
      }
      seen.endsLeftOut++;
      const hidden = await ends.hidden(ats, scope, end === "valid_from" ? "from" : "to", other);
      // `leftOut` first: a printed difference shows the lines near it, not the whole entry.
      const leftOut = hidden === undefined ? undefined : { stretch, scope, hidden };
      expect({ leftOut, touched: ends.touched, where }).toEqual({
        leftOut: undefined,
        touched: true,
        where,
      });
    }
    return given;
  };
  const ch: Json = await history(store, ctx, {
    table: "entities",
    mode: "changes",
    since: 0,
  } as never);
  alter?.(ch.changes as Json[]);
  const ops = new Set<number>();
  for (const e of ch.changes as Json[]) {
    if (e.target?.entity !== ENTITY) continue;
    ops.add(e.seq).add(e.seq - 1);
    for (const [name, value] of Object.entries(e.fields as Record<string, Json>)) {
      const scope: Scope =
        name === "*" ? "existence" : Object.keys(NAME).filter((f) => NAME[f] === name);
      for (const p of Array.isArray(value) ? value : [])
        if (p.valid !== undefined)
          seen.daysChecked += await check([e.seq, e.seq - 1], scope, p.valid, { name, entry: e });
    }
  }
  for (const op of ops) {
    const r: Json = await history(store, ctx, {
      table: "entities",
      entity: ENTITY,
      mode: "as_of",
      as_of: op,
    } as never).catch(() => ({ rows: [] }));
    for (const row of (r.rows ?? []) as Json[]) {
      seen.stretchesChecked++;
      const values = Object.values((row.values ?? {}) as Record<string, unknown>);
      expect({
        as_of: op,
        nothingLeft: values.length < fields.length && values.every((v) => v === null),
        row,
      }).toEqual({ as_of: op, nothingLeft: false, row });
      seen.asOfEndsChecked += await check([op], "row", row, { as_of: op, rows: r.rows });
    }
  }
  const items = await store.read((tx) =>
    tx.query<{ id: string }>(
      `SELECT DISTINCT t.body::jsonb ->> 'item' AS id FROM log_events e
       JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       WHERE e.type LIKE 'item.%' AND t.body::jsonb ->> 'item' IS NOT NULL`,
    ),
  );
  for (const { id } of items.rows) {
    const item: Json = await pending(store, ctx, { id } as never);
    const days = daysUnder(item, ENDS);
    const unstated = [...days].filter((d) => !ends.stated(d));
    expect({ unstated, item }).toEqual({ unstated: [], item });
    seen.itemDays += days.size;
  }
}

/**
 * What the reference evaluator's state shows, as a read of the store is compared with it: the
 * row's view (`readable`) and the items in effect with their stretches (`storedItems`).
 */
function referenceSide(
  schema: TableSchema,
  ref: ReturnType<typeof evaluateLog>["final"],
): { view: ReturnType<typeof readable>; items: string[] } {
  const isState = schema.kind === "state";
  const ids = ["f2", "f3"];
  // What a read shows (`readable`): a field empty all along with no giver is not compared, as
  // the store may keep an empty cell where the reference lists nothing (a row created again).
  const view = readable({
    exists: ref.exists,
    gaps: ref.gaps,
    fields:
      ref.exists || isState
        ? Object.fromEntries(ids.map((f) => [f, (ref.fields as Record<string, unknown>)[f] ?? []]))
        : {},
  });
  // The source table holds the items in effect only: candidates and awaiting writes are in the
  // pending items, compared live against replayed (a deletion finds their contributions from
  // the log, not this table).
  const items = ref.items
    .filter((x) => x.status === "applied" || x.status === "corroborated")
    .flatMap((x) => {
      const v = (isState ? x.valid : [WHOLE]) as { from: string | null; to: string | null }[];
      return v.map((s) => `${x.event}/${x.target}/${x.k} ${x.status} ${s.from}..${s.to}`);
    })
    .sort();
  return { view, items };
}

/** The item refs (event, target, k) in an item event's block body, nested ones included. */
function itemRefsIn(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(itemRefsIn);
  if (v === null || typeof v !== "object") return [];
  const o = v as Record<string, unknown>;
  const here =
    typeof o["event"] === "number" && typeof o["field"] === "string"
      ? [`${o["event"]}/${o["field"]}/${o["k"] ?? 0}`]
      : typeof o["event"] === "number" && typeof o["existence"] === "number"
        ? [`${o["event"]}/existence/${o["existence"]}`]
        : [];
  return [...here, ...Object.values(o).flatMap(itemRefsIn)];
}

/** The store's side of `referenceSide`, read in `tx`. */
async function storeSide(
  tx: Parameters<Parameters<PgliteTenantStore["read"]>[0]>[0],
  isState: boolean,
): Promise<{ view: ReturnType<typeof readable>; items: string[] }> {
  return {
    view: readable(await fromCells(tx, isState, ["f2", "f3"])),
    items: await storedItems(tx, isState ? ENTITY : ROW),
  };
}

/** The three sides and the block model, after the deletions so far. */
export function compareOn(schema: TableSchema, unknownPaths: Set<string>): Compare {
  const isState = schema.kind === "state";
  return async (
    store: PgliteTenantStore,
    entries: readonly LogEntry[],
    model: InstanceType<typeof BlockModel>,
    done: readonly { id: string; seq: number }[],
    /** Every deletion confirmed, cancelled ones too: a list names an earlier one by its seq. */
    confirmed: readonly { id: string; seq: number }[] = done,
    options?: Parameters<typeof evaluateLog>[2],
  ) => {
    const id = isState ? ENTITY : ROW;
    const ids = ["f2", "f3"];
    const ref = evaluateLog(schema, entries as LogEntry[], options).final;
    const { view: refView, items: refItems } = referenceSide(schema, ref);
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
      const { listed, checksums, confirmations, unknown } = await store.read((tx) =>
        listedOf(tx, d.seq, idOfSeq),
      );
      for (const u of unknown) unknownPaths.add(u);
      const blocks = model.deletions.get(d.id)?.positions ?? new Set();
      const want = [...blocks]
        .map((b) => `${b.kind === "written" ? "written" : b.from} ${b.item}`)
        .sort();
      expect({ deletion: d.id, listed: [...new Set(listed)] }).toEqual({
        deletion: d.id,
        listed: [...new Set(want)],
      });
      // The hash of each decision that confirmed an entry listed, and no other (09 §5.8, §5.9).
      expect({ deletion: d.id, confirmations: confirmations.listed }).toEqual({
        deletion: d.id,
        confirmations: confirmations.due,
      });
      // The checksum a switch recorded for the row's table comes from every row written before it
      // (09 §5.5): listed for each switch between a write the list takes something of and the deletion.
      const first = Math.min(
        ...[...blocks].flatMap((b) => (b.kind === "written" ? [Number(b.item.split("/")[0])] : [])),
      );
      const switches = await store.read((tx) =>
        tx.query<{ seq: unknown }>(
          "SELECT seq FROM log_events WHERE type = 'schema.switched' AND seq > $1 AND seq < $2",
          [Number.isFinite(first) ? first : d.seq, d.seq],
        ),
      );
      expect({ deletion: d.id, checksums }).toEqual({
        deletion: d.id,
        checksums: switches.rows
          .map((x) => `${Number(x.seq)} tables/${isState ? "t2" : "t1"}`)
          .sort(),
      });
    }
  };
}

export const NAME: Record<string, string> = { f2: "b", f3: "c" };

export const opsCtx = (task: string, now: string) =>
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

/**
 * Both tables given an optional field that no write sets, by a schema draft: the rows there are
 * keep their values, so the reference, which knows no such field, still says what each row is.
 */
async function addField(store: PgliteTenantStore) {
  const note = { name: "d", type: "text", description: "d" };
  const table = (t: (typeof COMPILED.tables)[number]) => ({
    name: t.name,
    kind: t.kind,
    description: t.description,
    time: t.time,
    fields: [...t.fields.map(({ id: _, ...f }) => f), note],
  });
  const ctx = opsCtx("add a field", NOW_DELETE);
  const out = (await schemaDraft(store, ctx, {
    document: {
      slot: COMPILED.name,
      base_version: 1,
      timezone: COMPILED.timezone,
      tables: COMPILED.tables.map(table),
    },
  } as never)) as { item?: { id: string; item_ver: string } | null };
  if (out.item != null)
    await resolveOp(store, ctx, {
      id: out.item.id,
      decision: "confirm",
      item_ver: out.item.item_ver,
    } as never);
  expect(await store.read((tx) => cellsTable(tx, true))).toBe("t_t2_v2__ver");
}

/** The check on one table: samples written, deleted from and compared (`checkSample`), and its counts. */
export function tableCheck(schema: TableSchema, isState: boolean) {
  const seen = {
    samples: 0,
    /** Samples whose tables were given a field before one of their deletions. */
    switched: 0,
    compared: 0,
    deletions: 0,
    skipped: 0,
    referenced: 0,
    /** Deletions of an interval's own source (a split write's, or a revoke's). */
    intervalSource: 0,
    revokeInterval: 0,
    cancelled: 0,
    /** Samples where a deletion was carried out with another still pending, then checked. */
    executedWithPending: 0,
    /** Samples whose first deletion was carried out and the log compared after it (`replaysAsLive`). */
    replayedAsLive: 0,
    /** Of those, with another deletion still pending at the export. */
    replayedWithPending: 0,
    /** Row presence replayed from `changes` and checked against the version table (timeless). */
    presenceChecked: 0,
    /** Ends of `changes` entries checked against the requests kept (state table). */
    daysChecked: 0,
    /** Ends left out, in both, each checked to have a reason. */
    endsLeftOut: 0,
    /** Ends of `as_of` stretches checked against the requests kept, at the ops probed. */
    asOfEndsChecked: 0,
    /** `as_of` stretches checked to have a value left where one is withheld. */
    stretchesChecked: 0,
    /** Days the details of items give, checked against the requests kept. */
    itemDays: 0,
    /** Samples that sent a stale write after the deletions (`StaleWrite`) and compared after it. */
    stale: 0,
    /** Stale writes taken, by what one of their fields came to: a candidate, or applied. */
    staleCandidate: 0,
    staleApplied: 0,
    /** Stale writes whose version lies between a deletion's confirmation and its cancellation. */
    staleBetween: 0,
    /** Stale revokes taken (each also counted by its result above). */
    staleRevoke: 0,
    /** Stale writes refused, the reference refusing them too. */
    staleRefused: 0,
    /**
     * Stale writes taken, by how the row they leave compares with the reference's, on the old
     * reading (every row as written) and on this one: the old one off and this one agreeing (what
     * judging on the deletions' replay fixed); both off. Old agreeing and this one off fails.
     */
    staleFixed: 0,
    staleBothOff: 0,
    /** (event, target) the reference evaluator has a deletion delete or restate on its own, compared with the block model's. */
    restatedAloneCompared: 0,

    /** Item refs in the item events stale writes appended, and those not an item of the reference. */
    itemRefs: 0,
    itemRefsMissing: 0,
    /** Candidate indices the stale writes' item events gave, each checked to be new in its item. */
    candidateIndices: 0,
    /** Stale writes refused not_found naming the pending deletions. */
    staleGonePending: 0,
  };
  /** The days each list of the previews accounts for (`saysWhatChanges`). */
  const said = noneSaid();
  const refused: Record<string, number> = {};
  const unknownPaths = new Set<string>();

  const compare: Compare = (...x) => compareOn(schema, unknownPaths)(...x);

  /**
   * Write `params` on the old reading (`judgeAsWrittenForTests`), in a transaction rolled back:
   * the row it leaves (`storeSide`), or its refusal. Its own item IDs and read buffer, so the
   * write sent after it is as without it.
   */
  const asWrittenTrial = async (
    store: PgliteTenantStore,
    params: Record<string, unknown>,
  ): Promise<{ view: ReturnType<typeof readable>; items: string[] } | { refused: string }> => {
    const rollback = Symbol("rollback");
    let out: { view: ReturnType<typeof readable>; items: string[] } | { refused: string } = {
      refused: "none",
    };
    let trialItems = 0;
    judgeAsWrittenForTests(true);
    try {
      await store.write(async (tx) => {
        try {
          await writeInTx(tx, {
            actor: USER as never,
            task: "stale-as-written",
            now: STALE_NOW,
            windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
            visibility: { kind: "all" },
            params: params as never,
            reads: readBufferOf({}),
            newId: (kind) =>
              kind === "item"
                ? `pi_XX${String(++trialItems).padStart(14, "0")}`
                : `s_7${String(++trialItems).padStart(15, "0")}`,
          });
          out = await storeSide(tx, isState);
        } catch (e) {
          if (!(e instanceof WriteError)) throw e;
          out = { refused: `${e.code} ${String((e.detail as { reason?: unknown }).reason)}` };
        }
        throw rollback;
      });
    } catch (e) {
      if (e !== rollback) throw e;
    } finally {
      judgeAsWrittenForTests(false);
    }
    return out;
  };

  /**
   * Sends stale write `s` (the `k`th of the sample) and gives the reference evaluator's entry for
   * it: `none` when the row has no version before its last deletion event; `refused` when the
   * write path refuses it as not implemented (counted, not compared); `rejected` when it is
   * refused and the reference evaluator refuses it too. Any other refusal, or a refusal of one
   * side only, fails.
   */
  const sendStale = async (
    store: PgliteTenantStore,
    entries: readonly LogEntry[],
    s: StaleWrite,
    k: number,
  ): Promise<
    "none" | { refused: string } | { rejected: true } | { entry: LogEntry; sent: StaleSent }
  > => {
    const id = isState ? ENTITY : ROW;
    const events = entries.filter((e) => e.kind === "deletion" || e.kind === "cancel");
    const last = events.at(-1)?.op;
    if (last === undefined) return "none";
    const versions = await store.read(async (tx) =>
      (
        await tx.query<{ v: unknown }>(
          `SELECT DISTINCT rec_from AS v FROM ${await cellsTable(tx, isState)}
           WHERE row_id = $1 AND intent <> 'schema_switch' ORDER BY 1`,
          [id],
        )
      ).rows.map((x) => Number(x.v)),
    );
    const earlier = versions.filter((v) => v < last);
    if (earlier.length === 0) return "none";
    const ver = earlier[s.ver % earlier.length] as number;
    // The version is current when the row has had no change after it (01-objects "Whether the
    // version a write saw is current"): a later version of any other operation, or a deletion
    // confirmation or cancellation whose results list the row with an outcome other than
    // `sources_changed`, told from that metadata alone (its cells do not count either way).
    const changes = await store.read(async (tx) =>
      (
        await tx.query<{ seq: unknown; type: string; body: string | null }>(
          `SELECT e.seq, e.type, c.body FROM log_events e
           LEFT JOIN log_content c ON c.seq = e.seq AND c.path LIKE 'results/%/target'
           WHERE e.seq > $1 AND e.type IN ('deletion.confirmed', 'deletion.cancelled')`,
          [ver],
        )
      ).rows.map((x) => ({
        seq: Number(x.seq),
        change:
          x.body !== null &&
          (({ row, entity, outcome }: { row?: string; entity?: string; outcome: string }) =>
            (row ?? entity) === id && outcome !== "sources_changed")(JSON.parse(x.body)),
      })),
    );
    const deletionEvents = new Set(changes.map((x) => x.seq));
    const current =
      !versions.some((v) => v > ver && !deletionEvents.has(v)) && !changes.some((x) => x.change);
    const between = entries.some(
      (d) =>
        d.kind === "deletion" &&
        d.op <= ver &&
        entries.some(
          (c) => c.kind === "cancel" && (c as { id?: string }).id === d.id && c.op > ver,
        ),
    );
    const tail = (await store.read(readTail))?.seq ?? 0;
    const params = {
      sv: 1,
      idempotency_key: `stale-${k}`,
      ops: [
        {
          intent: s.revoke !== undefined ? "revoke" : "update",
          table: isState ? "entities" : "rows",
          ...(isState ? { entity: ENTITY } : { row: ROW }),
          ver: `v${ver}.0`,
          ...(s.acknowledge ? { acknowledge: ["overwrite"] } : {}),
          ...(isState && s.revoke !== "whole"
            ? {
                valid_from: s.from,
                ...(s.to === "next_change" ? {} : { valid_to: s.to ?? "open" }),
              }
            : {}),
          ...(s.revoke !== undefined
            ? {}
            : { set: Object.fromEntries(s.fields.map((f) => [NAME[f] as string, s.value])) }),
        },
      ],
    };
    /** The reference evaluator's entry, its source named `S<seq>` and its event `base`. */
    const entryOf = (op: number, base: number, source: number): LogEntry =>
      ({
        kind: s.revoke !== undefined ? "revoke" : "write",
        op,
        event: base,
        seen: ver,
        ...(current ? { seenCurrent: true } : {}),
        ...(isState && s.revoke !== "whole"
          ? {
              valid: {
                from: { mode: "given", value: s.from },
                to:
                  s.to === null
                    ? { mode: "open" }
                    : s.to === "next_change"
                      ? { mode: "next_change" }
                      : { mode: "given", value: s.to },
              },
              validSources: [`S${source}`],
            }
          : {}),
        ...(s.revoke !== undefined
          ? {}
          : {
              fields: Object.fromEntries(
                s.fields.map((f) => [f, { value: s.value, sources: [`S${source}`] }]),
              ),
            }),
        ...(s.acknowledge ? { acknowledge: ["overwrite"] } : {}),
      }) as LogEntry;
    const forced = await forcedWholeOf(store, id, entries);
    const refStep = (entry: LogEntry) =>
      evaluateLog(schema, [...entries, entry], forced).steps.find((x) => x.entry === entry);
    // The same write on the old reading (every row as written, as the write path read it before
    // judging on the pending deletions' replay), in a transaction rolled back: the row it leaves,
    // or its refusal. The log's numbers are the ones the write below takes.
    const old = await asWrittenTrial(store, params);
    let receipt: Json;
    try {
      receipt = await store.write((tx) =>
        writeInTx(tx, {
          actor: USER as never,
          task: `stale-${k}`,
          now: STALE_NOW,
          windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
          visibility: { kind: "all" },
          params,
          reads: readBufferOf(store),
          newId: (kind) =>
            kind === "item"
              ? `pi_ZZ${String(++newItems).padStart(14, "0")}`
              : `s_8${String(++newItems).padStart(15, "0")}`,
        }),
      );
      await expectAsGiven(store, "after a stale write");
    } catch (e) {
      expectNoGuard(e);
      if (!(e instanceof WriteError)) throw e;
      const reason = String((e.detail as { reason?: unknown }).reason);
      if (reason === "not_implemented") {
        // No write refused that the old reading took (07-scope-v1 §3.4: refusals are listed).
        expect({ ver, notImplemented: true, old }).toEqual({
          ver,
          notImplemented: true,
          old: { refused: expect.any(String) },
        });
        return {
          refused: `stale ${String((e.detail as { kind?: unknown }).kind ?? e.message)}`,
        };
      }
      // A write leaving a required field without a value where the entity exists (judge's gap
      // check): the request is invalid, a check the reference evaluator does not model. Counted.
      if (e.code === "validation_failed" && reason === "write")
        return { refused: "stale validation_failed write" };
      // A write to a row revoked as the write finds it (04-contract `revoked`): a check on the
      // request the reference evaluator does not model either. Counted only where the reference
      // has the row revoked before the write: not existing, a revoke in effect.
      if (e.code === "revoked") {
        const before = evaluateLog(schema, [...entries]).final;
        const revoked =
          !before.exists &&
          before.items.some(
            (x) =>
              x.target === "existence" && x.status === "applied" && x.content.kind === "revoke",
          );
        if (revoked) return { refused: "stale revoked" };
      }
      if (e.code === "not_found" && (e.detail as { deletions?: unknown }).deletions !== undefined) {
        seen.staleGonePending++;
      }
      const step = refStep(entryOf(tail + 1, tail + 3, tail + 2));
      expect({ ver, refused: `${e.code} ${reason}`, reference: step?.refused }).toEqual({
        ver,
        refused: `${e.code} ${reason}`,
        reference: true,
      });
      return { rejected: true };
    }
    const op = Number(receipt.seq);
    const { base, source, recordedCurrent } = await store.read(async (tx) => {
      const evs = (
        await tx.query<{ seq: unknown; type: string }>(
          "SELECT seq, type FROM log_events WHERE seq >= $1 ORDER BY seq",
          [op],
        )
      ).rows.map((x) => ({ seq: Number(x.seq), type: x.type }));
      const b = evs.find((x) => x.type === "write.base")?.seq;
      const cited = (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'sources/%' AND body IS NOT NULL",
          [b ?? 0],
        )
      ).rows.flatMap((x) => (JSON.parse(x.body) as { source: number }[]).map((y) => y.source));
      const v = (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'ops/0/target'",
          [op],
        )
      ).rows[0]?.body;
      // A write whose every field is a no-op cites none: the request's own source, recorded by it.
      const own = evs.filter((x) => x.type === "source.recorded").map((x) => x.seq);
      return {
        base: b,
        source: [...new Set(cited.length > 0 ? cited : own)],
        recordedCurrent: (JSON.parse(v ?? "{}") as { ver?: { current?: true } }).ver?.current,
      };
    });
    // At most one source, the request's own; the version's currency as the write recorded it.
    expect({ op, sources: source.length <= 1, current: recordedCurrent === true }).toEqual({
      op,
      sources: true,
      current,
    });
    // With none recorded, a name no other entry has (nothing deletes it). A write whose every
    // field is a no-op has no `write.base`: its head's number stands for its event.
    const entry = entryOf(op, base ?? op, source[0] ?? op);
    const step = refStep(entry);
    expect({ ver, op, reference: step?.refused }).toEqual({ ver, op, reference: false });
    // Old, new and the reference on the row the write leaves: the old reading agreeing with the
    // reference and this one not never happens; the old reading off and this one agreeing is
    // what judging on the deletions' replay fixed (counted).
    const wanted = referenceSide(schema, evaluateLog(schema, [...entries, entry], forced).final);
    const fresh = await store.read((tx) => storeSide(tx, isState));
    const newAgrees = isDeepStrictEqual(fresh, wanted);
    const oldAgrees = !("refused" in old) && isDeepStrictEqual(old, wanted);
    expect({ ver, op, old, oldAgreesNewNot: oldAgrees && !newAgrees }).toEqual({
      ver,
      op,
      old,
      oldAgreesNewNot: false,
    });
    if (!oldAgrees && newAgrees) seen.staleFixed++;
    if (!oldAgrees && !newAgrees) seen.staleBothOff++;
    // Each candidate index the item events this write appended give is new in its item: past every
    // index the item's events gave before, the blocks a deletion lists or cleared included
    // (09-event-format §5.8: the index is the candidate number; a candidate a deletion removed
    // keeps its index).
    {
      const given = await store.read(async (tx) =>
        (
          await tx.query<{ seq: unknown; item: string; path: string }>(
            `SELECT e.seq, (t.body::jsonb ->> 'item') AS item, c.path FROM log_events e
               JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
               JOIN log_content c ON c.seq = e.seq AND c.path ~ '^candidates/[0-9]+$'
               WHERE e.type IN ('item.created', 'item.merged') ORDER BY e.seq`,
          )
        ).rows.map((x) => ({
          seq: Number(x.seq),
          item: x.item,
          k: Number(x.path.split("/")[1]),
          mine: false,
        })),
      );
      const ownSeqs = new Set(
        await store.read(async (tx) =>
          (
            await tx.query<{ seq: unknown }>(
              "SELECT seq FROM log_events WHERE op = $1 AND type IN ('item.created', 'item.merged')",
              [op],
            )
          ).rows.map((x) => Number(x.seq)),
        ),
      );
      for (const g of given) {
        if (!ownSeqs.has(g.seq)) continue;
        seen.candidateIndices++;
        const before = given.filter((x) => x.item === g.item && x.seq < g.seq).map((x) => x.k);
        expect({ ver, op, item: g.item, k: g.k, before }).toEqual({
          ver,
          op,
          item: g.item,
          k: Math.max(-1, ...before) + 1,
          before,
        });
      }
    }
    // Every item a ref in the item events this write appended names (`current`, `candidates`,
    // `proposed`, `previous`: event, target, k) is an item of the reference evaluator's state after
    // it: the item layer reads the row as the judgement does (with the blocks pending deletions
    // list). An undo still awaiting confirmation gives its write-back as items the reference keeps
    // apart from `items`, listing the undo in `reverts` only: a ref to such an undo's event is its
    // item where the target is one its record takes back (the reference does not give the k).
    {
      const refItems = new Set(
        (step?.state.items ?? []).map((x) => `${x.event}/${x.target}/${x.k}`),
      );
      const awaitingUndo = new Map(
        (step?.state.reverts ?? [])
          .filter((x) => x.status === "awaiting")
          .map((x) => [x.event as number, new Set(x.record.map((y) => y.target as string))]),
      );
      const isRefItem = (r: string) => {
        const [event, target] = r.split("/") as [string, string];
        return refItems.has(r) || awaitingUndo.get(Number(event))?.has(target) === true;
      };
      const bodies = await store.read(
        async (tx) =>
          (
            await tx.query<{ type: string; path: string; body: string }>(
              `SELECT e.type, c.path, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
               WHERE e.op = $1 AND e.type LIKE 'item.%' AND c.body IS NOT NULL
                 AND c.path ~ '^(current|candidates|proposed|previous)/'`,
              [op],
            )
          ).rows,
      );
      for (const b of bodies)
        for (const r of itemRefsIn(JSON.parse(b.body))) {
          seen.itemRefs++;
          if (!isRefItem(r)) {
            seen.itemRefsMissing++;
            if (process.env["ITEM_REFS_OUT"])
              appendFileSync(
                process.env["ITEM_REFS_OUT"],
                `${JSON.stringify({ schema: schema.kind, ver, op, type: b.type, path: b.path, ref: r, entries: [...entries, entry], stale: s })}\n`,
              );
          }
        }
    }
    // A field's results: a list by stretch on a state table, one result on an event table; a
    // revoke's under "*" (04-contract-types §5.1).
    const results = Object.fromEntries(
      (s.revoke !== undefined ? ["*"] : s.fields).map((f) => {
        const r = receipt.ops?.[0]?.fields?.[NAME[f] ?? f] ?? [];
        return [f, (Array.isArray(r) ? r : [r]).map((x: { result: string }) => x.result)];
      }),
    );
    return { entry, sent: { ver, op, between, current, results } };
  };

  const checkSample = async (
    raw: readonly Op[],
    decisions: readonly import("@fluxvita/saveslot-kernel/testing").Decision[],
    picks: readonly number[],
    mask = 0,
    stale: readonly StaleWrite[] = [],
    /**
     * The first deletion carried out at the end on either table, with any number of deletions (the
     * property); else on a state table with two or more only, as the fixed samples were built on.
     */
    carryOutAny = false,
    /** Before which deletion a switch adds the table an optional field no write sets. */
    addFieldBefore?: number,
  ): Promise<StaleSent[]> => {
    const sent: StaleSent[] = [];
    seen.samples++;
    const written = await writeHistory(schema, raw, decisions, mask, async () => {
      await main.reset();
      expect(await main.store.read(snapshot)).toEqual(main.blank);
      return main.store;
    });
    if (written.kind === "referenced") {
      seen.referenced++;
      return sent;
    }
    if (written.kind === "collides") {
      seen.skipped++;
      return sent;
    }
    const { store, steps } = written;
    const kept = steps.map((x) => x.op);
    const records = steps.map((x) => x.judgement.record);
    // No table of the compiled slot refers to another: neither may be referred to, as the
    // delete operation reads it from the slot.
    const model = new BlockModel({ ...shape(schema), referable: false }, records);
    const entries: LogEntry[] = [...kept];
    const done: { id: string; seq: number }[] = [];
    /** The rows each deletion's plan touches, by its ID. */
    const touchedBy = new Map<string, Awaited<ReturnType<typeof planDeletionOf>>["touched"]>();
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
        if (n === addFieldBefore) {
          await addField(store);
          seen.switched++;
        }
        const cited = (await citedOf(store, isState)).filter(
          (s) => !entries.some((e) => e.kind === "deletion" && e.sources.includes(`S${s}`)),
        );
        if (cited.length === 0) break;
        const src = cited[pick % cited.length] as number;
        const id = DELETIONS[n] as string;
        const out = await store.write(async (tx) => {
          try {
            const plan = await planDeletionOf(tx, { slot: SLOT, sources: [src as never] });
            saysWhatChanges(plan, said);
            touchedBy.set(id, plan.touched);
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
        // What it restates on its own (09 §3.5 rule 1's second half): every (event, target) the
        // reference evaluator has it delete or restate on its own is one the block model has it
        // delete or restate on its own, so the model lists at least what the definition lists.
        {
          const ownRef =
            evaluateLog(schema, entries as LogEntry[]).steps.at(-1)?.restatedAlone ?? [];
          const m = model.deletions.get(id);
          const ownModel = new Set([...(m?.alone ?? []), ...(m?.deleted ?? [])]);
          expect({ deletion: id, missing: ownRef.filter((k) => !ownModel.has(k)) }).toEqual({
            deletion: id,
            missing: [],
          });
          seen.restatedAloneCompared += ownRef.length;
        }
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
        if (isState) await changesDaysInAsOf(store, seen);
        else await presenceReplays(store, seen);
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
          if (!isState) await presenceReplays(store, seen);
        }
      }
      // Writes that missed a deletion event: each sent with a version of the row from before the
      // last deletion event on it, through the write path, judged with every deletion event after
      // that version as L of the conflict criterion (09-references-conflict-sync «Conflict criteria»); the
      // reference evaluator given the same write in log order. Then the same three ways agree.
      for (const [k, s] of stale.entries()) {
        const out = await sendStale(store, entries, s, k);
        if (out === "none") break;
        if ("refused" in out) {
          refused[out.refused] = (refused[out.refused] ?? 0) + 1;
          break;
        }
        if ("rejected" in out) {
          seen.staleRefused++;
          break;
        }
        entries.push(out.entry);
        sent.push(out.sent);
        const results = Object.values(out.sent.results).flat();
        if (results.includes("candidate")) seen.staleCandidate++;
        if (results.includes("applied")) seen.staleApplied++;
        if (out.sent.between) seen.staleBetween++;
        if (s.revoke !== undefined) seen.staleRevoke++;
      }
      if (sent.length > 0) {
        seen.stale++;
        await compare(
          store,
          entries,
          model,
          done,
          confirmed,
          await forcedWholeOf(store, isState ? ENTITY : ROW, entries),
        );
        if (isState) await changesDaysInAsOf(store, seen);
      }
      // The first deletion carried out, on either table: the log replayed from empty and exported
      // then imported gives the same tables (02-architecture K12), the other deletions still
      // pending (their blocks held as placeholders). On a state table with another pending, the
      // days both reads give are checked again (03-deletion «Version table»; the entries at the erased
      // stretch's ends included).
      if (carryOutAny ? done.length >= 1 : isState && done.length >= 2) {
        const first = done[0] as { id: string; seq: number };
        let executed = true;
        try {
          await executeDeletion(store, anchor, {
            tenant: TENANT as never,
            id: first.id,
            now: NOW_DELETE,
          });
        } catch (e) {
          if (!(e instanceof WriteError && e.detail.reason === "not_implemented")) throw e;
          const k = `execute ${String((e.detail as { kind?: unknown }).kind)}`;
          refused[k] = (refused[k] ?? 0) + 1;
          executed = false;
        }
        // The rows the preview said would lose a stretch of their history, and from where.
        if (executed) {
          const erased = await store.read((tx) =>
            tx.query<{ row_id: string; rec_from: unknown }>(
              "SELECT row_id, rec_from FROM erased_stretches WHERE rec_to = $1 ORDER BY row_id",
              [first.seq],
            ),
          );
          expect(erased.rows.map((x) => [x.row_id, Number(x.rec_from)])).toEqual(
            (touchedBy.get(first.id) ?? []).map((x) => [x.row, x.o]).sort(),
          );
        }
        if (executed) await expectAsGiven(store, "after an execution");
        if (executed && !isState) await presenceReplays(store, seen);
        if (executed) {
          if (isState && done.length >= 2) {
            seen.executedWithPending++;
            await changesDaysInAsOf(store, seen);
          }
          seen.replayedAsLive++;
          if (done.length >= 2) seen.replayedWithPending++;
          await replaysAsLive(store, scratch, spare, { exportedAt: NOW_DELETE });
        }
      }
    } finally {
      rmSync(anchorDir, { recursive: true, force: true });
    }
    if (done.length > 0) seen.compared++;
    return sent;
  };

  return { seen, said, refused, unknownPaths, checkSample };
}

/** The property itself, on one table (delete-log-state, delete-log-event). */
export function agreesThreeWays(schema: TableSchema, isState: boolean): void {
  const { seen, said, refused, unknownPaths, checkSample } = tableCheck(schema, isState);
  it("the store as applied, replayed from empty, and the reference evaluator agree; each list of positions is rule 1's", async () => {
    const stats = () => {
      if (process.env["DELETE_LOG_STATS"])
        appendFileSync(
          process.env["DELETE_LOG_STATS"],
          `${schema.kind} ${JSON.stringify({ ...seen, said, refused, unknownPaths: [...unknownPaths] })}\n`,
        );
    };
    const replayedBefore = asGivenSeen.replayed;
    try {
      await fc.assert(
        fc.asyncProperty(
          scenario(isState),
          fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
          // Which ops' intervals cite a source of their own, apart from their values'.
          fc.nat(),
          // Writes and revokes sent after the deletions with a version from before one of them.
          staleWrites,
          async ({ ops, decisions }, picks, mask, stale) => {
            await checkSample(ops, decisions, picks, mask, stale, true);
          },
        ),
        {
          numRuns: RUNS,
          seed: SEED,
          ...(process.env["PROP_PATH"]
            ? { path: process.env["PROP_PATH"], endOnFailure: true }
            : {}),
        },
      );
    } finally {
      // Written on a failure too: what the run reached before it.
      stats();
    }
    const counts = JSON.stringify({ ...seen, said, refused, unknownPaths: [...unknownPaths] });
    // For the spread of the counts below over the seeds, which are held to them at the default one only.
    note({ test: expect.getState().currentTestName, counts: { ...seen, said, refused } });
    expect({ unknownPaths: [...unknownPaths], counts }).toEqual({ unknownPaths: [], counts });
    // Every item ref the stale writes' item events name is the reference's (rerun with
    // ITEM_REFS_OUT=<file> for each one that is not, with its history).
    expect({ itemRefsMissing: seen.itemRefsMissing, counts }).toEqual({
      itemRefsMissing: 0,
      counts,
    });
    expect({ compared: seen.compared >= Math.ceil(RUNS / 4), counts }).toEqual({
      compared: true,
      counts,
    });
    // The comparison after a deletion carried out, on both tables: at the default 60 runs, 29 to 47
    // samples on five seeds, 7 to 18 of them with another deletion pending at the export.
    expect({
      replayed: seen.replayedAsLive >= Math.ceil(RUNS / 4),
      withPending:
        !enoughSamples({ check: "replays with a deletion pending", needs: 60, runs: RUNS }) ||
        seen.replayedWithPending >= Math.ceil(RUNS / 20),
      counts,
    }).toEqual({ replayed: true, withPending: true, counts });
    // The stale writes reached, by what they came to . Each guard is the least
    // count over 21 seeds (101, 202, ..., 1010, 1111, ..., 2020 and 20261127, at the default 60 runs),
    // divided by 1.5 and rounded down: state table, at least 31 stale writes, 22 with a candidate,
    // 8 applied, 13 revokes; event table, 26, 19, 6 and 11. Asked at the default seed only: how often a
    // random history comes to one is chance, and other seeds fall short with every comparison right
    // (21432019 has 2 applied on the event table). A stale write applied is a fixed case on both
    // tables ("a write that missed a deletion away from its change is applied").
    if (
      enoughSamples({
        check: "stale writes",
        needs: 60,
        runs: RUNS,
        seed: { at: DEFAULT_SEED, used: SEED },
      })
    ) {
      const least = isState
        ? { stale: 20, staleCandidate: 14, staleApplied: 5, staleRevoke: 8 }
        : { stale: 17, staleCandidate: 12, staleApplied: 4, staleRevoke: 7 };
      expect({
        short: Object.entries(least)
          .filter(([k, n]) => seen[k as keyof typeof seen] < n)
          .map(([k]) => k),
        seed: SEED,
        counts,
      }).toEqual({ short: [], seed: SEED, counts });
    }
    // The block model's own restatements held to the reference evaluator's, at every deletion.
    expect({ restatedAloneCompared: seen.restatedAloneCompared > 0, counts }).toEqual({
      restatedAloneCompared: true,
      counts,
    });
    // Rows pending deletions touch whose replay answers, held by the shared as-given check to that
    // replay (its state as given, its records as the write path judges on them), by the random
    // examples. At the default seed and 60 runs they reach 2 such checks on each
    // table (a write to a row the deletions took away, a revoked one too, is refused before it);
    // below 2 the samples no longer reach those rows: pick another seed
    // for the default (PROP_SEED) or widen the generator. Other seeds may reach none on one table
    // (2718, 101 and 909 do), so they are not held to a floor.
    const checked = asGivenSeen.replayed - replayedBefore;
    const least = enoughSamples({
      check: "rows whose replay answers",
      needs: 60,
      runs: RUNS,
      seed: { at: DEFAULT_SEED, used: SEED },
    })
      ? 2
      : 0;
    expect({ replayChecked: checked >= least, checked, least, seed: SEED, counts }).toEqual({
      replayChecked: true,
      checked,
      least,
      seed: SEED,
      counts,
    });
    // An interval's own source deleted, a revoke's among them (state tables have intervals): at the
    // default 60 runs about a third of the deletions, eight a revoke's.
    if (
      isState &&
      enoughSamples({ check: "intervals whose own source is deleted", needs: 60, runs: RUNS })
    )
      expect({
        reached:
          seen.intervalSource > 0 &&
          seen.revokeInterval > 0 &&
          seen.daysChecked > 0 &&
          seen.asOfEndsChecked > 0 &&
          seen.endsLeftOut > 0,
        counts,
      }).toEqual({
        reached: true,
        counts,
      });
    if (!isState && enoughSamples({ check: "rows that are gone", needs: 60, runs: RUNS }))
      expect({ reached: seen.presenceChecked > 0, counts }).toEqual({ reached: true, counts });
  });
}
