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

import { createHash } from "node:crypto";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  appendDeletion,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  history,
  JudgeError,
  type NewEvent,
  pending,
  planDeletionOf,
  previewDeletion,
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
  asWritten,
  BlockModel,
  createSlotEvents,
  deletedContributions,
  judgeAsWrittenForTests,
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
import { DAYS, EVENT, propRuns, STATE } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PgliteTenantStore } from "./backend.ts";
import { asGivenSeen, expectAsGiven, expectNoGuard } from "./testing/as-given.fixture.ts";
import {
  bySourceOfOp,
  CHANGES,
  COMPILED,
  cellsTable,
  citedOf,
  DUE,
  ENTITY,
  fields,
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
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore, snapshot } from "./testing/reusable-store.fixture.ts";
import { seenAsVersions } from "./testing/version.fixture.ts";

// A hung run fails rather than stalls: each property has a time limit, and the test a little more.
// The limit is not what the property checks: it still has to finish and pass all its runs. It is
// about four times the usual time, for a slow machine: on the CI runner the slower of the two
// properties takes 241 to 308 s on Node 24, 242 to 326 s on Node 26.
vi.setConfig({ testTimeout: 1_200_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 1_100_000, markInterruptAsFailure: true });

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
const staleWrites = fc.oneof(
  { weight: 1, arbitrary: fc.constant([] as StaleWrite[]) },
  { weight: 3, arbitrary: fc.array(staleWrite, { minLength: 1, maxLength: 1 }) },
  { weight: 1, arbitrary: fc.array(staleWrite, { minLength: 2, maxLength: 2 }) },
);
/** The ops of the fixed sample of a deletion leaving the entity with no value (state table). */
const STALE_GAP_OPS = [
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
 * (`<seq> tables/<t>`) are returned apart, and so are unknown paths.
 */
async function listedOf(
  tx: ReadTx,
  seq: number,
  idOfSeq: ReadonlyMap<number, string>,
): Promise<{ listed: string[]; checksums: string[]; unknown: string[] }> {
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
    } else if (!SKIPPED.some((s) => s.type === type && s.path.test(p.path))) {
      unknown.push(`${type} ${p.seq} ${p.path}`);
    }
  }
  return { listed: [...listed].sort(), checksums: checksums.sort(), unknown };
}

let main: ReusableStore;
let scratch: ReusableStore;
/** A second empty storage, for an import's log replayed from empty (`replaysAsLive`). */
let spare: ReusableStore;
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

/** `STATE` with no required field. */
const LOOSE: TableSchema = { kind: "state", required: [] };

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

const READ_CTX = () =>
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
type Json = any;
/** The days a result gives under `keys`, at any depth. */
const daysUnder = (x: unknown, keys: readonly string[]): Set<string> =>
  new Set(
    [...JSON.stringify(x).matchAll(new RegExp(`"(${keys.join("|")})":"([0-9-]+)"`, "g"))].map(
      (m) => m[2] as string,
    ),
  );

/**
 * What one side gives for an end: a giver whose content is kept states it (`kept`); only givers
 * whose content a deletion still pending took away or listed do (`removed`); or nothing does.
 */
type Giving = "kept" | "removed" | "none";
const either = (a: Giving, b: Giving): Giving =>
  a === "kept" || b === "kept" ? "kept" : a === "removed" || b === "removed" ? "removed" : "none";

/** A version-table cell of `ENTITY` meeting the end looked at. */
interface EndCellRow {
  field_id: string;
  src_event: unknown;
  src_field: string | null;
  src_k: number | null;
  revoked: boolean | null;
  rec_from: unknown;
  /** The operation the state is read at (`cellsAt`): restatements up to it give the cell's ends. */
  read_at: unknown;
  vf: string | null;
  vt: string | null;
  at_to: boolean;
}

/**
 * The days stated in the write requests still kept: the `given` ends of each head's
 * `ops/<i>/valid`, those of a write whose interval cites a source deleted left out (its
 * `valid_sources`, or every source of its values where it has none). Every day in these histories
 * comes from one, a resolved end (a default, a correction's, a revoke's or a write-back's) too, so a
 * read giving any other day gives one only deleted content states. What is kept is told by the
 * sources the deletions name and the writes cite, not by the blocks a deletion lists, which the
 * reads go by (read/stated-days.ts).
 */
const daysOfKeptRequests = (store: PgliteTenantStore): Promise<Set<string>> =>
  store.read(async (tx) => {
    const gone = await tx.query<{ seq: unknown }>(
      `SELECT jsonb_array_elements_text(t.body::jsonb -> 'sources')::bigint AS seq
       FROM deletions d JOIN log_content t ON t.seq = d.confirmed_seq AND t.path = 'target'
       WHERE d.state <> 'cancelled'`,
    );
    const deleted = new Set(gone.rows.map((x) => Number(x.seq)));
    const r = await tx.query<{ op: unknown; i: number; body: string; own: boolean; cited: string }>(
      `SELECT e.op, (g.body::jsonb ->> 'op_index')::int AS i, v.body,
         EXISTS (SELECT 1 FROM log_content o WHERE o.seq = e.seq AND o.path = 'valid_sources') AS own,
         (SELECT COALESCE(jsonb_agg(jsonb_build_object('path', c.path, 'body', c.body::jsonb)), '[]')::text
            FROM log_content c WHERE c.seq = e.seq
              AND (c.path LIKE 'sources/%' OR c.path = 'valid_sources')) AS cited
       FROM log_events e
       JOIN log_content g ON g.seq = e.seq AND g.path = 'target'
       JOIN log_content v ON v.seq = e.op AND v.path = 'ops/' || (g.body::jsonb ->> 'op_index') || '/valid'
       WHERE e.type = 'write.base' AND v.body IS NOT NULL`,
    );
    const days = new Set<string>();
    for (const x of r.rows) {
      const cited = (
        JSON.parse(x.cited) as { path: string; body: (number | { source?: number })[] }[]
      )
        .filter((c) => !x.own || c.path === "valid_sources")
        .flatMap((c) => c.body.map((e) => (typeof e === "number" ? e : e.source)));
      if (cited.some((c) => c !== undefined && deleted.has(c))) continue;
      const v = JSON.parse(x.body) as Record<"from" | "to", { value?: string } | undefined>;
      for (const d of [v.from?.value, v.to?.value]) if (d !== undefined) days.add(d);
    }
    return days;
  });

/**
 * Whether a giver still kept states the end `day` (a date, or `null` for an open end) of `ENTITY`
 * in the state as recorded at one of `ats` (`changes`: the entry's operation, then the one before;
 * `as_of`: the operation read), by the rules of 03-deletion «Version table» ("Who gave an end decides"),
 * read off the version table and the content table, not the implementation's readers. `ids`: the
 * fields of a field's entry (`changes`), or `all` for a row's end (existence, `as_of`'s stretches).
 * A field's own cells meeting the day decide for it; only where they are cut short there (none of
 * their items ends at the day) does the end go to existence: every cell meeting it, of any field
 * or a revoke, decides, and a revoke cell meeting it with an end it does not state looks further
 * (`existence`).
 */
const giverStates = (
  store: PgliteTenantStore,
  ats: readonly number[],
  ids: readonly string[] | "all",
  day: string | null,
): Promise<boolean> =>
  store.read(async (tx) => {
    const { cellGiving, ownGiving, cellsAt, existence } = giversOf(tx, day);
    /**
     * One side: a field's own cells meeting the day decide where one of their items has its end
     * there; where none has (the field cut short by existence: "where the field's cell is cut short
     * by existence"), existence's end decides.
     */
    const sideGiving = async (at: number): Promise<Giving> => {
      const cells = await cellsAt(at);
      if (ids === "all") return existence(at, cells);
      const mine = cells.filter((c) => ids.includes(c.field_id));
      if (mine.length === 0) return "none";
      let out: Giving = "none";
      for (const c of mine)
        out = either(out, c.src_event === null ? await ownGiving(c) : await cellGiving(c));
      return out !== "none" ? out : existence(at, cells);
    };
    for (const at of ats) if ((await sideGiving(at)) === "kept") return true;
    return false;
  });

/**
 * Whether the fields' own items starting at `day` (a stretch's start) give it, as recorded at `at`:
 * 03-deletion «Version table», "whether a stretch is listed is still judged by its own item: a stretch
 * whose values are all withheld and whose own item's start is withheld is not listed, even where
 * the stretch next to it gives that day from kept content". For each field, its cell starting at
 * `day` whose item's interval starts there (a cell no contribution gave, from a deletion's results:
 * its own bounds); a field with no such item takes no part, nor do a revoke's gap or existence. Kept
 * when one of them gives the start from kept content; removed when every one has it withheld (the
 * pending test only by a deletion confirmed after the cell, as the rule has it); none when no field
 * has one (the start is then judged by the point, as `giverStates` does).
 */
const ownStartGiving = (store: PgliteTenantStore, at: number, day: string): Promise<Giving> =>
  store.read(async (tx) => {
    const { cellGiving, ownGiving, cellsAt } = giversOf(tx, day);
    let out: Giving = "none";
    for (const c of await cellsAt(at)) {
      if (c.field_id === "existence" || c.vf !== day) continue;
      out = either(
        out,
        c.src_event === null ? await ownGiving(c) : await cellGiving(c, "from", true),
      );
    }
    return out;
  });

/** The givers `giverStates` reads off the version table and the content table, for the end `day`. */
function giversOf(tx: ReadTx, day: string | null) {
  const listedAfter = async (seq: number, path: string, after: number) =>
    (
      await tx.query(
        "SELECT 1 FROM pending_blocks WHERE seq = $1 AND path = $2 AND deletion_seq > $3",
        [seq, path, after],
      )
    ).rows.length > 0;
  /** Whether an interval `{from, to}` (`to` absent: open) has the end `day` on `side`. */
  const hasEnd = (
    v: { from?: string | null; to?: string | null } | undefined,
    side: "from" | "to" | "either",
  ): boolean => {
    if (v === undefined || v === null) return false;
    if (day === null) return side !== "from" && (v.to === undefined || v.to === null);
    return (side !== "to" && v.from === day) || (side !== "from" && v.to === day);
  };
  /**
   * Whether `day` is an end the write stated itself for the item `field`/`k` of the write whose
   * `write.base` is `event`, its contribution not taken away by a deletion still pending confirmed
   * after the cell was recorded (`recFrom`): 03-deletion «Version table», "an end the write stated is
   * withheld when that item's contribution was taken away by a deletion still pending confirmed
   * after the record"; "Whether a contribution is present", its value source and the source of
   * its interval parameters. Stated: the head's `ops/<i>/valid` gives the day, mode `given` (an
   * open end: `open`). A carried value (an adopted candidate, a write-back) is not looked at here.
   */
  const statedKept = async (
    recFrom: number,
    event: number,
    field: string,
    k: number,
  ): Promise<boolean> => {
    const base = await tx.query<{ path: string; body: string | null }>(
      "SELECT path, body FROM log_content WHERE seq = $1 AND path IN ('target', 'valid_sources', $2)",
      [event, `sources/${field}/${k}`],
    );
    const at = (p: string) => {
      const x = base.rows.find((r) => r.path === p)?.body;
      return x === null || x === undefined ? undefined : JSON.parse(x);
    };
    const i = at("target")?.op_index;
    const intervalFrom = at("valid_sources");
    const valueFrom = at(`sources/${field}/${k}`);
    if (typeof i !== "number" || !Array.isArray(intervalFrom) || !Array.isArray(valueFrom))
      return false;
    if (valueFrom.some((x: { kind?: string; source?: unknown }) => x.kind !== "value"))
      return false;
    const head = (
      await tx.query<{ h: number | null }>(
        "SELECT max(seq)::int AS h FROM log_events WHERE type = 'write.head' AND seq < $1",
        [event],
      )
    ).rows[0]?.h;
    if (head === null || head === undefined) return false;
    const valid = (
      await tx.query<{ body: string | null }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path = $2",
        [head, `ops/${i}/valid`],
      )
    ).rows[0]?.body;
    if (valid === null || valid === undefined) return false;
    const v = JSON.parse(valid);
    const stated =
      day === null
        ? v.to?.mode === "open"
        : [v.from, v.to].some(
            (e: { mode?: string; value?: string } | undefined) =>
              e?.mode === "given" && e.value === day,
          );
    if (!stated) return false;
    const sources = [
      ...new Set([...intervalFrom, ...valueFrom.map((x: { source?: unknown }) => x.source)]),
    ];
    if (!sources.every((x) => Number.isInteger(x))) return false;
    const taken = await tx.query(
      `SELECT 1 FROM pending_blocks WHERE deletion_seq > $1
           AND (seq IN (${sources.join(", ")}) OR (seq = $2 AND path = $3) OR (seq = $4 AND path = $5))`,
      [recFrom, head, `ops/${i}/valid`, event, `fields/${field}/${k}`],
    );
    return taken.rows.length === 0;
  };
  /**
   * A cell a contribution gave: its interval block is found as the version table's giver is (the
   * latest restatement of its item, `restated/<k>` on a deletion or a cancellation, up to an
   * operation, else the item's own `span/<target>/<k>`), up to the cell's own operation and up to
   * the read; the day is kept when either block gives it from kept content. Up to the cell: the
   * block it was recorded from. A later deletion may restate the item with the same bounds, opening
   * no cell, through items that are deleted in turn: that restatement is listed, while the block
   * the cell came from, and the day in it, depends on no deleted content. Up to the read: the
   * other way round, the later restatement gives from kept content the bounds a listed block gave
   * before. Not past the read, where a restatement would give an end the state read does not have.
   * Apart from this, every day given is held to the requests kept (`daysOfKeptRequests`).
   * It gives the day when that block states it
   * (and is not `dropped`); kept when the block is listed by no deletion still pending, or the day
   * is an end the write stated and its contribution is not taken away (`statedKept`). The
   * pending test leaves out "confirmed after the cell" (stricter than the rule: more refused)
   * unless `after` (`ownStartGiving`, where a removed start fails the check). `side`: which end
   * of the block's interval is looked at.
   */
  const cellGiving = async (
    c: EndCellRow,
    side: "from" | "to" | "either" = "either",
    after = false,
  ): Promise<Giving> => {
    const [cell, read] = [Number(c.rec_from), Number(c.read_at ?? c.rec_from)];
    const first = await cellGivingAt(c, cell, side, after);
    return first === "kept" || read === cell
      ? first
      : either(first, await cellGivingAt(c, read, side, after));
  };
  /** `cellGiving` by the item's latest block up to the operation `upTo`. */
  const cellGivingAt = async (
    c: EndCellRow,
    upTo: number,
    side: "from" | "to" | "either",
    after: boolean,
  ): Promise<Giving> => {
    if (c.src_event === null || c.src_field === null) return "none";
    const b = await tx.query<{ seq: unknown; path: string; body: string | null }>(
      `SELECT g.seq, g.path, g.body FROM (
           (SELECT rc.seq, rc.path, rc.body, 1 AS o FROM log_content rc JOIN log_events re ON re.seq = rc.seq
            WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND rc.seq <= $1
              AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
              AND (rc.body::jsonb ->> 'event')::bigint = $2 AND rc.body::jsonb ->> 'field' = $3
              AND (rc.body::jsonb ->> 'k')::int = $4
              -- A cancelled deletion's restatement counts no more from the cancellation on
              -- (03-deletion, undo step 6).
              AND NOT (re.type = 'deletion.confirmed' AND EXISTS (
                SELECT 1 FROM deletions cd JOIN log_content ct ON ct.path = 'target'
                  AND ct.body::jsonb ->> 'deletion' = cd.id
                JOIN log_events ce ON ce.seq = ct.seq AND ce.type = 'deletion.cancelled'
                WHERE cd.confirmed_seq = re.seq AND cd.state = 'cancelled' AND ce.op <= $1))
            ORDER BY rc.seq DESC LIMIT 1)
           UNION ALL
           (SELECT seq, path, body, 2 AS o FROM log_content
            WHERE seq = $2 AND path = 'span/' || $3 || '/' || $4::text)
         ) g ORDER BY g.o LIMIT 1`,
      [upTo, Number(c.src_event), c.src_field, c.src_k ?? 0],
    );
    const g = b.rows[0];
    const body =
      g?.body === null || g?.body === undefined ? undefined : (JSON.parse(g.body) as Json);
    const states = body?.status !== "dropped" && hasEnd(body?.valid ?? body?.seen_valid, side);
    if (!states || g === undefined) return "none";
    const pending = after
      ? await listedAfter(Number(g.seq), g.path, Number(c.rec_from))
      : (
          await tx.query("SELECT 1 FROM pending_blocks WHERE seq = $1 AND path = $2", [
            Number(g.seq),
            g.path,
          ])
        ).rows.length > 0;
    if (!pending) return "kept";
    if (await statedKept(Number(c.rec_from), Number(c.src_event), c.src_field, c.src_k ?? 0))
      return "kept";
    return "removed";
  };
  /**
   * A cell no contribution gave, recorded by a deletion's confirmation or cancellation from its
   * `results`: 03-deletion «Version table», "a cell a deletion's confirmation or cancellation recorded
   * from its `results`, which no contribution gave, has its ends counted as resolved, and they are
   * not given when any block of that event's `results` for this row and target (a field or
   * existence) is listed by a later deletion still pending". Its ends are its own bounds.
   */
  const ownGiving = async (c: EndCellRow): Promise<Giving> => {
    const rec = Number(c.rec_from);
    const r = await tx.query<{ seq: unknown; path: string; body: string }>(
      `SELECT c.seq, c.path, c.body FROM log_content c JOIN log_events de ON de.seq = c.seq
         WHERE de.op = $1 AND de.type IN ('deletion.confirmed', 'deletion.cancelled')
           AND c.path LIKE 'results/%' AND c.body IS NOT NULL`,
      [rec],
    );
    const blocks = r.rows.filter((x) => {
      const m = /^results\/(\d+)\//.exec(x.path);
      if (m === null) return false;
      const t = r.rows.find((y) => y.seq === x.seq && y.path === `results/${m[1]}/target`);
      const target = t === undefined ? undefined : (JSON.parse(t.body) as Json);
      if (target?.entity !== ENTITY && target?.row !== ENTITY) return false;
      // A field's cell with no value may have no block of the field's own: it starts or ends where
      // the row does, so existence's block counts for it too.
      return (
        x.path === `results/${m[1]}/existence` ||
        (c.field_id !== "existence" && x.path.startsWith(`results/${m[1]}/fields/${c.field_id}/`))
      );
    });
    if (blocks.length === 0) return "none";
    for (const x of blocks) if (await listedAfter(Number(x.seq), x.path, rec)) return "removed";
    return "kept";
  };
  /**
   * Existence a write-back restored (`existence/<k>` with `restored` on a `write.base`: an adopted
   * candidate, a return to the merge base), which has no cell: its latest giving up to `at` (its
   * own `span/existence/<k>`, or a deletion's or cancellation's restatement of it), `applied`,
   * with an end at `day`. 03-deletion «Version table»: "an end cut by existence a later write-back
   * restored goes with that write-back's interval, judged by the block recording it"; a
   * write-back's interval is a resolved end, withheld when "the interval block recording it is
   * listed by such a deletion".
   */
  const restoredGiving = async (at: number): Promise<Giving> => {
    if (day === null) return "none";
    const r = await tx.query<{
      event: unknown;
      k: number;
      op: unknown;
      gseq: unknown;
      gpath: string;
      status: string | null;
      restored: boolean;
      valid: string | null;
    }>(
      `SELECT * FROM (
           SELECT b.seq AS event, split_part(x.path, '/', 2)::int AS k, b.op, b.seq AS gseq,
                  'span/' || x.path AS gpath, x.body::jsonb ->> 'status' AS status,
                  COALESCE((x.body::jsonb ->> 'restored')::boolean, FALSE) AS restored,
                  (SELECT sp.body::jsonb -> 'valid' FROM log_content sp
                    WHERE sp.seq = b.seq AND sp.path = 'span/' || x.path)::text AS valid
           FROM log_events b JOIN log_content x ON x.seq = b.seq AND x.path ~ '^existence/[0-9]+$'
             AND x.body IS NOT NULL
           WHERE b.type = 'write.base' AND b.target_row = $1 AND b.op <= $2
           UNION ALL
           SELECT b.seq, (rc.body::jsonb ->> 'existence')::int, re.op, rc.seq, rc.path,
                  rc.body::jsonb ->> 'status',
                  COALESCE((rc.body::jsonb ->> 'restored')::boolean, FALSE),
                  (rc.body::jsonb -> 'valid')::text
           FROM log_events re
           JOIN log_content rc ON rc.seq = re.seq AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
             AND rc.body::jsonb ? 'existence'
           JOIN log_events b ON b.seq = (rc.body::jsonb ->> 'event')::bigint
             AND b.type = 'write.base' AND b.target_row = $1
           WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND re.op <= $2
             AND NOT (re.type = 'deletion.confirmed' AND EXISTS (
                SELECT 1 FROM deletions cd JOIN log_content ct ON ct.path = 'target'
                  AND ct.body::jsonb ->> 'deletion' = cd.id
                JOIN log_events ce ON ce.seq = ct.seq AND ce.type = 'deletion.cancelled'
                WHERE cd.confirmed_seq = re.seq AND cd.state = 'cancelled' AND ce.op <= $2))
         ) g ORDER BY g.op, g.gseq`,
      [ENTITY, at],
    );
    let out: Giving = "none";
    for (const key of new Set(r.rows.map((x) => `${Number(x.event)}/${x.k}`))) {
      const givings = r.rows.filter((x) => `${Number(x.event)}/${x.k}` === key);
      if (!givings.some((x) => x.restored)) continue;
      const last = givings.at(-1);
      if (last === undefined || last.status !== "applied" || last.valid === null) continue;
      if (!hasEnd(JSON.parse(last.valid), "either")) continue;
      const listed = await listedAfter(Number(last.gseq), last.gpath, Number(last.op));
      out = either(out, listed ? "removed" : "kept");
    }
    return out;
  };
  /**
   * The field items lying under the revoke cell `c` (in effect at `at`, no cell of their own
   * there), with their end at `day` on the side of the cell's own end there: 03-deletion «Version table»,
   * "an end that no other cell or item gives, which only a field item lying under a revoke gives,
   * goes with that item, as an end it stated or a resolved one" (a revoke of an interval holds
   * cells where "a field item in effect lay under it"). Called only where nothing else gives the
   * day (`existence`). Each item's latest giving up to `at` (its own `span/<f>/<k>` with the
   * `status` of `fields/<f>/<k>`, or a restatement of it) is `applied` or `corroborated`, overlaps
   * the cell, and ends at `day` on that side; kept when that block is listed by no deletion still
   * pending confirmed after it, or the day is an end the write stated and its contribution is not
   * taken away (`statedKept`).
   */
  const underGiving = async (at: number, c: EndCellRow): Promise<Giving> => {
    if (day === null) return "none";
    const side = c.at_to ? "to" : "from";
    const r = await tx.query<{
      event: number;
      field: string;
      k: number;
      op: number;
      status: string | null;
      valid: string | null;
      gseq: number;
      gpath: string;
    }>(
      `SELECT DISTINCT ON (g.event, g.field, g.k) g.event::int AS event, g.field, g.k,
                g.op::int AS op, g.status, g.valid::text AS valid, g.gseq::int AS gseq, g.gpath
         FROM (
           SELECT b.seq AS event, split_part(sp.path, '/', 2) AS field,
                  split_part(sp.path, '/', 3)::int AS k, b.op, fx.body::jsonb ->> 'status' AS status,
                  sp.body::jsonb -> 'valid' AS valid, b.seq AS gseq, sp.path AS gpath
           FROM log_events b
           JOIN log_content sp ON sp.seq = b.seq AND sp.path ~ '^span/f[0-9]+/[0-9]+$'
             AND sp.body IS NOT NULL
           LEFT JOIN log_content fx ON fx.seq = b.seq AND fx.path = 'fields/' || substring(sp.path FROM 6)
           WHERE b.type = 'write.base' AND b.target_row = $1 AND b.op <= $2
           UNION ALL
           SELECT b.seq, rc.body::jsonb ->> 'field', (rc.body::jsonb ->> 'k')::int, re.op,
                  rc.body::jsonb ->> 'status', rc.body::jsonb -> 'valid', rc.seq, rc.path
           FROM log_events re
           JOIN log_content rc ON rc.seq = re.seq AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
           JOIN log_events b ON b.seq = (rc.body::jsonb ->> 'event')::bigint
             AND b.type = 'write.base' AND b.target_row = $1
           WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND re.op <= $2
             AND rc.body::jsonb ? 'field'
             AND NOT (re.type = 'deletion.confirmed' AND EXISTS (
                SELECT 1 FROM deletions cd JOIN log_content ct ON ct.path = 'target'
                  AND ct.body::jsonb ->> 'deletion' = cd.id
                JOIN log_events ce ON ce.seq = ct.seq AND ce.type = 'deletion.cancelled'
                WHERE cd.confirmed_seq = re.seq AND cd.state = 'cancelled' AND ce.op <= $2))
         ) g
         ORDER BY g.event, g.field, g.k, g.op DESC, g.gseq DESC`,
      [ENTITY, at],
    );
    let out: Giving = "none";
    for (const g of r.rows) {
      if (g.status !== "applied" && g.status !== "corroborated") continue;
      if (g.valid === null) continue;
      const v = JSON.parse(g.valid) as { from?: string; to?: string };
      if (!hasEnd(v, side)) continue;
      // Under the cell: the item's interval overlaps the cell's.
      const under =
        (c.vt === null || v.from === undefined || v.from < c.vt) &&
        (v.to === undefined || v.to === null || c.vf === null || v.to > c.vf);
      if (!under) continue;
      if (!(await listedAfter(g.gseq, g.gpath, g.op))) return "kept";
      if (await statedKept(g.op, g.event, g.field, g.k)) return "kept";
      out = "removed";
    }
    return out;
  };
  const cellsAt = async (at: number): Promise<EndCellRow[]> => [
    ...(
      await tx.query<EndCellRow>(
        `SELECT field_id, src_event, src_field, src_k, revoked, rec_from, $2::bigint AS read_at,
                  valid_from::text AS vf, valid_to::text AS vt,
                  ${day === null ? "valid_to IS NULL" : "valid_to::text = $3"} AS at_to
           FROM ${await cellsTable(tx, true)}
           WHERE row_id = $1 AND rec_from <= $2 AND (rec_to IS NULL OR rec_to > $2)
             AND ${day === null ? "valid_to IS NULL" : "(valid_from::text = $3 OR valid_to::text = $3)"}`,
        day === null ? [ENTITY, at] : [ENTITY, at, day],
      )
    ).rows,
  ];
  /**
   * Existence's end at `day` on the side recorded at `at` (a row's end: 03-deletion «Version table», "a
   * row's end only when every field's end on it is withheld"): any cell meeting the day that gives
   * it, of a field or a revoke, or a cell a deletion's results recorded. A revoke cell meeting the
   * day with an end it does not state ("an end of a revoke that the revoke does not state itself")
   * goes on to existence a write-back restored (`restoredGiving`) and to "the cells that gave that
   * end just before the revoke" (its own operation's, not a later one that recorded its cell
   * again); only where none of those gives the day at all, to the field items under it
   * (`underGiving`).
   */
  /**
   * A field cell meeting the day where its item has no end there, cut by a revoke's interval
   * (03-deletion «Version table», decision §1: "when what is adjacent is a gap left by a revoke, by that
   * revoke's interval"), its gap since recorded over by another operation: "an end left by a
   * revoke whose cell a later write restoring existence has recorded over ... goes with that
   * revoke request's own interval (a revoke request in effect at the read whose interval states
   * the day ...)". So any revoke request in effect at `at`, not only one recorded at the cell's
   * own `rec_from`: the cell outside the gap may have been recorded again later (by a deletion's
   * replay, say). In effect: the latest giving of its `existence/<k>` up to `at` (its own
   * `span/existence/<k>`, or a deletion's or cancellation's restatement of it) is `applied`, and
   * its interval states the day on the side facing the cell (the cell ends where the gap starts,
   * or starts where it ends). Kept unless that block or the head's `ops/<i>/valid` is listed by a
   * deletion still pending confirmed after the giving. Only a cut of the revoke's: the cell's item
   * was recorded before the revoke.
   */
  const revokeCut = async (at: number, c: EndCellRow): Promise<Giving> => {
    if (day === null || c.field_id === "existence") return "none";
    const side = c.vf === day ? "to" : c.vt === day ? "from" : undefined;
    if (side === undefined) return "none";
    const r = await tx.query<{
      event: unknown;
      k: number;
      head: unknown;
      i: number | null;
      op: unknown;
      gseq: unknown;
      gpath: string;
      status: string | null;
      valid: string | null;
    }>(
      `WITH base AS (
           SELECT b.seq, b.op, (t.body::jsonb ->> 'op_index')::int AS i FROM log_events b
           JOIN log_content t ON t.seq = b.seq AND t.path = 'target' AND t.body IS NOT NULL
             AND t.body::jsonb ->> 'intent' = 'revoke' AND t.body::jsonb ->> 'cause' = 'request'
           WHERE b.type = 'write.base' AND b.target_row = $1 AND b.op <= $2
         )
         SELECT * FROM (
           SELECT b.seq AS event, split_part(x.path, '/', 2)::int AS k, b.op AS head, b.i,
                  b.op, b.seq AS gseq, 'span/' || x.path AS gpath,
                  x.body::jsonb ->> 'status' AS status,
                  (SELECT sp.body::jsonb -> 'valid' FROM log_content sp
                    WHERE sp.seq = b.seq AND sp.path = 'span/' || x.path)::text AS valid
           FROM base b JOIN log_content x ON x.seq = b.seq AND x.path ~ '^existence/[0-9]+$'
             AND x.body IS NOT NULL
           UNION ALL
           SELECT b.seq, (rc.body::jsonb ->> 'existence')::int, b.op, b.i, re.op, rc.seq, rc.path,
                  rc.body::jsonb ->> 'status', (rc.body::jsonb -> 'valid')::text
           FROM log_events re
           JOIN log_content rc ON rc.seq = re.seq AND rc.path LIKE 'restated/%' AND rc.body IS NOT NULL
             AND rc.body::jsonb ? 'existence'
           JOIN base b ON b.seq = (rc.body::jsonb ->> 'event')::bigint
           WHERE re.type IN ('deletion.confirmed', 'deletion.cancelled') AND re.op <= $2
             AND NOT (re.type = 'deletion.confirmed' AND EXISTS (
                SELECT 1 FROM deletions cd JOIN log_content ct ON ct.path = 'target'
                  AND ct.body::jsonb ->> 'deletion' = cd.id
                JOIN log_events ce ON ce.seq = ct.seq AND ce.type = 'deletion.cancelled'
                WHERE cd.confirmed_seq = re.seq AND cd.state = 'cancelled' AND ce.op <= $2))
         ) g ORDER BY g.op, g.gseq`,
      [ENTITY, at],
    );
    let out: Giving = "none";
    for (const key of new Set(r.rows.map((x) => `${Number(x.event)}/${x.k}`))) {
      const last = r.rows.filter((x) => `${Number(x.event)}/${x.k}` === key).at(-1);
      if (last === undefined || last.status !== "applied" || last.valid === null) continue;
      const v = JSON.parse(last.valid) as { from?: string; to?: string };
      if (v[side] !== day) continue;
      // The revoke cut the cell only if the cell's item was recorded before it: a later write's
      // cell meets the day because another write's end is there, not the revoke's cut.
      if (!(c.src_event !== null && Number(c.src_event) < Number(last.event))) continue;
      const listed =
        (await listedAfter(Number(last.gseq), last.gpath, Number(last.op))) ||
        (await listedAfter(Number(last.head), `ops/${last.i ?? 0}/valid`, Number(last.op)));
      out = either(out, listed ? "removed" : "kept");
    }
    return out;
  };
  const existence = async (at: number, cells: readonly EndCellRow[]): Promise<Giving> => {
    let out: Giving = "none";
    const lent: EndCellRow[] = [];
    for (const c of cells) {
      const g = c.src_event === null ? await ownGiving(c) : await cellGiving(c);
      if (g === "kept") return "kept";
      out = either(out, g);
      if (g === "none" && c.field_id === "existence" && c.revoked === true) lent.push(c);
      if (g === "none" && c.src_event !== null) {
        const cut = await revokeCut(at, c);
        if (cut === "kept") return "kept";
        out = either(out, cut);
        // A field's cell cut there by existence a write-back restored, the revoke's cell that met
        // the day since recorded over (a later write restoring existence on the gap's other side):
        // the end goes with that write-back's interval all the same (03-deletion «Version table», "an end
        // cut by existence a later write-back restored goes with that write-back's interval").
        if (c.field_id !== "existence") {
          const back = await restoredGiving(at);
          if (back === "kept") return "kept";
          out = either(out, back);
        }
      }
    }
    if (lent.length === 0) return out;
    out = either(out, await restoredGiving(at));
    if (out === "kept") return out;
    for (const c of lent) {
      const own = (
        await tx.query<{ op: unknown }>("SELECT op FROM log_events WHERE seq = $1", [
          Number(c.src_event),
        ])
      ).rows[0]?.op;
      const before = Number(own ?? c.rec_from) - 1;
      out = either(out, await existence(before, await cellsAt(before)));
      if (out === "kept") return out;
    }
    if (out === "none") for (const c of lent) out = either(out, await underGiving(at, c));
    return out;
  };
  return { cellGiving, ownGiving, cellsAt, existence };
}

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
 * removed write's day is mostly stated by a kept one as well, and `daysOfKeptRequests` then has
 * nothing to say. A no-op is left out: whether a value is the one in effect depends on the days.
 */
function daysApart<A, B>(ops: readonly A[], stale: readonly B[]): [A[], B[]] {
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
 * On a state table, under the deletions pending, checks of the days the reads give.
 *
 * `as_of`, at each operation probed (each `changes` entry's and the one before): every end of a
 * stretch it gives, a date or open, is stated by a giver still kept (`giverStates`, `all`). A day
 * only removed content states has no such giver: the block of a kept item resolved from removed
 * content has it among its `deps` and is on that deletion's list of positions (09 §3.5 rule 1).
 * A stretch it lists with every value withheld has a start of its own given: one, and where a
 * field's own item starts there, not withheld in every such item (`ownStartGiving`).
 *
 * `changes`: every day an entry gives is one `as_of` gives at the entry's operation or just before
 * it, or one a giver still kept states (`giverStates`, the entry's field, the side after then the
 * side before). `as_of` leaves out such a day where the stretches on both sides of it hold the
 * same value after the operation (merged) and the side before is withheld or not listed (revoked).
 * Every day either gives, and every day the details of an item give (its previous, effective and
 * current stretches), is one a request still kept states (`daysOfKeptRequests`).
 * `valid_to_inclusive` is not checked: it is `valid_to` less a day, and `valid_to` is.
 */
async function changesDaysInAsOf(
  store: PgliteTenantStore,
  seen: {
    daysChecked: number;
    giverDays: number;
    endsLeftOut: number;
    asOfEndsChecked: number;
    nothingLeftChecked: number;
    itemDays: number;
  },
) {
  const ctx = READ_CTX();
  const ch: Json = await history(store, ctx, {
    table: "entities",
    mode: "changes",
    since: 0,
  } as never);
  const read = new Map<number, Json>();
  const asOf = async (op: number): Promise<Json> => {
    const had = read.get(op);
    if (had !== undefined) return had;
    const r = await history(store, ctx, {
      table: "entities",
      entity: ENTITY,
      mode: "as_of",
      as_of: op,
    } as never).catch(() => ({ rows: [] }));
    read.set(op, r);
    return r;
  };
  const ENDS = ["valid_from", "valid_to"] as const;
  const requested = await daysOfKeptRequests(store);
  const notRequested = (x: unknown) => [...daysUnder(x, ENDS)].filter((d) => !requested.has(d));
  expect({ changes: notRequested(ch.changes), of: ch.changes }).toEqual({
    changes: [],
    of: ch.changes,
  });
  const items = await store.read((tx) =>
    tx.query<{ id: string }>(
      `SELECT DISTINCT t.body::jsonb ->> 'item' AS id FROM log_events e
       JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       WHERE e.type LIKE 'item.%' AND t.body::jsonb ->> 'item' IS NOT NULL`,
    ),
  );
  for (const { id } of items.rows) {
    const item: Json = await pending(store, ctx, { id } as never);
    expect({ notRequested: notRequested(item), item }).toEqual({ notRequested: [], item });
    seen.itemDays += daysUnder(item, ENDS).size;
  }
  for (const e of ch.changes as Json[]) {
    if (e.target?.entity !== ENTITY) continue;
    const [at, before] = [await asOf(e.seq), await asOf(e.seq - 1)];
    const known = new Set([...daysUnder(at.rows, ENDS), ...daysUnder(before.rows, ENDS)]);
    for (const [name, value] of Object.entries(e.fields as Record<string, Json>)) {
      for (const p of Array.isArray(value) ? value : []) {
        for (const end of ENDS) {
          // An end left out: its key absent (an open end is null, not absent).
          if (p.valid !== undefined && !(end in p.valid)) seen.endsLeftOut++;
          const day = p.valid?.[end];
          if (typeof day !== "string") continue;
          seen.daysChecked++;
          if (known.has(day)) continue;
          const ids = name === "*" ? "all" : Object.keys(NAME).filter((f) => NAME[f] === name);
          if (await giverStates(store, [e.seq, e.seq - 1], ids, day)) {
            seen.giverDays++;
            continue;
          }
          expect({
            seq: e.seq,
            field: name,
            end,
            day,
            accepted: false,
            entry: e,
            at,
            before,
          }).toMatchObject({ accepted: true });
        }
      }
    }
  }
  for (const [op, r] of read) {
    expect({ as_of: op, notRequested: notRequested(r.rows), rows: r.rows }).toEqual({
      as_of: op,
      notRequested: [],
      rows: r.rows,
    });
    const checked = new Set<string>();
    for (const row of (r.rows ?? []) as Json[]) {
      // A stretch with no value given (a value withheld, its key absent, and every other field
      // without one, null) is listed only with a start of its own given (03-deletion «Version table»):
      // never with no start, and not where the fields' own items starting there all have it
      // withheld, whatever the stretch next to it gives. Where no field has an own item starting
      // there, the start by the point decides, checked below.
      const given = Object.values((row.values ?? {}) as Record<string, unknown>);
      if (given.length < fields.length && given.every((v) => v === null)) {
        seen.nothingLeftChecked++;
        const own =
          typeof row.valid_from === "string"
            ? await ownStartGiving(store, op, row.valid_from)
            : "removed";
        if (own === "removed")
          expect({ as_of: op, listed: row, own, rows: r.rows, accepted: false }).toEqual({
            as_of: op,
            listed: row,
            own,
            rows: r.rows,
            accepted: true,
          });
      }
      for (const end of ENDS) {
        if (!(end in row)) continue;
        const day = row[end] as string | null;
        if (end === "valid_from" && typeof day !== "string") continue;
        if (checked.has(String(day))) continue;
        checked.add(String(day));
        seen.asOfEndsChecked++;
        if (await giverStates(store, [op], "all", day)) continue;
        expect({ as_of: op, end, day, rows: r.rows, accepted: false }).toEqual({
          as_of: op,
          end,
          day,
          rows: r.rows,
          accepted: true,
        });
      }
    }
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
function compareOn(schema: TableSchema, unknownPaths: Set<string>): Compare {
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
      const { listed, checksums, unknown } = await store.read((tx) => listedOf(tx, d.seq, idOfSeq));
      for (const u of unknown) unknownPaths.add(u);
      const blocks = model.deletions.get(d.id)?.positions ?? new Set();
      const want = [...blocks]
        .map((b) => `${b.kind === "written" ? "written" : b.from} ${b.item}`)
        .sort();
      expect({ deletion: d.id, listed: [...new Set(listed)] }).toEqual({
        deletion: d.id,
        listed: [...new Set(want)],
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

describe.each(both)("%s table", (_, declared: TableSchema, isState) => {
  /** The table as the sample has it: `LOOSE` in the runs that say so. */
  let schema: TableSchema = declared;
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
    /** Days of `changes` entries checked against `as_of` (state table). */
    daysChecked: 0,
    /** Ends of `changes` entries left out (from removed content), among those checked. */
    endsLeftOut: 0,
    /** Of those, days `as_of` leaves out that a cell giving them states itself (`giverStates`). */
    giverDays: 0,
    /** Ends of `as_of` stretches checked against their givers (`giverStates`), at the ops probed. */
    asOfEndsChecked: 0,
    /** `as_of` stretches with every value withheld, checked to have a start of their own given. */
    nothingLeftChecked: 0,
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
    /**
     * Stale writes refused not_found naming the pending deletions, and of those, ones whose row's
     * first creation is still there (gone only by the replay, a revoke it puts in effect).
     */
    staleGonePending: 0,
    staleGoneByReplay: 0,
  };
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
        const created = await store.read(
          async (tx) =>
            (await tx.query("SELECT 1 FROM row_origins WHERE row_id = $1", [id])).rows.length > 0,
        );
        if (created) seen.staleGoneByReplay++;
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

  // Seed 7505 (150 samples), found while the stated days were spread out differently: a candidate
  // taken, two deletions cancelled and one pending; the write after them was refused, the row being
  // other than its replay (03-deletion «The authoritative definition of reverting» step 2).
  it.runIf(isState)("a write after deletions cancelled over a taken candidate", async () => {
    await checkSample(
      [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-01-01" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 20,
          event: 21,
          valid: {
            from: { mode: "given", value: "2026-02-18" },
            to: { mode: "given", value: "2026-03-14" },
          },
          fields: { f2: { value: "2", sources: ["S20"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          valid: {
            from: { mode: "given", value: "2026-05-01" },
            to: { mode: "given", value: "2026-05-25" },
          },
          fields: { f2: { value: "2", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 40,
          event: 41,
          seen: 10,
          valid: {
            from: { mode: "given", value: "2026-02-19" },
            to: { mode: "given", value: "2026-05-26" },
          },
          fields: { f2: { value: "1", sources: ["S40"], explicit: true } },
        },
        {
          kind: "resolve",
          op: 50,
          event: 51,
          decision: "take_candidate",
          candidates: [41],
          take: 41,
          unit: "f2",
        },
        {
          kind: "write",
          op: 60,
          event: 61,
          seen: 50,
          valid: {
            from: { mode: "given", value: "2026-01-25" },
            to: { mode: "given", value: "2026-05-02" },
          },
          fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
        },
        {
          kind: "write",
          op: 70,
          event: 71,
          seen: 60,
          valid: { from: { mode: "given", value: "2026-01-26" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
        },
      ] as never,
      [
        { after: 1806193507, pick: 318957630, kind: "undo", flag: 6, focus: false },
        { after: 591883104, pick: 1875564011, kind: "reject", flag: 5, focus: true },
        { after: 1330837390, pick: 1147407799, kind: "undo", flag: 3, focus: false },
        { after: 2146899955, pick: 1854494034, kind: "keep", flag: 2, focus: false },
        { after: 1848145622, pick: 1499843312, kind: "undo", flag: 2, focus: false },
      ] as never,
      [1367917014, 673461961, 134722136],
      1707243535,
      [
        { ver: 18, fields: ["f2", "f3"], value: "1", from: "2026-04-07", to: "next_change" },
      ] as never,
    );
  });
  it.runIf(isState)(
    "an end a later deletion's restatement records with the cell's bounds, the cell recorded before it (fixed sample)",
    async () => {
      // Seed 123457 of the days check. #60 gives 3 from 11-01 with a default end, open when
      // written; #70 gives 1 from 11-09 (both S6), so #60's cell from #70 on is [11-01, 11-09),
      // its end 11-09 then #70's start. Deletion D1 of S10 restates #60's interval as ending
      // 11-09 (its deps #31 and #51, kept): the bounds unchanged, no cell opened. Deletion D2 of
      // S6's #70 words closes [11-09, ∞). Read at D2, [11-01, 11-09) ends at 11-09 by D1's
      // restatement, which no pending deletion lists: given (03-deletion «Version table», "Who gave an
      // end decides"). The restatement read is the latest up to the read: up to the cell (#70)
      // misses D1's and fails at D2; with no bound, D1's is read at the reads before D1 too, and
      // fails at #69.
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 20,
          event: 21,
          seen: 10,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-03" },
          },
          fields: { f2: { value: "2", sources: ["S20"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          seen: 20,
          valid: {
            from: { mode: "given", value: "2026-11-07" },
            to: { mode: "given", value: "2026-11-09" },
          },
          fields: { f2: { value: "2", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 40,
          event: 41,
          seen: 10,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-09" },
          },
          fields: { f2: { value: "1", sources: ["S40"], explicit: true } },
        },
        {
          kind: "resolve",
          op: 50,
          event: 51,
          decision: "take_candidate",
          candidates: [41],
          take: 41,
          unit: "f2",
        },
        {
          kind: "write",
          op: 60,
          event: 61,
          seen: 50,
          valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "next_change" } },
          fields: { f2: { value: "3", sources: ["S6"], explicit: false } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 70,
          event: 71,
          seen: 60,
          valid: { from: { mode: "given", value: "2026-11-09" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S6"], explicit: false } },
          acknowledge: ["overwrite"],
        },
      ] as unknown as Op[];
      const before = seen.daysChecked + seen.asOfEndsChecked;
      await checkSample(ops, [], [0, 89780563], 769464002);
      expect(seen.daysChecked + seen.asOfEndsChecked).toBeGreaterThan(before);
    },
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
      // (03-deletion «Version table»: the block giving the interval listed by such a deletion).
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
      // confirmed after the cell: its value is withheld (03-deletion «Version table»).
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

  // The days check (`changesDaysInAsOf`) on three samples of the property, as it built them.
  it.runIf(isState)(
    "the days check: a kept revoke request gives the day it cut a field at, the cut cell recorded again by a later operation (fixed sample)",
    async () => {
      // Seed 1 (path 34:0:0:0:0:0:0:0:0:7:6:6:7:9:9:9:11:1:2:7:1:9:9:9:9:9:12:38:14:12:10:10:13:10:13:10:3:3:4):
      // an insert from 10-01 (#10); a revoke 11-03..11-09, its interval its own source (#20); a
      // candidate 11-01..11-07 of f2 only, taken on existence (#30, #40): existence restored over
      // 11-03..11-07, f3 cut at 11-03; f2 from 11-01 (#50). #10 deleted and cancelled, the revoke's
      // source deleted and cancelled, #50 deleted. At that deletion `as_of` gives 11-03 (f3 "a" to
      // no value): only the revoke states it, kept, and the f3 cell ending there was recorded again
      // by the cancellation, not by the revoke (03-deletion «Version table», "a revoke request in effect at
      // the read whose interval states the day"). The check looked for the revoke at the cell's
      // own operation only.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-09" },
            },
            validSources: ["S20"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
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
          {
            kind: "write",
            op: 50,
            event: 51,
            seen: 40,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S3"], explicit: false } },
            acknowledge: ["overwrite"],
          },
        ] as Op[],
        [],
        [724755868, 985056087, 1381176205],
        1415236036,
      );
    },
  );

  it.runIf(isState)(
    "the days check: a revoke over no existence gives no day only a removed write states, the side after not meeting it (fixed sample)",
    async () => {
      // Seed 42 (path 2:0:0:0:0:0:0:0:0:0:2:1:1:4:4:2:2:2:2:3:4:9:7:7:8:2:2:2:4:2:2:6:4:6:8:5:4:3:2:3:23):
      // the row from 11-05 (#10); a revoke 11-01..11-03 (#60) over no existence, so with no cell;
      // f2 from 11-01 (#70), its interval its own source, which is deleted. The deletion's entry
      // gives the removed stretch's start 11-01, which only #70 states (the f3 cell no contribution
      // gave starts there because #70's existence does); `as_of` leaves it out at #70 and at the
      // deletion. Red until the kernel's `cutVotes` counts a revoke only where a cell of the side
      // read meets the day (interval-ends-changes.test.ts, "a revoke over no existence").
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-11-05" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-05" },
              to: { mode: "given", value: "2026-11-09" },
            },
            fields: { f3: { value: "b", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-07" },
            },
            fields: { f3: { value: "c", sources: ["S30"] } },
          },
          {
            kind: "resolve",
            op: 50,
            event: 51,
            decision: "take_candidate",
            candidates: [31],
            take: 31,
            unit: "f3",
          },
          {
            kind: "revoke",
            op: 60,
            event: 61,
            seen: 50,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-03" },
            },
            validSources: ["S1"],
          },
          {
            kind: "write",
            op: 70,
            event: 71,
            seen: 60,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S4"], explicit: false } },
            acknowledge: ["overwrite"],
          },
        ] as Op[],
        [],
        [713278150],
        268435328,
      );
    },
  );

  it.runIf(isState)(
    "two candidates of one conflict item still high impact once its cause is deleted: an awaiting item each (fixed sample)",
    async () => {
      // Seed 90001 (path 45:0:0:0:0:0:0:0:0:7:8:11:11:18), reduced: 3 on [11-05, 11-11) (#10); 5 on
      // [11-05, 11-09) (#20); 9 on [11-03, 11-05) (#30); 9 on [11-01, 11-07) and on [11-05, 11-07),
      // both having seen #10 (#40, #50): candidates of one conflict item. Deleting #20's source
      // leaves both high impact, so each turns awaiting in an item of its own (01-objects «Targets
      // and merging»; 09-event-format §4.4), as the reference has it; the kernel opened one item for
      // the two, with #40's proposal only.
      const g = (v: string) => ({ mode: "given", value: v });
      const w = (op: number, from: string, to: string, value: string, seenOp?: number) => ({
        kind: "write",
        op,
        event: op + 1,
        ...(seenOp !== undefined ? { seen: seenOp } : {}),
        valid: { from: g(from), to: g(to) },
        fields: { f2: { value, sources: [`S${op}`] } },
      });
      const before = seen.deletions;
      await checkSample(
        [
          w(10, "2026-11-05", "2026-11-11", "3"),
          w(20, "2026-11-05", "2026-11-09", "5"),
          w(30, "2026-11-03", "2026-11-05", "9"),
          w(40, "2026-11-01", "2026-11-07", "9", 10),
          w(50, "2026-11-05", "2026-11-07", "9", 10),
        ] as unknown as Op[],
        [],
        [1],
        0,
      );
      expect({ deletions: seen.deletions - before, refused }).toEqual({
        deletions: 1,
        refused: {},
      });
    },
  );

  it.runIf(isState)(
    "the days check: a revoke whose cell a deletion's replay took away gives no day only a removed write states (fixed sample)",
    async () => {
      // Seed 777777 (path 15:0:0:0:0:0:0:0:0:0:0:0:0:4:4:4:4:6:9:14:12:14:15:11:6:6:11:13:13:10):
      // an insert from 10-01 (#10); a revoke 11-03..11-09 (#20); a candidate 11-05..11-07 (#30);
      // f2 11-07..11-09 awaiting (#40), its interval its own source. #10 deleted: the replay leaves
      // the row only 11-05..11-09, the revoke with no cell; #40's interval source deleted: the
      // deletion's entry gives the removed stretch's end 11-09, which only #40 (and that first
      // deletion's results, listed) states. Same cause as the sample above: the side after the
      // deletion has nothing at 11-09, and the revoke votes there all the same.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-09" },
            },
            validSources: ["S20"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-05" },
              to: { mode: "given", value: "2026-11-07" },
            },
            fields: { f2: { value: "2", sources: ["S30"] }, f3: { value: "b", sources: ["S30"] } },
          },
          {
            kind: "write",
            op: 40,
            event: 41,
            seen: 30,
            valid: {
              from: { mode: "given", value: "2026-11-07" },
              to: { mode: "given", value: "2026-11-09" },
            },
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
          },
        ] as Op[],
        [],
        [0, 174608922, 0],
        61580720,
      );
    },
  );

  it.runIf(isState)(
    "the days check: a stretch with nothing of its own left is not listed (fixed sample)",
    async () => {
      // Seed 20261127 with the kernel's listing judged as the ends by the point (path
      // 1:1:1:3:9:9:9:9:9:9): f2 "9" from 10-01 (#10, S6), "3" over 11-01..11-11 (#20, S6), "1"
      // over 11-09..11-11 (#30, S1), then an undo of #30 (#40); a deletion of a source by the pick.
      // With the deletion pending, `as_of` at operation 41 listed a stretch with no value given
      // (f2 withheld, f3 with no value), its own item's start withheld: 03-deletion «Version table», "a
      // stretch whose values are all withheld and whose own item's start is withheld is not listed,
      // even where the stretch next to it gives that day from kept content". The check of the days
      // looked at the ends of the stretches listed only, not at whether a stretch is listed.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "9", sources: ["S6"] } },
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-11" },
            },
            fields: { f2: { value: "3", sources: ["S6"], explicit: false } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            valid: {
              from: { mode: "given", value: "2026-11-09" },
              to: { mode: "given", value: "2026-11-11" },
            },
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
          },
          {
            kind: "undo",
            op: 40,
            event: 41,
            target: 30,
            includeLater: false,
            seen: 30,
            acknowledge: ["overwrite"],
          },
        ] as Op[],
        [],
        [0],
        0,
      );
    },
  );

  it.runIf(isState)(
    "the days check: a revoke gives no day where the cell breaking off there was written after it (fixed sample)",
    async () => {
      // Seed 20261127 with the kernel's revoke rule loosened (path
      // 49:0:0:0:0:0:0:4:3:5:5:7:7:7:8:9:1:20:20:20:9): f2 from 11-01 (#10); a revoke 11-05..11-07
      // (#20); f2 11-03..11-09 written over it (#30) and a candidate on the same interval, taken
      // (#40, #50); f2 11-03..11-07 (#60); a deletion of a source by the pick. With the deletion
      // pending, `as_of` at operation 61 gave 11-07 as a start where only removed content states
      // it, the revoke's end voting there though the cell breaking off at 11-07 came after the
      // revoke (03-deletion «Version table»: the cut must be the revoke's). Red when `cutVotes` leaves
      // out the order of events.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-05" },
              to: { mode: "given", value: "2026-11-07" },
            },
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-09" },
            },
            fields: { f2: { value: "5", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 40,
            event: 41,
            seen: 20,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-09" },
            },
            fields: { f2: { value: "3", sources: ["S40"] } },
          },
          {
            kind: "resolve",
            op: 50,
            event: 51,
            decision: "take_candidate",
            candidates: [41],
            unit: "f2",
            take: 41,
          },
          {
            kind: "write",
            op: 60,
            event: 61,
            seen: 50,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-07" },
            },
            fields: { f2: { value: "5", sources: ["S1"], explicit: false } },
            acknowledge: ["overwrite"],
          },
        ] as Op[],
        [],
        [941541814, 0],
        0,
      );
    },
  );

  /**
   * Seed 777777's ops: f2 = 1 from 10-01 (#1, S10); f2 = 9 from 11-03 seen before #1, a candidate
   * (#2, S20); f2 = 2 from 11-01 to the next change (#3, S30), open as written; an undo of #3 (#4),
   * whose write-back rests on #3. `more`: further ops after them.
   */
  const returningOps = (more: readonly object[] = []) =>
    [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
        fields: { f2: { value: "1", sources: ["S1"] } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "write",
        op: 20,
        event: 21,
        seen: 0,
        valid: { from: { mode: "given", value: "2026-11-03" }, to: { mode: "open" } },
        fields: { f2: { value: "9", sources: ["S1"], explicit: false } },
      },
      {
        kind: "write",
        op: 30,
        event: 31,
        seen: 20,
        valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "next_change" } },
        fields: { f2: { value: "2", sources: ["S5"], explicit: false } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "undo",
        op: 40,
        event: 41,
        target: 30,
        includeLater: false,
        seen: 30,
        acknowledge: ["overwrite"],
      },
      ...more,
    ] as unknown as Op[];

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

  it.runIf(isState)(
    "a deletion after a cancellation made while another deletion was pending lists only what it deletes, so the item that cancelling the first brings back keeps its entries (fixed sample)",
    async () => {
      // #1 writes f2 and f3; #2 f2 from 11-01; #3, seen before #2, f2 as a candidate of a conflict
      // item (its candidates' block in the item's creation); #4 f2 again. D1 deletes #2's interval
      // source and supersedes the item; D2 is confirmed and cancelled while D1 is pending; D3
      // deletes #4's source. On its own D3 restates #4 alone (the reference evaluator's
      // `restatedAlone`), so it does not list the item's candidates' block: worked out against the
      // blocks D2's cancellation gave with D1 pending, it did, and cancelling D1 was then refused
      // (`items_restored`, an open item left without its candidate once D3 is carried out).
      // Cancelling D1 now brings the item back with its entries, the three ways agreeing.
      const before = refused["cancel items_restored"] ?? 0;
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
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "5", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: {
              f2: { value: "2", sources: ["S30"] },
              f3: { value: "b", sources: ["S30f3"] },
            },
          },
          {
            kind: "write",
            op: 40,
            event: 41,
            seen: 30,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
          },
        ] as unknown as Op[],
        [] as never,
        [470946085, 1022252215, 829362384],
        897882460,
      );
      expect(refused["cancel items_restored"] ?? 0).toBe(before);
      const cancellations = await main.store.read(async (tx) =>
        (
          await tx.query<{ n: unknown }>(
            "SELECT count(*) AS n FROM log_events WHERE type = 'deletion.cancelled'",
          )
        ).rows.map((x) => Number(x.n)),
      );
      // D2's cancellation and D1's.
      expect(cancellations).toEqual([2]);
    },
  );

  it.runIf(isState)(
    "a cancellation restates an item it brings back that a pending deletion listed a restatement of (fixed sample)",
    async () => {
      // Seed 777777: f2 = 1 from 10-01 (#1, S10); f2 = 9 from 11-03 seen before #1, a candidate
      // (#2, S20); f2 = 2 from 11-01 to the next change (#3, S30), open as written; an undo of #3
      // (#4), whose write-back rests on #3. D1 deletes S10: #2 takes effect, #3 is restated over
      // [11-01, 11-03). D2 deletes S30: #3 is gone, #4 dropped. D3 deletes S20 and lists D1's
      // restatement of #3 without restating #3, absent then. Cancelling D2 brings #3 back over
      // [11-01, ...) (no next change with S10 and S20 deleted), the same as its block as written;
      // the cancellation restates it even so (09 §5.9 «Which items are restated» item 1), or the store would
      // read D1's [11-01, 11-03).
      await checkSample(returningOps(), [] as never, [0, 592855937, 78835632], 0);
    },
  );

  it.runIf(isState)(
    "an item a cancellation brings back, listed by a deletion confirmed before another took it away (fixed sample)",
    async () => {
      // #3's interval cites a source of its own (S29), and #5 writes f3 (S50). D1 deletes S10 (#3
      // restated over [11-01, 11-03)); D2 deletes S30; D3 deletes S20 and lists D1's restatement of
      // #3; D4 deletes S29, then D2 is cancelled (#3 still away, by D4); D5 deletes S50, then D4 is
      // cancelled: #3 comes back over [11-01, ...), its block last given D1's, which D3 lists. D3
      // was confirmed before D4 took #3 away; the cancellation restates #3 all the same (09 §5.9
      // «Which items are restated» item 1).
      await checkSample(
        returningOps([
          {
            kind: "write",
            op: 50,
            event: 51,
            seen: 40,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f3: { value: "a", sources: ["S50"] } },
          },
        ]),
        [] as never,
        [0, 2, 0, 48, 80],
        8,
      );
    },
  );

  it.runIf(isState)(
    "a cancelled deletion's restatement is not the block that last gave an item (fixed sample)",
    async () => {
      // #2's and #3's intervals cite sources of their own (S19, S29), and #5 writes f3 (S50). D1
      // deletes S10; D2 deletes S20 (#2's value), restating #3 as open; D3 deletes S30 (#3's value);
      // D4 deletes S19 and lists D1's restatement of #3, then D2 is cancelled; D5 deletes S50, then
      // D3 is cancelled: #3 comes back. D2's restatement of #3, later than D1's and not listed,
      // does not count, D2 being cancelled: the block that last gave #3 is D1's, which D4 lists,
      // so D3's cancellation restates #3 (09 §5.9 «Which items are restated» item 1). D6 deletes S29 and lists
      // that restatement, as the block model expects.
      await checkSample(
        returningOps([
          {
            kind: "write",
            op: 50,
            event: 51,
            seen: 40,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f3: { value: "a", sources: ["S50"] } },
          },
        ]),
        [] as never,
        [0, 1, 2, 48, 49, 0],
        12,
      );
    },
  );

  it.runIf(isState)(
    "a deletion after the cancellation lists the cancellation's restatement of an item it brought back (fixed sample)",
    async () => {
      // #3's interval cites a source of its own (S29). D1 deletes S10; D2 deletes S30; D3 deletes
      // S20 and lists D1's restatement of #3, then D2 is cancelled: #3 comes back and is restated
      // by the cancellation. D4 deletes S29: it lists that restatement (09 §3.5), as the block
      // model expects.
      await checkSample(returningOps(), [] as never, [0, 2, 48, 0], 8);
    },
  );

  // Writes that missed a deletion event (09-references-conflict-sync «Conflict criteria», L's interval):
  // each deletion confirmation or cancellation after the version a write saw is L, over where it
  // changed each field's value, or the whole unit where a block of its results for that field is
  // listed by a deletion in the current deleted set. The store and the reference evaluator agree
  // on each (`checkSample`'s comparison after the stale step); the cases name what the write came to.

  /** 1 from 10-01 (#10, S10); 2 over 11-01..11-05 (#20, S20), seen at #10. */
  const twoWrites = (): Op[] =>
    [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        ...(isState
          ? { valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } } }
          : {}),
        fields: { f2: { value: "1", sources: ["S10"] } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "write",
        op: 20,
        event: 21,
        seen: 10,
        ...(isState
          ? {
              valid: {
                from: { mode: "given", value: "2026-11-01" },
                to: { mode: "given", value: "2026-11-05" },
              },
            }
          : {}),
        fields: { f2: { value: "2", sources: ["S20"] } },
        acknowledge: ["overwrite"],
      },
    ] as unknown as Op[];
  /** The deletion events of the sample just run, by operation. */
  const deletionOps = () =>
    main.store.read(async (tx) =>
      (
        await tx.query<{ op: unknown; type: string }>(
          "SELECT op, type FROM log_events WHERE type LIKE 'deletion.%' ORDER BY seq",
        )
      ).rows.map((x) => ({ op: Number(x.op), type: x.type })),
    );

  it("a write that missed a deletion meeting its change is a candidate (fixed sample)", async () => {
    // S20 deleted (pick 1 of [10, 20]): f2 back to 1 where #20 gave 2 (on the state table over
    // 11-01..11-05; on the event table the field whole). A write seen at #20 sets f2 over
    // 11-02..11-04: it meets that change and is a candidate.
    const sent = await checkSample(twoWrites(), [], [1], 0, [
      { ver: 1, fields: ["f2"], value: "7", from: "2026-11-02", to: "2026-11-04" },
    ]);
    expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
      { ver: 20, results: { f2: ["candidate"] } },
    ]);
  });

  it("a write that missed a deletion away from its change is applied (fixed sample)", async () => {
    // As above; the write, seen at #20, sets f2 over 12-01..12-05 on the state table, f3 on the
    // event table: away from the deletion's change, applied.
    const sent = await checkSample(twoWrites(), [], [1], 0, [
      isState
        ? { ver: 1, fields: ["f2"], value: "7", from: "2026-12-01", to: "2026-12-05" }
        : { ver: 1, fields: ["f3"], value: "7", from: "", to: null },
    ]);
    expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
      { ver: 20, results: isState ? { f2: ["applied"] } : { f3: ["applied"] } },
    ]);
  });

  // A write that missed a deletion is judged on the state the pending deletions leave: the version
  // it saw as that state shows it, the deletion events after it as L (09-references «Conflict
  // criteria» ①: "V is taken as it looks after the deletions that were confirmed and not cancelled
  // at the time of the write").

  it.runIf(isState)(
    "a write that missed a deletion whose replay judged an earlier write again: judged against the value the replay gives (fixed sample)",
    async () => {
      // 1 from 10-01 (#10); 2 from 10-01 (#20); 5 from 10-01 with #10's version (#30): it meets #20,
      // a candidate; a note in f3 (#40). Deleting S20 leaves #30 giving 5 from 10-01 (judged again).
      // A write of 1 over 11-01..11-03 with #40's version: 5 is the value there, and the deletion
      // changed it after #40: a candidate (not a no-op on the records as written).
      const at = (from: string, to?: string) => ({
        valid: {
          from: { mode: "given", value: from },
          to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
        },
      });
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            ...at("2026-10-01"),
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            ...at("2026-10-01"),
            fields: { f2: { value: "2", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            ...at("2026-10-01"),
            fields: { f2: { value: "5", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 40,
            event: 41,
            seen: 20,
            ...at("2026-10-01"),
            fields: { f3: { value: "note", sources: ["S40"] } },
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [],
        [1],
        0,
        [{ ver: 2, fields: ["f2"], value: "1", from: "2026-11-01", to: "2026-11-03" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 40, results: { f2: ["candidate"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a write that missed a deletion leaving a corroboration to give the value: the value it saw is that one, a no-op (fixed sample)",
    async () => {
      // 1 from 10-01 (#10); the same 1 from 11-01, its evidence pointed at (#20): a corroboration;
      // a note in f3 (#30). Deleting S10 leaves #20 giving 1 from 11-01. A write of 1 over
      // 11-01..11-03 with #30's version: 1 is the value it saw there, as the state after the
      // deletion shows it: a no-op (not applied).
      const at = (from: string, to?: string) => ({
        valid: {
          from: { mode: "given", value: from },
          to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
        },
      });
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            ...at("2026-10-01"),
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            ...at("2026-11-01"),
            fields: { f2: { value: "1", sources: ["S20"], explicit: true } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            ...at("2026-10-01"),
            fields: { f3: { value: "note", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [],
        [0],
        0,
        [{ ver: 1, fields: ["f2"], value: "1", from: "2026-11-01", to: "2026-11-03" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 30, results: { f2: ["noop"] } },
      ]);
    },
  );

  for (const [value, result] of [
    ["1", "noop"],
    ["2", "candidate"],
  ] as const) {
    it.runIf(!isState)(
      `a write seen at a version a later pending deletion listed a block of: judged on the state after it, ${value} a ${result} (fixed sample)`,
      async () => {
        // The deletion property's counterexample (seed 20261127): 2 (#10); 1 (#20); 2 (#30); 3
        // (#40); #40 undone (#43, its write-back carrying #31); S40 deleted (#45: the giver only),
        // S30 deleted (#46: 1, by #44 carrying #21), #45 cancelled (#47), S10 deleted (#48). A
        // write with #45's version: at 45 the state after the pending deletions gives 1 (not the 3
        // the records as written show once #46 hides #44), and #46 changed it after: writing 1
        // changes nothing; writing 2 meets #46.
        const sent = await checkSample(
          [
            {
              kind: "write",
              op: 10,
              event: 11,
              seen: 0,
              fields: { f2: { value: "2", sources: ["S1"] } },
            },
            {
              kind: "write",
              op: 20,
              event: 21,
              seen: 10,
              fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
            },
            {
              kind: "write",
              op: 30,
              event: 31,
              seen: 20,
              fields: { f2: { value: "2", sources: ["S1"], explicit: false } },
            },
            {
              kind: "write",
              op: 40,
              event: 41,
              seen: 30,
              fields: { f2: { value: "3", sources: ["S5"], explicit: false } },
              acknowledge: ["overwrite"],
            },
          ] as unknown as Op[],
          [{ after: 1220754271, pick: 1571665143, kind: "undo", flag: 0, focus: false }] as never,
          [832737391, 183492506, 0],
          2147483619,
          [
            {
              ver: 2147483629,
              fields: ["f2"],
              value,
              from: "2026-10-01",
              to: "next_change",
              acknowledge: true,
            },
          ],
        );
        expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
          { ver: 45, results: { f2: [result] } },
        ]);
      },
    );
  }

  it.runIf(isState)(
    "a write of a field where the missed deletion took existence away, the field empty before: a candidate, as after a revoke (fixed sample)",
    async () => {
      // The deletion property's counterexample (seed 20261127): 1 from 10-01 (#10); a revoke over
      // 11-01..11-07 (#20); 5 over 11-03..11-05 (#30), undone (#40); the revoke undone (#50); 6 over
      // 11-01..11-03 (#60); #50 undone (#70). Deleting S10 leaves nothing before 11-01. A write of
      // f3 over 09-01..11-01 with #10's version: f3 was empty there before the deletion and has no
      // value after it, the same value of the field; but the deletion changed existence there,
      // which counts against every unit over that stretch, as a revoke's does (09-references
      // «Conflict criteria», "The interval of L"; "Revoke and concurrent changes"): a candidate, as
      // the reference evaluator has it. A candidate takes nothing into effect, so the required
      // field it leaves without a value is not checked (05-time "Intervals without a value").
      const at = (from: string, to?: string) => ({
        valid: {
          from: { mode: "given", value: from },
          to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
        },
      });
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            ...at("2026-10-01"),
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            ...at("2026-11-01", "2026-11-07"),
            validSources: ["S20"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            ...at("2026-11-03", "2026-11-05"),
            fields: { f2: { value: "5", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
          { kind: "undo", op: 40, event: 41, target: 30, seen: 30, acknowledge: ["overwrite"] },
          { kind: "undo", op: 50, event: 51, target: 20, seen: 40, acknowledge: ["overwrite"] },
          {
            kind: "write",
            op: 60,
            event: 61,
            seen: 50,
            ...at("2026-11-01", "2026-11-03"),
            fields: { f2: { value: "6", sources: ["S60"] } },
            acknowledge: ["overwrite"],
          },
          { kind: "undo", op: 70, event: 71, target: 50 },
        ] as unknown as Op[],
        [],
        [0],
        0,
        [{ ver: 0, fields: ["f3"], value: "1", from: "2026-09-01", to: "2026-11-01" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 10, results: { f3: ["candidate"] } },
      ]);
    },
  );

  // Event table: on a state table the write is refused before it is judged, its row restated by
  // the pending deletion (07-scope-v1 §3.4); the criterion of currency is the same.
  it.runIf(!isState)(
    "a version followed only by a deletion that changed the giver alone is current (fixed sample)",
    async () => {
      // 2 from 10-01 (#10, S10); 1 (#20, S20); #20 undone (#30): 2 again, given by the undo. Deleting
      // S20 changes only who gives the value (`sources_changed`, #10 again): not a change of the row
      // (01-objects "Whether the version a write saw is current"), though the deletion records a
      // cell. A write with the undo's version, #30, is a write with the current one.
      const at = isState
        ? { valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } } }
        : {};
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            ...at,
            fields: { f2: { value: "2", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            ...at,
            fields: { f2: { value: "1", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          { kind: "undo", op: 30, event: 31, target: 20, includeLater: false },
        ] as unknown as Op[],
        [],
        [1],
        0,
        [{ ver: 2, fields: ["f3"], value: "7", from: "2026-12-01", to: "2026-12-05" }],
      );
      const outcomes = await main.store.read(async (tx) =>
        (
          await tx.query<{ body: string }>(
            `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.type = 'deletion.confirmed' AND c.path LIKE 'results/%/target'`,
          )
        ).rows.map((x) => (JSON.parse(x.body) as { outcome: string }).outcome),
      );
      expect({ outcomes, sent: sent.map((x) => ({ ver: x.ver, current: x.current })) }).toEqual({
        outcomes: ["sources_changed"],
        sent: [{ ver: 30, current: true }],
      });
    },
  );

  it.runIf(isState)(
    "a write that missed a deletion whose record another pending deletion lists is a candidate (fixed sample)",
    async () => {
      // 1 from 10-01 (#10); 2 over 12-01..12-20 (#20); 3 from 12-25 (#30). D1 deletes S20: its
      // change is over 12-01..12-20, and its results for f2 carry the stretch of 1 up to 12-25,
      // whose end #30 gives. D2 deletes S30, listing that block: D1's record of f2 is not to be
      // trusted, and D1 counts as changing f2 whole. A write seen at #30 sets f2 over
      // 11-01..11-10, far from both changes as recorded: a candidate.
      const at = (from: string, to?: string) => ({
        valid: {
          from: { mode: "given", value: from },
          to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
        },
      });
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            ...at("2026-10-01"),
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            ...at("2026-12-01", "2026-12-20"),
            fields: { f2: { value: "2", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            ...at("2026-12-25"),
            fields: { f2: { value: "3", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [],
        [1, 1],
        0,
        [{ ver: 2, fields: ["f2"], value: "7", from: "2026-11-01", to: "2026-11-10" }],
      );
      // Both pending when the write is sent (D1 is carried out after the comparison).
      expect(
        (await deletionOps()).map((x) => x.type).filter((t) => t !== "deletion.executed"),
      ).toEqual(["deletion.confirmed", "deletion.confirmed"]);
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 30, results: { f2: ["candidate"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a write that saw the version between a deletion's confirmation and its cancellation meets the cancellation's change (fixed sample)",
    async () => {
      // D1 deletes S20 (f2 back to 1 over 11-01..11-05), then is cancelled (2 again there). A write
      // seen at D1's confirmation sets f2 over 11-02..11-04: the cancellation is L over
      // 11-01..11-05, and the write is a candidate.
      const sent = await checkSample(twoWrites(), [], [17], 0, [
        { ver: 2, fields: ["f2"], value: "7", from: "2026-11-02", to: "2026-11-04" },
      ]);
      const ops = await deletionOps();
      expect(ops.map((x) => x.type)).toEqual(["deletion.confirmed", "deletion.cancelled"]);
      expect(sent.map((x) => ({ ver: x.ver, between: x.between, results: x.results }))).toEqual([
        { ver: ops[0]?.op, between: true, results: { f2: ["candidate"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a write that missed a deletion leaving the entity with no value and a later deletion of a field item there (fixed sample)",
    async () => {
      // #20 f2 from 10-01; #40 f3 over 11-01..11-03; #60 f3 over 11-01..11-05, its interval's own
      // source; #70 f2 from 11-07. D1 deletes #20's source: the entity has no value before 11-07.
      // D2 deletes #40's, D3 #60's interval source; D1 is cancelled. A write seen at #20 sets f2
      // and f3 from 11-11. D1's record of f3 rests on no f3 item (09-event-format §5.9 "Which to
      // list": where the entity has no value, the gaps of existence give it), so D2 and D3 do not
      // list it, and it is no change over the whole unit: f3 applied.
      const sent = await checkSample(
        STALE_GAP_OPS as unknown as Op[],
        [] as never,
        [0, 28654670, 24],
        195681474,
        [
          {
            ver: 375913080,
            fields: ["f2", "f3"],
            value: "1",
            from: "2026-11-11",
            to: null,
            acknowledge: true,
          },
        ],
      );
      expect(sent.map((x) => x.results["f3"])).toEqual([["applied"]]);
    },
  );

  it.runIf(isState)(
    "a corroboration a deletion made give the value, a write that missed the deletion: the version seen current until it, applied (fixed sample)",
    async () => {
      // #10 1 from 10-01 (S1); #20 1 from 11-01 with its evidence pointed at, a corroboration.
      // Deleting S1 leaves #20 giving 1 from 11-01: the replay judged #20 again. #10's version was
      // current until that deletion, so #20 counts only where its record has #20 give the value (R1
      // of the decision record version-current-until-deletion): 1 there before and after. A write
      // seen at #10 setting x over 11-01..11-03 is applied, in the store and the reference evaluator.
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S1"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S2"], explicit: true } },
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [] as never,
        [0],
        0,
        [{ ver: 0, fields: ["f2"], value: "x", from: "2026-11-01", to: "2026-11-03" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 10, results: { f2: ["applied"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a write a deletion made give the value, then a later write giving the start the stale write's value: judged against it, a candidate (fixed sample)",
    async () => {
      // #10 1 from 10-01 (S1); #20 1 from 11-01 to the next change, its evidence pointed at: a
      // corroboration; #30 w from 11-01 to the next change. Deleting S1 leaves #20 giving 1 from
      // 11-01 (judged again). A write seen at #10 sets w from 11-01 to the next change: judged on
      // the state the deletion leaves, the deletion and #30 after the version it saw: a
      // candidate, as the reference evaluator has it.
      const write = (op: number, value: string, sources: string[], explicit: boolean) => ({
        kind: "write",
        op,
        event: op + 1,
        seen: op - 10,
        valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "next_change" } },
        fields: { f2: { value, sources, ...(explicit ? { explicit: true } : {}) } },
        acknowledge: ["overwrite"],
      });
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S1"] } },
            acknowledge: ["overwrite"],
          },
          write(20, "1", ["S2"], true),
          write(30, "w", ["S3"], false),
        ] as unknown as Op[],
        [] as never,
        [0],
        0,
        [{ ver: 0, fields: ["f2"], value: "w", from: "2026-11-01", to: "next_change" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 10, results: { f2: ["candidate"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a corroboration a sources_changed deletion made give the value, a stale write on the row: judged, a candidate (fixed sample)",
    async () => {
      // #10 0 from 09-01 (S10); #20 1 from 10-01 to the next change (S20); #30 1 from 10-01 to the
      // next change (S30), its evidence pointed at: a corroboration; #40 5 from 12-01 to the next
      // change (S40). Deleting S20 swaps the giver only (`sources_changed`), and the replay judges #30
      // again, now giving 1 from 10-01. A write with #20's version sets x from 10-01 to the next
      // change: judged on the state the deletion leaves, where #30 gives 1 from 10-01 and #40 changed
      // it from 12-01 after #20's version: a candidate, as the reference evaluator has it.
      const write = (
        op: number,
        value: string,
        from: string,
        to: "next_change" | "open",
        explicit = false,
      ) => ({
        kind: "write",
        op,
        event: op + 1,
        seen: op - 10,
        valid: { from: { mode: "given", value: from }, to: { mode: to } },
        fields: { f2: { value, sources: [`S${op}`], ...(explicit ? { explicit: true } : {}) } },
        acknowledge: ["overwrite"],
      });
      const sent = await checkSample(
        [
          write(10, "0", "2026-09-01", "open"),
          write(20, "1", "2026-10-01", "next_change"),
          write(30, "1", "2026-10-01", "next_change", true),
          write(40, "5", "2026-12-01", "next_change"),
        ] as unknown as Op[],
        [] as never,
        [1],
        0,
        [{ ver: 1, fields: ["f2"], value: "x", from: "2026-10-01", to: "next_change" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 20, results: { f2: ["candidate"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a deletion of the entity cancelled, a stale write of a field empty on both sides of it: a candidate, existence having changed there (fixed sample)",
    async () => {
      // #10 f2 1 from 10-01; #20 f3 1 from 11-01; #30 undoes #20. Deleting #10's source takes the
      // entity away (only its existence recorded); the cancellation brings it back, recording f3
      // with no value over 10-01..11-01. A write of f3 over 10-01..11-01 with #10's version: f3's
      // value is the same on both sides (no value because the entity is not there and an empty
      // field are the same value of the field), but existence changed there, which counts against
      // every unit over that stretch, as a revoke's does (09-references «Conflict criteria», "The
      // interval of L"; "Revoke and concurrent changes"): a candidate, as the reference has it.
      const sent = await checkSample(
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
            seen: 10,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f3: { value: "1", sources: ["S4"], explicit: false } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "undo",
            op: 30,
            event: 31,
            target: 20,
            includeLater: false,
            seen: 20,
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [] as never,
        [1602619664],
        0,
        [{ ver: 0, fields: ["f3"], value: "1", from: "2026-10-01", to: "2026-11-01" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 10, results: { f3: ["candidate"] } },
      ]);
    },
  );

  it.runIf(!isState)(
    "a stale revoke a deletion's replay puts in effect, the row gone only while it is pending: a stale write is not_found naming it, the reference refusing it too (fixed sample)",
    async () => {
      // Seed 505 of the property: #10, #20 and #30 write f2; a revoke with an earlier version is a
      // candidate; deleting #20's source judges it again with nothing it conflicts with, in effect,
      // and the row is gone while the deletion is pending, its first creation (#10) still there. A
      // write with #10's version is refused not_found naming the deletion (03-deletion «Cancelling
      // a deletion and the grace period»), the reference evaluator refusing it as well.
      const before = seen.staleGoneByReplay;
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            fields: { f2: { value: "1", sources: ["S1"] } },
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            fields: { f2: { value: "3", sources: ["S1"], explicit: false } },
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [{ after: 191816014, pick: 0, kind: "revoke", flag: 5, focus: false }] as never,
        [10],
        0,
        [{ ver: 0, fields: ["f2"], value: "1", from: "2026-09-01", to: "2026-10-01" }],
      );
      expect({ sent, gone: seen.staleGoneByReplay - before }).toEqual({ sent: [], gone: 1 });
    },
  );

  it.runIf(isState)(
    "a stale revoke that missed a deletion whose existence record another pending deletion lists: a candidate, as the reference evaluator has it (fixed sample)",
    async () => {
      // #10 1 from 10-01 (S1); #20 revoked from 12-01; #30 3 from 12-10 (S4), cutting #20's gap
      // short; #40 2 over 11-01..11-20 (S3). Deleting S3 gives the entity's gaps in its results,
      // the one #30 cuts short among them; deleting S4 then lists that record of existence. A revoke
      // over 10-10..10-20 with #40's version missed both: the existence unit counts as changed whole
      // (09-references-conflict-sync «Conflict criteria», the interval of L), a candidate in the
      // kernel and in the reference evaluator alike.
      const write = (
        op: number,
        seen: number,
        value: string,
        from: string,
        to: string | null,
        src: string,
      ) => ({
        kind: "write",
        op,
        event: op + 1,
        seen,
        valid: {
          from: { mode: "given", value: from },
          to: to === null ? { mode: "open" } : { mode: "given", value: to },
        },
        fields: { f2: { value, sources: [src] } },
        acknowledge: ["overwrite"],
      });
      // With the kernel's lists of the event's blocks given to the reference evaluator, and without:
      // its own reading of the record of existence (the revokes and what cuts the gaps short) must
      // find the same.
      for (const approximate of [false, true]) {
        approximateOnly = approximate;
        try {
          const sent = await checkSample(
            [
              write(10, 0, "1", "2026-10-01", null, "S1"),
              {
                kind: "revoke",
                op: 20,
                event: 21,
                seen: 10,
                valid: { from: { mode: "given", value: "2026-12-01" }, to: { mode: "open" } },
              },
              write(30, 20, "3", "2026-12-10", null, "S4"),
              write(40, 30, "2", "2026-11-01", "2026-11-20", "S3"),
            ] as unknown as Op[],
            [] as never,
            // The sources cited, by operation: #40's first, then #30's.
            [3, 2],
            0,
            [
              {
                revoke: "interval",
                ver: 3,
                fields: [],
                value: "",
                from: "2026-10-10",
                to: "2026-10-20",
              },
            ],
          );
          expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
            { ver: 40, results: { "*": ["candidate"] } },
          ]);
        } finally {
          approximateOnly = false;
        }
      }
    },
  );

  // From the soak's seed -1203981283. #10 inserts the row; #20 revokes it; #30, at #10's version,
  // is a candidate against the revoke, and #40 takes it: the row exists, the revoke reverted. S10
  // deleted: the required f2 has no contribution, so the row does not exist. S30 deleted too: the
  // take is dropped and the revoke in effect again, so the row, still not existing, is revoked and
  // has cells. That deletion cancelled: it has none again, at the cancellation.
  it.runIf(!isState)(
    "a cancellation taking a row that is only revoked out of the version table: its changes are read (fixed sample)",
    async () => {
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        { kind: "revoke", op: 20, event: 21, seen: 10 },
        {
          kind: "write",
          op: 30,
          event: 31,
          seen: 10,
          fields: { f3: { value: "2", sources: ["S30"] } },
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
      ] as unknown as Op[];
      // S10, then S30, whose deletion the second pick also cancels.
      await checkSample(ops, [], [0, 34954416], 0, []);
      expect((await deletionOps()).map((x) => x.type)).toEqual([
        "deletion.confirmed",
        "deletion.confirmed",
        "deletion.cancelled",
      ]);
    },
  );

  // The deletion property's counterexample (seed 480202): #80 states 11-03 and is taken (#83), the
  // cell recorded there. The first deletion and its cancellation restate the item, and the second
  // lists the cancellation's restatement, not the item's own interval: the day is #80's.
  it.runIf(isState)(
    "the days check: a cell a later restatement gives again, listed, its own block not: the start is given (fixed sample)",
    async () => {
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S10"] } },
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
            from: { mode: "given", value: "2026-11-03" },
            to: { mode: "given", value: "2026-11-05" },
          },
          fields: { f2: { value: "5", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        { kind: "undo", op: 40, event: 41, target: 30, seen: 30, acknowledge: ["overwrite"] },
        { kind: "undo", op: 50, event: 51, target: 20, seen: 40, acknowledge: ["overwrite"] },
        {
          kind: "write",
          op: 60,
          event: 61,
          seen: 50,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-03" },
          },
          fields: { f2: { value: "6", sources: ["S60"] } },
          acknowledge: ["overwrite"],
        },
        { kind: "undo", op: 70, event: 71, target: 50 },
        {
          kind: "write",
          op: 80,
          event: 81,
          seen: 40,
          valid: { from: { mode: "given", value: "2026-11-03" }, to: { mode: "next_change" } },
          fields: { f2: { value: "9", sources: ["S3"], explicit: false } },
        },
        {
          kind: "write",
          op: 90,
          event: 91,
          seen: 80,
          valid: { from: { mode: "given", value: "2026-11-03" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
        },
        {
          kind: "revoke",
          op: 100,
          event: 101,
          seen: 90,
          valid: {
            from: { mode: "given", value: "2026-11-05" },
            to: { mode: "given", value: "2026-11-07" },
          },
          validSources: ["S1"],
        },
      ] as unknown as Op[];
      const decisions = [
        { after: 1395001297, pick: 2136112738, kind: "take", flag: 0, focus: true },
      ] as never;
      await checkSample(ops, decisions, [347281817, 1450414962], 907895795, []);
    },
  );

  // The same check (seed 480303): the write-back's stretch up to 11-03, #60's stated end. The
  // cancelled deletion's restatement, in effect at the operation read, depends on #30's removed
  // item and is listed; the interval the cell was recorded from is not.
  it.runIf(isState)(
    "the days check: a write-back's cell a cancelled deletion restated, listed: the end is given (fixed sample)",
    async () => {
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S10"] } },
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
          seen: 20,
          valid: {
            from: { mode: "given", value: "2026-11-03" },
            to: { mode: "given", value: "2026-11-05" },
          },
          fields: { f2: { value: "5", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        { kind: "undo", op: 40, event: 41, target: 30, seen: 30, acknowledge: ["overwrite"] },
        { kind: "undo", op: 50, event: 51, target: 20, seen: 40, acknowledge: ["overwrite"] },
        {
          kind: "write",
          op: 60,
          event: 61,
          seen: 50,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-03" },
          },
          fields: { f2: { value: "6", sources: ["S60"] } },
          acknowledge: ["overwrite"],
        },
        { kind: "undo", op: 70, event: 71, target: 50 },
      ] as unknown as Op[];
      const decisions = [
        { after: 532338630, pick: 417930605, kind: "undo", flag: 7, focus: false },
        { after: 883759966, pick: 1075876922, kind: "reject", flag: 7, focus: true },
      ] as never;
      await checkSample(ops, decisions, [2147483635, 2021275246, 1603589733], 847258107, [
        {
          ver: 146853630,
          fields: ["f3"],
          value: "5",
          revoke: "whole",
          from: "2026-11-05",
          to: "2026-11-07",
        },
      ]);
    },
  );

  it("the same, the tables given an optional field before one of the deletions", async () => {
    for (const k of Object.keys(seen)) seen[k as keyof typeof seen] = 0;
    for (const k of Object.keys(refused)) delete refused[k];
    const runs = Math.ceil(RUNS / 2);
    await fc.assert(
      fc.asyncProperty(
        scenario(isState),
        fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
        fc.nat(),
        fc.nat(),
        async ({ ops, decisions }, picks, mask, at) => {
          await checkSample(ops, decisions, picks, mask, [], true, at % picks.length);
        },
      ),
      {
        numRuns: runs,
        ...(SEED !== undefined ? { seed: SEED } : {}),
        ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
      },
    );
    const counts = JSON.stringify({ ...seen, refused });
    if (process.env["DELETE_LOG_STATS"])
      appendFileSync(process.env["DELETE_LOG_STATS"], `${schema.kind} switched ${counts}\n`);
    // None refused for the switch, and enough of them compared with one.
    expect({ refused: refused["schema_switch"] ?? 0, counts }).toEqual({ refused: 0, counts });
    expect({ switched: seen.switched >= Math.ceil(runs / 4), counts }).toEqual({
      switched: true,
      counts,
    });
  });

  // The same check (seed 6505 with the stated days apart): #60's days 05-03 and 05-25, its deletion
  // pending. The deletion of #40, carried out, recorded the stretches of f3 with no value next to
  // #60's again at its own place, where the row's existence is a block kept: that block states
  // neither day.
  it.runIf(isState)(
    "the days check: another deletion carried out, the pending one's days not given (fixed sample)",
    async () => {
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-01-25" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "revoke",
          op: 20,
          event: 21,
          seen: 10,
          valid: {
            from: { mode: "given", value: "2026-03-14" },
            to: { mode: "given", value: "2026-04-07" },
          },
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          seen: 20,
          valid: {
            from: { mode: "given", value: "2026-02-18" },
            to: { mode: "given", value: "2026-05-01" },
          },
          fields: { f2: { value: "5", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 40,
          event: 41,
          seen: 20,
          valid: {
            from: { mode: "given", value: "2026-02-19" },
            to: { mode: "given", value: "2026-05-02" },
          },
          fields: { f2: { value: "3", sources: ["S40"] } },
        },
        {
          kind: "resolve",
          op: 50,
          event: 51,
          decision: "take_candidate",
          candidates: [41],
          unit: "f2",
          take: 41,
        },
        {
          kind: "write",
          op: 60,
          event: 61,
          seen: 50,
          valid: {
            from: { mode: "given", value: "2026-05-03" },
            to: { mode: "given", value: "2026-05-25" },
          },
          fields: { f3: { value: "3", sources: ["S6"], explicit: false } },
        },
      ] as unknown as Op[];
      const decisions = [
        { after: 516044069, pick: 565129957, kind: "confirm", flag: 4, focus: true },
        { after: 414981413, pick: 159908273, kind: "keep", flag: 3, focus: false },
      ] as never;
      await checkSample(ops, decisions, [1437346243, 929695594, 445627726], 807647184, [
        {
          ver: 12,
          fields: ["f2", "f3"],
          value: "5",
          from: "2026-01-01",
          to: "2026-06-18",
          acknowledge: true,
        },
      ]);
    },
  );

  it("the store as applied, replayed from empty, and the reference evaluator agree; each list of positions is rule 1's", async () => {
    const stats = () => {
      if (process.env["DELETE_LOG_STATS"])
        appendFileSync(
          process.env["DELETE_LOG_STATS"],
          `${schema.kind} ${JSON.stringify({ ...seen, refused, unknownPaths: [...unknownPaths] })}\n`,
        );
    };
    // The counts are of the random examples only: what the fixed samples above counted is cleared.
    for (const k of Object.keys(seen)) seen[k as keyof typeof seen] = 0;
    for (const k of Object.keys(refused)) delete refused[k];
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
          ...(SEED !== undefined ? { seed: SEED } : {}),
          ...(process.env["PROP_PATH"]
            ? { path: process.env["PROP_PATH"], endOnFailure: true }
            : {}),
        },
      );
    } finally {
      // Written on a failure too: what the run reached before it.
      stats();
    }
    const counts = JSON.stringify({ ...seen, refused, unknownPaths: [...unknownPaths] });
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
      withPending: RUNS < 60 || seen.replayedWithPending >= Math.ceil(RUNS / 20),
      counts,
    }).toEqual({ replayed: true, withPending: true, counts });
    // The stale writes reached, by what they came to (random examples only). Each guard is the least
    // count over 21 seeds (101, 202, ..., 1010, 1111, ..., 2020 and 20261127, at the default 60 runs),
    // divided by 1.5 and rounded down: state table, at least 31 stale writes, 22 with a candidate,
    // 8 applied, 13 revokes; event table, 26, 19, 6 and 11. The not_found of a row the replay leaves
    // gone (staleGoneByReplay) is reached by about half the seeds only: the fixed sample above
    // covers it.
    if (RUNS >= 60) {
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
    // examples. At the default seed and 60 runs they reach 2 such checks on the state table and 6
    // on the event table; below 2 and 4 the samples no longer reach those rows: pick another seed
    // for the default (PROP_SEED) or widen the generator. Other seeds may reach none on one table
    // (2718, 101 and 909 do), so they are not held to a floor.
    const checked = asGivenSeen.replayed - replayedBefore;
    const least = SEED === 20261127 && RUNS >= 60 ? (isState ? 2 : 4) : 0;
    expect({ replayChecked: checked >= least, checked, least, seed: SEED, counts }).toEqual({
      replayChecked: true,
      checked,
      least,
      seed: SEED,
      counts,
    });
    // An interval's own source deleted, a revoke's among them (state tables have intervals): at the
    // default 60 runs about a third of the deletions, eight a revoke's.
    if (isState && RUNS >= 60)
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
    if (!isState && RUNS >= 60)
      expect({ reached: seen.presenceChecked > 0, counts }).toEqual({ reached: true, counts });
  });

  // The same check of the days given, where it says the most: hardly any day stated twice.
  // On a table with no required field too, where any field's value makes the row exist.
  it.runIf(isState).each([
    ["a field required", STATE],
    ["none required", LOOSE],
  ])(
    "with the stated days apart, %s: no read gives a day only deleted content states",
    async (_, table) => {
      schema = table;
      try {
        const [days, items] = [seen.daysChecked, seen.itemDays];
        await fc.assert(
          fc.asyncProperty(
            scenario(isState),
            fc.array(fc.nat(), { minLength: 1, maxLength: 3 }),
            fc.nat(),
            staleWrites,
            async ({ ops, decisions }, picks, mask, stale) => {
              const [apart, later] = daysApart(ops, stale);
              await checkSample(apart, decisions, picks, mask, later, true);
            },
          ),
          {
            numRuns: Math.ceil(RUNS / 3),
            ...(SEED !== undefined ? { seed: SEED } : {}),
            ...(process.env["PROP_PATH"]
              ? { path: process.env["PROP_PATH"], endOnFailure: true }
              : {}),
          },
        );
        if (RUNS >= 60)
          expect({
            days: seen.daysChecked > days,
            items: seen.itemDays > items,
          }).toEqual({ days: true, items: true });
      } finally {
        schema = declared;
      }
    },
  );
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
    // `source_ref`; each field and the interval (`valid`) pointed at theirs (04-contract «Pointing by field»).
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
  /** Run after the deletions, while the anchor store they were confirmed with is still there. */
  readonly after?: (
    store: PgliteTenantStore,
    anchor: ReturnType<typeof openFileAnchorStore>,
    done: readonly { id: string; seq: number }[],
    /** Cancels a deletion of `done`, the state compared after it as after a deletion. */
    cancel: (d: { id: string; seq: number }) => Promise<void>,
  ) => Promise<void>;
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
      // The op's decision (a take of its candidate unless it names another) on the open conflict
      // item, at the item's current version.
      const [item] = await store.read(async (tx) =>
        (
          await tx.query<{ id: string; v: unknown }>(
            "SELECT id, version_op AS v FROM pending_items WHERE state = 'open' AND type = 'conflict' ORDER BY id",
          )
        ).rows.map((x) => ({ id: x.id, ver: `iv_${x.id.slice(3)}.${Number(x.v)}.0` })),
      );
      if (item === undefined) throw new Error(`no open conflict item to take at #${o.op}`);
      // Which candidate a take names, when the item has several (04-contract `candidate`).
      const { candidates, take: taken } = o as { candidates?: readonly number[]; take?: number };
      const index =
        candidates !== undefined && candidates.length > 1 && taken !== undefined
          ? candidates.indexOf(taken)
          : undefined;
      await resolveOp(store, opsCtx(`step-${k}`, `${now}T04:00:00.000Z`), {
        id: item.id,
        item_ver: item.ver,
        decision: (o as { decision?: "take_previous" }).decision ?? "take_candidate",
        ...(index !== undefined && index >= 0 ? { candidate: index } : {}),
        idempotency_key: `step-${k}`,
      });
      continue;
    }
    if (o.kind === "confirm") {
      // A confirmation of the open awaiting item, at its current version.
      const [item] = await store.read(async (tx) =>
        (
          await tx.query<{ id: string; v: unknown }>(
            "SELECT id, version_op AS v FROM pending_items WHERE state = 'open' AND type = 'awaiting_confirmation' ORDER BY id",
          )
        ).rows.map((x) => ({ id: x.id, ver: `iv_${x.id.slice(3)}.${Number(x.v)}.0` })),
      );
      if (item === undefined) throw new Error(`no open awaiting item to confirm at #${o.op}`);
      await resolveOp(store, opsCtx(`step-${k}`, `${now}T04:00:00.000Z`), {
        id: item.id,
        item_ver: item.ver,
        decision: "confirm",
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
    const cancelled: { id: string; seq: number }[] = [];
    await f.after?.(store, anchor, [...done], async (d) => {
      const receipt = await cancelDeletion(store, anchor, deleteCtx(), {
        id: d.id,
        request: { content: JSON.stringify({ id: d.id, decision: "cancel" }) },
      });
      const seq = Number(String(receipt.item_ver).split(".")[1]);
      model.cancel(d.id);
      entries.push({ kind: "cancel", op: seq as never, id: d.id } as LogEntry);
      cancelled.push(d, { id: d.id, seq });
      const left = done.filter((x) => !cancelled.includes(x));
      await check(store, entries, model, left, [...done, ...cancelled]);
    });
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

  // f2 1 from 10-01 (#1); a revoke over 10-05..10-25 (#2); 3 in its hole over 10-08..10-15 (#3); a
  // revoke over 10-11..10-22 (#4), undone (#5). The undo writes existence back in two stretches:
  // there under #3, revoked after it, and only #3 says where they meet.
  const undoneOverFill: readonly Op[] = [
    sv(1, 0, "1", "2026-10-01"),
    { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-10-05", "2026-10-25") } as Op,
    sv(3, 2, "3", "2026-10-08", "2026-10-15"),
    { kind: "revoke", op: 4, event: 5, seen: 3, ...span("2026-10-11", "2026-10-22") } as Op,
    { kind: "undo", op: 5, event: 6, target: 4, seen: 4 } as Op,
  ];
  const FILL = "2026-10-15";
  it.each<{ deletions: number[][]; gaps: [string | null, string | null][] }>([
    // Without the write in the hole: revoked from #2's start to its end, in one stretch.
    {
      deletions: [[3]],
      gaps: [
        [null, "2026-10-01"],
        ["2026-10-05", "2026-10-25"],
      ],
    },
    {
      deletions: [[4]],
      gaps: [
        [null, "2026-10-01"],
        ["2026-10-05", "2026-10-08"],
        [FILL, "2026-10-25"],
      ],
    },
    { deletions: [[2]], gaps: [[null, "2026-10-01"]] },
    {
      deletions: [[3], [4]],
      gaps: [
        [null, "2026-10-01"],
        ["2026-10-05", "2026-10-25"],
      ],
    },
    {
      deletions: [[4], [3]],
      gaps: [
        [null, "2026-10-01"],
        ["2026-10-05", "2026-10-25"],
      ],
    },
    {
      deletions: [[3, 4]],
      gaps: [
        [null, "2026-10-01"],
        ["2026-10-05", "2026-10-25"],
      ],
    },
    { deletions: [[2], [3]], gaps: [[null, "2026-10-01"]] },
  ])(
    "an undo of a revoke over a write in an earlier one's hole, deletions of $deletions, then each withdrawn (state table)",
    async (c) => {
      const at = (store: PgliteTenantStore) => store.read((tx) => fromCells(tx, true, ["f2"]));
      const r = await runFixed({
        schema: STATE,
        ops: undoneOverFill,
        deletions: c.deletions,
        after: async (store, _anchor, done, cancel) => {
          expect((await at(store)).gaps.map((g) => [g.from, g.to])).toEqual(c.gaps);
          for (const d of done) await cancel(d);
          expect((await at(store)).gaps.map((g) => [g.from, g.to])).toEqual([
            [null, "2026-10-01"],
            ["2026-10-05", "2026-10-08"],
            [FILL, "2026-10-25"],
          ]);
        },
      });
      if (c.deletions.flat().includes(3))
        expect(
          await listOf(
            r,
            c.deletions.findIndex((d) => d.includes(3)),
          ),
        ).toEqual(expect.arrayContaining([expect.stringMatching(/^written \d+\/existence\/0$/)]));
    },
  );

  it("the source of a revoke's interval deleted: the revoke goes, the value is back (state table)", async () => {
    // 03-deletion «Interval parameters»: a revoke over an interval has its interval as its only content.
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
    // 03-deletion «Interval parameters»: the interval's source deleted, the write has no contribution on the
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

  it("an entity whose creating write is deleted, kept by a candidate a decision took: that write is its first creation, pending and carried out (state table)", async () => {
    // #1 gives 1 from 11-05, creating the entity; #2 revokes 11-01..11-07; #3 gives 2 there with
    // #1's version: a candidate on existence; #4 takes it. Deleting #1's source leaves the entity
    // over 11-01..11-07, from #3 alone, in effect through #4: #3 becomes its first creation
    // (03-deletion «First-creation mark (recomputed)»), and the entity is written to as one that
    // exists, before and after the deletion is carried out.
    const seen: Record<string, unknown> = {};
    await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-05"),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-01", "2026-11-07") } as Op,
        sv(3, 1, "2", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        {
          kind: "resolve",
          op: 4,
          event: 5,
          decision: "take_candidate",
          candidates: [32],
          take: 32,
          unit: "existence",
        } as unknown as Op,
      ],
      deletions: [[1]],
      after: async (store, anchor, done) => {
        const deletion = done[0] as { id: string; seq: number };
        const q = <T>(sql: string, args: unknown[] = []) =>
          store.read(async (tx) => (await tx.query(sql, args as never)).rows as T[]);
        const origin = async () =>
          (
            await q<{ origin_seq: unknown }>(
              "SELECT origin_seq FROM row_origins WHERE row_id = $1",
              [ENTITY],
            )
          ).map((x) => Number(x.origin_seq));
        let n = 0;
        /** A request's first op as answered: its receipt part, or the refusal's code and reason. */
        const send = async (op: Record<string, unknown>, keep: boolean) => {
          const key = `after-${++n}`;
          try {
            const receipt = await store.write(async (tx) => {
              const out = await writeInTx(tx, {
                actor: USER as never,
                task: key,
                now: "2026-11-10T08:00:00.000Z",
                windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
                visibility: { kind: "all" },
                params: {
                  sv: 1,
                  idempotency_key: key,
                  ops: [{ table: "entities", entity: ENTITY, ...op }],
                },
                reads: readBufferOf(store),
                newId: (kind) =>
                  kind === "item"
                    ? `pi_A${String(n).padStart(15, "0")}`
                    : `s_9${String(n).padStart(15, "0")}`,
              });
              if (!keep) throw Object.assign(new Error("rolled back"), { out });
              return out;
            });
            return { seq: Number(receipt.seq), op: receipt.ops?.[0] };
          } catch (e) {
            const x = e as {
              out?: Json;
              code?: string;
              detail?: { reason?: string };
              message?: string;
            };
            if (x.out !== undefined) return { op: x.out.ops?.[0] };
            return { refused: `${x.code} ${x.detail?.reason}`, message: x.message };
          }
        };
        const write = (keep: boolean) =>
          send(
            {
              intent: "update",
              ver: `v${deletion.seq}.0`,
              valid_from: "2026-09-01",
              valid_to: "2026-10-01",
              set: { b: "9" },
            },
            keep,
          );
        const shape = (x: Awaited<ReturnType<typeof send>>) =>
          "refused" in x
            ? x.refused
            : {
                created: x.op?.created_entity === true,
                b: (x.op?.fields?.b ?? []).map((y: { result: string }) => y.result),
              };
        // Pending.
        seen["recreated"] = (
          await q<{ body: string }>(
            "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'recreated/%' ORDER BY path",
            [deletion.seq],
          )
        ).map((x) => JSON.parse(x.body));
        seen["pendingOrigin"] = await origin();
        seen["pendingWrite"] = shape(await write(false));
        seen["pendingUndo30"] = shape(await send({ revert: { undo: 30 } }, false));
        // Carried out.
        await executeDeletion(store, anchor, {
          tenant: TENANT as never,
          id: deletion.id,
          now: NOW_DELETE,
        });
        seen["executedOrigin"] = await origin();
        const undo30 = await send({ revert: { undo: 30 } }, false);
        seen["executedUndo30"] = shape(undo30);
        // As the first creation (04-write-and-read: revoke instead), not as nothing to undo.
        seen["executedUndo30Says"] = "message" in undo30 ? undo30.message : undefined;
        const after = await write(true);
        seen["executedWrite"] = shape(after);
        seen["undoOfIt"] =
          "seq" in after && after.seq !== undefined
            ? // It erases the change points it recorded (05-time high impact ①): acknowledged, with the
              // version it read.
              shape(
                await send(
                  {
                    revert: { undo: after.seq },
                    ver: after.op?.ver,
                    acknowledge: ["overwrite"],
                  },
                  false,
                ),
              )
            : "not written";
      },
    });
    expect(seen).toEqual({
      recreated: [
        { event: 12, created: false },
        { event: 32, created: true },
      ],
      pendingOrigin: [32],
      pendingWrite: { created: false, b: ["applied"] },
      pendingUndo30: "invalid_argument pending_deletion_target",
      executedOrigin: [32],
      executedUndo30: "invalid_argument undo_target",
      executedUndo30Says: "the first creation cannot be undone; revoke it",
      executedWrite: { created: false, b: ["applied"] },
      undoOfIt: { created: false, b: ["applied"] },
    });
  });

  it("a candidate a decision took becomes the first creation, not another candidate of the same value (state table)", async () => {
    // As above, with a second candidate #5 of the same value; #6 takes #5. The take carries #3's
    // item too (03-data-model/01-objects, take_candidate: "the contributions of the other
    // candidates in the item with the same value are also value sources"), but #3 does not take
    // effect: #5, the one taken, becomes the first creation.
    const marks: unknown[] = [];
    await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-05"),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-01", "2026-11-07") } as Op,
        sv(3, 1, "2", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        sv(5, 1, "2", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        {
          kind: "resolve",
          op: 6,
          event: 7,
          decision: "take_candidate",
          candidates: [32, 52],
          take: 52,
          unit: "existence",
        } as unknown as Op,
      ],
      deletions: [[1]],
      after: async (store, _anchor, done) => {
        marks.push(
          await store.read(async (tx) => ({
            recreated: (
              await tx.query<{ body: string }>(
                "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'recreated/%' ORDER BY path",
                [done[0]?.seq as number],
              )
            ).rows.map((x) => JSON.parse(x.body)),
            origin: (
              await tx.query<{ origin_seq: unknown }>(
                "SELECT origin_seq FROM row_origins WHERE row_id = $1",
                [ENTITY],
              )
            ).rows.map((x) => Number(x.origin_seq)),
          })),
        );
      },
    });
    expect(marks).toEqual([
      {
        recreated: [
          { event: 12, created: false },
          { event: 52, created: true },
        ],
        origin: [52],
      },
    ]);
  });

  it("a write a confirmation put in effect becomes the first creation (state table)", async () => {
    // #1 creates the entity from 10-01; #2 changes f2 from 11-01; #3 writes from 10-01 with #2's
    // version, erasing the change point at 11-01: high impact, awaiting; #4 confirms it. With the
    // sources of #1 and #2 deleted, #3 is left giving f2, in effect through the confirmation.
    const marks: unknown[] = [];
    await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        sv(2, 1, "2", "2026-11-01"),
        sv(3, 2, "3", "2026-10-01", undefined, { acknowledge: undefined } as Partial<Op>),
        { kind: "confirm", op: 4, event: 5, target: 32 } as unknown as Op,
      ],
      deletions: [[1, 2]],
      after: async (store, _anchor, done) => {
        marks.push(
          await store.read(async (tx) => ({
            recreated: (
              await tx.query<{ body: string }>(
                "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'recreated/%' ORDER BY path",
                [done[0]?.seq as number],
              )
            ).rows.map((x) => JSON.parse(x.body)),
            origin: (
              await tx.query<{ origin_seq: unknown }>(
                "SELECT origin_seq FROM row_origins WHERE row_id = $1",
                [ENTITY],
              )
            ).rows.map((x) => Number(x.origin_seq)),
          })),
        );
      },
    });
    expect(marks).toEqual([
      {
        recreated: [
          { event: 12, created: false },
          { event: 32, created: true },
        ],
        origin: [32],
      },
    ]);
  });

  it("an undone confirmation brings a revoke back under a taken candidate: the deletion applies, the revoke's gap kept (state table)", async () => {
    // 1 from 11-01 (#1); a revoke over 11-03..11-05 (#2); 5 over 11-01..11-07 with #2's version,
    // acknowledged (#3), filling the revoke's gap; #2 undone with its later writes (#4, awaiting);
    // 3 over 11-01..11-07 with #2's version (#5, a candidate); #4 confirmed (#6); #5 taken (#7); the
    // confirmation undone (#8), its write-back giving existence back over 11-03..11-05 as it was
    // before #6. Deleting #3's source: before #6 the gap is no longer filled, so the replay restates
    // #8's write-back as a revoke (no `restored`), and the revoke's gap is kept, as the reference
    // evaluator gives it. Apply reads the restatement's content, not the write-back's own block.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-01"),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-03", "2026-11-05") } as Op,
        sv(3, 2, "5", "2026-11-01", "2026-11-07"),
        {
          kind: "undo",
          op: 4,
          event: 5,
          target: 2,
          includeLater: true,
          acknowledge: ["overwrite"],
        } as unknown as Op,
        sv(5, 2, "3", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        { kind: "confirm", op: 6, event: 7, target: 42 } as unknown as Op,
        {
          kind: "resolve",
          op: 7,
          event: 8,
          decision: "take_candidate",
          candidates: [52],
          take: 52,
          unit: "f2",
        } as unknown as Op,
        { kind: "undo", op: 8, event: 9, target: 6, includeLater: false } as unknown as Op,
      ],
      deletions: [[3]],
    });
    const cells = await r.store.read((tx) => fromCells(tx, true, ["f2"]));
    expect(cells.gaps).toEqual([
      { from: null, to: "2026-11-01" },
      { from: "2026-11-03", to: "2026-11-05" },
    ]);
  });

  it("an earlier deletion turned a write-back into a revoke, a later one leaves it as it is: the later deletion applies, the revoke kept (state table)", async () => {
    // The history of the case above, then f3 = x over 11-06..11-07 with the current version (#9).
    // Deleting #3's source restates #8's write-back as a revoke; deleting #9's source then touches
    // the entity (its f3) and does not restate that write-back: applying it reads the write-back as
    // the earlier restatement left it, a revoke, not as written.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-01"),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-03", "2026-11-05") } as Op,
        sv(3, 2, "5", "2026-11-01", "2026-11-07"),
        {
          kind: "undo",
          op: 4,
          event: 5,
          target: 2,
          includeLater: true,
          acknowledge: ["overwrite"],
        } as unknown as Op,
        sv(5, 2, "3", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        { kind: "confirm", op: 6, event: 7, target: 42 } as unknown as Op,
        {
          kind: "resolve",
          op: 7,
          event: 8,
          decision: "take_candidate",
          candidates: [52],
          take: 52,
          unit: "f2",
        } as unknown as Op,
        { kind: "undo", op: 8, event: 9, target: 6, includeLater: false } as unknown as Op,
        {
          kind: "write",
          op: 9,
          event: 10,
          seen: 8,
          ...span("2026-11-06", "2026-11-07"),
          fields: { f3: { value: "x", sources: ["S9"] } },
          acknowledge: ["overwrite"],
        } as unknown as Op,
      ],
      deletions: [[3], [9]],
    });
    // The later deletion leaves #8's write-back (event 82) as the earlier one restated it.
    const second = r.done[1]?.seq as number;
    const restated = await r.store.read(async (tx) =>
      (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'restated/%'",
          [second],
        )
      ).rows.map((x) => JSON.parse(x.body) as { event: number; existence?: number }),
    );
    expect(restated.some((x) => x.event === 82 && x.existence !== undefined)).toBe(false);
    const cells = await r.store.read((tx) => fromCells(tx, true, ["f2"]));
    expect(cells.gaps).toEqual([
      { from: null, to: "2026-11-01" },
      { from: "2026-11-03", to: "2026-11-05" },
    ]);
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

  it("in the grace period, a write over the awaiting item a deletion opened: applied on the state it leaves, refreshing the item", async () => {
    // #10 5000 from 10-01; #20 4000 over 11-10..11-20; #30 3000 over 09-01..12-01 without
    // acknowledging, a candidate against #20. Deleting #20's source supersedes that conflict item
    // and leaves #30 awaiting in an item the deletion opens. A write of 2000 over 11-12..11-14 at the current version, while the deletion is
    // pending, is judged on the state it leaves (03-deletion «Cancelling a deletion and the grace
    // period»): applied, refreshing the awaiting item it overwrites (`target_overwritten`), the
    // item still open.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "5000", "2026-10-01"),
        sv(2, 1, "4000", "2026-11-10", "2026-11-20"),
        sv(3, 1, "3000", "2026-09-01", "2026-12-01", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[2]],
    });
    const opened = await r.store.read(
      async (tx) =>
        (
          await tx.query<{ id: string; type: string; state: string }>(
            "SELECT id, type, state FROM pending_items WHERE state = 'open' ORDER BY id",
          )
        ).rows,
    );
    expect(opened.map((x) => [x.type, x.state])).toEqual([["awaiting_confirmation", "open"]]);
    const current = await r.store.read(async (tx) =>
      Number(
        (
          await tx.query<{ v: unknown }>(
            "SELECT max(rec_from) AS v FROM t_t2_v1__ver WHERE row_id = $1",
            [ENTITY],
          )
        ).rows[0]?.v,
      ),
    );
    const at = (await r.store.read(readTail))?.seq ?? 0;
    const out = (await r.store.write((tx) =>
      writeInTx(tx, {
        actor: USER as never,
        task: "grace",
        now: "2026-11-10T08:00:00.000Z",
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
        visibility: { kind: "all" },
        params: {
          sv: 1,
          idempotency_key: "grace-over-item",
          ops: [
            {
              intent: "update",
              table: "entities",
              entity: ENTITY,
              ver: `v${current}.0`,
              valid_from: "2026-11-12",
              valid_to: "2026-11-14",
              set: { b: "2000" },
            },
          ],
        } as never,
        reads: readBufferOf(r.store),
        newId: (kind) => (kind === "item" ? "pi_GRACE0000000001" : "s_9000000000000001"),
      }),
    )) as unknown as { ops: { fields: Record<string, { result: string }[]> }[] };
    expect(out.ops[0]?.fields["b"]?.map((x) => x.result)).toEqual(["applied"]);
    const after = await r.store.read(async (tx) => ({
      refreshed: (
        await tx.query<{ body: string }>(
          `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
           WHERE e.type = 'item.refreshed' AND e.seq > $1`,
          [at],
        )
      ).rows.map((x) => JSON.parse(x.body) as { item: string; cause: string }),
      items: (
        await tx.query<{ id: string; state: string }>(
          "SELECT id, state FROM pending_items WHERE state = 'open' ORDER BY id",
        )
      ).rows,
    }));
    expect({
      refreshed: after.refreshed.map((x) => [x.item, x.cause]),
      items: after.items.map((x) => [x.id, x.state]),
    }).toEqual({
      refreshed: [[opened[0]?.id, "target_overwritten"]],
      items: [[opened[0]?.id, "open"]],
    });
  });

  it("in the grace period, on the row the deletion affects: no decision, no undo; a write judged as usual", async () => {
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
    const unknown = new Set<string>();
    await compareOn(STATE, unknown)(r.store, r.entries, r.model, r.done);
    expect([...unknown]).toEqual([]);
    // A write outside the item at the current version: judged on the state the deletion leaves,
    // applied (as the reference evaluator has it), the item still open.
    const at = (await r.store.read(readTail))?.seq ?? 0;
    const out = (await send({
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
    })) as unknown as { ops: { fields: Record<string, { result: string }[]> }[] };
    expect(out.ops[0]?.fields["b"]?.map((x) => x.result)).toEqual(["applied"]);
    expect((await r.store.read(readTail))?.seq).toBeGreaterThan(at);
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

  /** The days checks of the property (`changesDaysInAsOf`) on a fixed history, after its deletions. */
  const daysCheck = async (r: Awaited<ReturnType<typeof runFixed>>) => {
    const counts = {
      daysChecked: 0,
      giverDays: 0,
      endsLeftOut: 0,
      asOfEndsChecked: 0,
      nothingLeftChecked: 0,
      itemDays: 0,
    };
    await changesDaysInAsOf(r.store, counts);
    expect(counts.daysChecked).toBeGreaterThan(0);
    expect(counts.asOfEndsChecked).toBeGreaterThan(0);
  };

  it("the days check: a field item under a whole-entity revoke does not outvote the cells just before it (state table)", async () => {
    // X from 11-05 (kept); A from 11-05 over it (#2); the whole entity revoked (#3); A deleted. The
    // revoke's start goes with A's cells just before it, A's contribution taken away: no kept giver
    // gives 11-05 there, though X (in effect, superseded) has the same start; the items under the
    // revoke are looked at only where nothing else gives the day (interval-ends-changes.test.ts,
    // "the fallback does not outvote the cells just before a revoke").
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "5", "2026-11-05"),
        sv(2, 1, "6", "2026-11-05"),
        { kind: "revoke", op: 3, event: 4, seen: 2 } as Op,
      ],
      deletions: [[2]],
    });
    expect(await giverStates(r.store, [30, 29], "all", "2026-11-05")).toBe(false);
    await daysCheck(r);
  });

  it("the days check: an end cut by existence an adopted candidate restored (state table)", async () => {
    // Seed 224419035 (path 32:0:0:0:0:0:0:0:0:0:0:2:1:2:2:2:2:2:2:2:3:2:9:11:3:3:3:1:7:2:4:5:5:5:5:5:5):
    // an insert from 11-05 (#1); a revoke 11-03..11-09 (#2); a write 11-01..11-07 seen at #1, a
    // candidate (#3); its candidate taken on existence (#4); #1 deleted. The deletion's existence
    // entry gives 11-07 (the start of the revoke's stretch): the revoke cell from 11-07 is cut there by the existence #4 restored,
    // whose interval is kept (03-deletion «Version table», "an end cut by existence a later write-back
    // restored goes with that write-back's interval"). In the property's sample `as_of` gave it at
    // neither operation; here it does, so the giver is asked directly as well. The f2 cell #4
    // adopted states 11-07 too, and the check accepts the day by that cell (`cellGiving`); the case
    // below has existence a write-back restored as the only giver.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-05", undefined, {
          fields: { f2: { value: "1", sources: ["S1"] }, f3: { value: "a", sources: ["S1"] } },
        } as Partial<Op>),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-03", "2026-11-09") } as Op,
        sv(3, 1, "2", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        {
          kind: "resolve",
          op: 4,
          event: 5,
          decision: "take_candidate",
          candidates: [32],
          take: 32,
          unit: "existence",
        } as unknown as Op,
      ],
      deletions: [[1]],
    });
    const at = r.done[0]?.seq as number;
    const ch: Json = await history(r.store, READ_CTX(), {
      table: "entities",
      mode: "changes",
      since: 0,
    } as never);
    const entry = (ch.changes as Json[]).find((e) => e.seq === at && e.target?.entity === ENTITY);
    expect(daysUnder(entry?.fields?.["*"], ["valid_from", "valid_to"])).toContain("2026-11-07");
    expect(await giverStates(r.store, [at, at - 1], "all", "2026-11-07")).toBe(true);
    await daysCheck(r);
  });

  it("the days check: an end cut by existence a write-back restored, no cell giving it (state table)", async () => {
    // An insert from 11-05 (#1); a revoke 11-03..11-09 (#2); a write 11-01..11-07 seen at #1, a
    // candidate (#3); the item resolved by taking the previous (#4): existence written back up to
    // 11-07, the fields #1's, running on into the revoke's cell from 11-07; an unrelated write
    // (#5) deleted. At #4 `as_of` gives 11-07: no field's cell has an end there, the revoke's cell
    // from 11-07 does not state it, and just before the revoke nothing ends there; only the
    // written-back existence does, which has no cell (03-deletion «Version table», "an end cut by
    // existence a later write-back restored goes with that write-back's interval"). Its block is
    // listed by no deletion: given, and the check accepts it only through `restoredGiving`.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-05", undefined, {
          fields: { f2: { value: "1", sources: ["S1"] }, f3: { value: "a", sources: ["S1"] } },
        } as Partial<Op>),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-03", "2026-11-09") } as Op,
        sv(3, 1, "2", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        {
          kind: "resolve",
          op: 4,
          event: 5,
          decision: "take_previous",
          candidates: [32],
          unit: "existence",
        } as unknown as Op,
        sv(5, 4, "9", "2026-12-01", "2026-12-05"),
      ],
      deletions: [[5]],
    });
    const at: Json = await history(r.store, READ_CTX(), {
      table: "entities",
      entity: ENTITY,
      mode: "as_of",
      as_of: 40,
    } as never);
    expect(daysUnder(at.rows, ["valid_to"])).toContain("2026-11-07");
    expect(await giverStates(r.store, [40], "all", "2026-11-07")).toBe(true);
    await daysCheck(r);
  });

  it("the days check: an end cut by existence a write-back restored, the gap beside it written over since (state table)", async () => {
    // An insert from 10-01 (#1); a revoke 11-01..11-07 (#2); a write 11-03..11-05 seen at #1, a
    // candidate (#3); the item resolved by taking the previous (#4): existence written back over
    // 11-03..11-05, #1's values there, the revoke's gap left on either side. A write of f2
    // 11-01..11-03 seen at #3 (#5); then f2 11-01..11-05 seen at #5 (#6), which writes
    // existence back over the gap 11-01..11-03 and leaves f3 there without a value. #1's words
    // deleted. At #6 `as_of` ends a stretch at 11-03, where f3 goes from no value to #1's: no
    // field's item has an end there, and the revoke's cell that had one was recorded over by #6.
    // Only the existence #4 wrote back gives it (03-deletion «Version table», "an end cut by existence a
    // later write-back restored goes with that write-back's interval"); its block is listed by no
    // deletion: given, and the check accepts it only through `restoredGiving` from the field's
    // cell cut there.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01", undefined, {
          fields: { f2: { value: "1", sources: ["S1"] }, f3: { value: "a", sources: ["S1"] } },
        } as Partial<Op>),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-01", "2026-11-07") } as Op,
        sv(3, 1, "2", "2026-11-03", "2026-11-05", {
          fields: { f2: { value: "2", sources: ["S3"] }, f3: { value: "b", sources: ["S3"] } },
          acknowledge: undefined,
        } as Partial<Op>),
        {
          kind: "resolve",
          op: 4,
          event: 5,
          decision: "take_previous",
          candidates: [32],
          unit: "existence",
        } as unknown as Op,
        sv(5, 3, "1", "2026-11-01", "2026-11-03"),
        sv(6, 5, "1", "2026-11-01", "2026-11-05"),
      ],
      deletions: [[1]],
    });
    const at: Json = await history(r.store, READ_CTX(), {
      table: "entities",
      entity: ENTITY,
      mode: "as_of",
      as_of: 60,
    } as never);
    expect(daysUnder(at.rows, ["valid_to"])).toContain("2026-11-03");
    expect(await giverStates(r.store, [60], "all", "2026-11-03")).toBe(true);
    await daysCheck(r);
  });
});
