// Read records (docs/zh-CN/spec/03-data-model/02-integrity-and-records.md «The read record: read_log»;
// 02-architecture.md §4 `audit`, §7 «Durability of read_log», §8 `read_log`, `read_log_rows`, `last_read`).
//
// A store with `recordReads` (the server mode) has each read written before it answers. Otherwise
// reads are recorded in a buffer in the process that holds the tenant's storage, one buffer per open
// store, and written to storage in a write transaction: before any write transaction, at each flush
// interval, and before the storage is closed. The caller (`ops`) opens the transaction; this module
// only writes what it is given.
//
// A read records versions, never values: what it read (slot and `sv`, table, rows or entities with
// the version read, or a table-level record), the structural fingerprint of its query, its business
// time condition, and the log position when read. It also says what it counts as having read for
// the fallback of `ver`, `sv` and item versions (04-contract §2): `last_read` keeps the latest of
// each per actor, task and target, the buffer's not yet written ones first.

import type {
  Instant,
  OpNumber,
  PrincipalId,
  Seq,
  SlotId,
  SourceId,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { canonicalize, type JcsValue } from "@fluxvita/saveslot-contract-core";
import { type ReadTx, sqlStateOf, type Tx } from "../store/ports.ts";
import {
  SEVERAL_SHAPE_OPERATIONS,
  severalShapeSlots,
  severalShapeWithout,
} from "../store/several-slots-shape.ts";
import { storeIdentity } from "./store-identity.ts";

/** A read's ID (01-objects «How identifiers are written»): `rd_` and 16 Crockford Base32 characters. */
export type ReadId = `rd_${string}`;
export const READ_ID = /^rd_[0-9A-HJKMNP-TV-Z]{16}$/;

export const READ_OPERATIONS = [
  "query",
  "sql",
  "history",
  "sources",
  "catalog",
  "pending",
  "deletion_preview",
] as const;
export type ReadOperation = (typeof READ_OPERATIONS)[number];

/** The business time a read asked about: a point, or a stretch with an open end as `null`. */
export type ReadValid = {
  readonly at?: string;
  readonly during?: readonly [string, string | null];
};

/** A version read: (operation number, restore count). */
export interface ReadVersion {
  readonly op: OpNumber;
  readonly restoreCount: number;
}

/** A row, entity or derived partition read, with the version read (none for a computed one). */
export interface ReadRow {
  readonly table: TableId;
  readonly target: string;
  readonly ver?: ReadVersion;
}

/** What a read counts as having read, for the fallback (04-contract §2 «What counts as having read»). */
export interface LastReadEntry {
  readonly kind: "ver" | "sv" | "item";
  /** Row or entity ID (`ver`), slot ID (`sv`), pending item ID (`item`). */
  readonly target: string;
  /** The operation number; for `sv` the schema version. */
  readonly op: number;
  /** The restore count; 0 for `sv`. */
  readonly restoreCount: number;
}

/**
 * The read origin (12-artifacts/03-evaluation «Read records and read origin»): the Artifact a read
 * was made for, given by the service; never by a caller. An object, so that a key added later does
 * not change the storage format.
 */
export interface ReadOrigin {
  readonly artifact: string;
  /** The revision; 0 for the trial run of a save that did not succeed. */
  readonly rev: number;
  /** The trial run at save time. */
  readonly trial?: true;
  /**
   * An evaluation by an account the Artifact is shared with (12-artifacts/06-sharing): the share it
   * was viewed by, and the viewer's ID with it. Recorded under the owner's user, who has not read
   * it: such a read counts for no fallback (`keepReads`, ../ops/flush-reads.ts).
   */
  readonly share?: string;
  readonly viewer?: string;
}

export interface ReadEntry {
  readonly read: ReadId;
  readonly actor: PrincipalId;
  readonly task: string | null;
  /** The entry's "now". */
  readonly at: Instant;
  /**
   * The position of the state it read: the latest operation number for a read of the current
   * state, the first page's for a later page, the record point for a read as of one.
   */
  readonly pos: Seq;
  readonly operation: ReadOperation;
  /** The self-check when a connection is issued (04-contract-types §8.3). */
  readonly selfcheck?: true;
  /** Read as of a record time (`history` `as_of`): its versions were not in effect then read. */
  readonly historical?: true;
  readonly slot?: SlotId;
  readonly sv?: number;
  readonly table?: TableId;
  /** Structural fingerprint: no caller values (04-write-and-read «What shape a read record keeps»). */
  readonly shape?: string;
  /** The business time condition: the only caller-given value kept. */
  /** The business time the read asked about (04-contract-types §8.3 `ReadRecord.valid`). */
  readonly valid?: ReadValid;
  /** A source read in full. */
  readonly source?: SourceId;
  /**
   * A derived table computed when read (02-integrity «Querying the reads a correction affects»): the version of its rule, and the
   * evaluation time its rows were computed at (`at`; not the entry's "now", which `at` keeps).
   */
  readonly ruleVersion?: number;
  readonly evaluatedAt?: Instant;
  /** A linked table read: the rows its provider gave (decision linked-tables §3 «Read record»). */
  readonly fetchedRows?: number;
  /** The read origin, for a read made for an Artifact. */
  readonly origin?: ReadOrigin;
  /** Rows read with their versions: one per entity on state tables. */
  readonly rows: readonly ReadRow[];
  /** Tables recorded at table level (read beyond the threshold): no rows. */
  readonly coarse: readonly TableId[];
  readonly lastRead: readonly LastReadEntry[];
}

export interface LastRead {
  readonly op: number;
  readonly restoreCount: number;
  readonly read: ReadId;
}

export interface LastReadQuery {
  readonly actor: PrincipalId;
  /** Only reads under the same task count; `null` only reads without a task (04-contract §2). */
  readonly task: string | null;
  readonly kind: LastReadEntry["kind"];
  readonly target: string;
}

/**
 * The most reads a buffer keeps unwritten. Reaching it, the reads kept are flushed at once
 * (`keepReads`, ../ops/flush-reads.ts), not left for the next flush interval; only when that flush
 * fails for a cause outside the records (a closed or unreachable store, which refuses writes too)
 * are the oldest dropped past it, so that memory stays bounded (02-architecture §7 «Durability of
 * read_log»: reads not yet written are lost with the process too).
 */
export const READ_BUFFER_MAX = 10_000;

/** Reads recorded and not yet written, in the order recorded. */
export class ReadBuffer {
  #entries: ReadEntry[] = [];
  #dropped = 0;

  /** Kept as given: past `READ_BUFFER_MAX` the caller flushes, then bounds (`bound`). */
  record(entry: ReadEntry): void {
    this.#entries.push(entry);
  }

  /** Past `READ_BUFFER_MAX`, the oldest dropped; logged by count, once a thousand. */
  bound(): void {
    const over = this.#entries.length - READ_BUFFER_MAX;
    if (over <= 0) return;
    this.#entries.splice(0, over);
    const before = this.#dropped;
    this.#dropped += over;
    if (Math.floor(before / 1000) !== Math.floor(this.#dropped / 1000) || before === 0) {
      console.error(
        `reads: the read buffer is full (${READ_BUFFER_MAX}); ${this.#dropped} oldest read(s) dropped unwritten`,
      );
    }
  }

  get size(): number {
    return this.#entries.length;
  }

  /** Takes every buffered read out of the buffer, to be written. */
  take(): ReadEntry[] {
    const out = this.#entries;
    this.#entries = [];
    return out;
  }

  /** Puts back reads whose writing failed, before those recorded since; then bounded (`bound`). */
  restore(taken: readonly ReadEntry[]): void {
    this.#entries = [...taken, ...this.#entries];
    this.bound();
  }

  /** The latest buffered read of the target, if any. */
  /** Of the buffered reads, the version of the latest position (restore count, then operation). */
  lastRead(q: LastReadQuery): LastRead | undefined {
    let found: LastRead | undefined;
    for (const e of this.#entries) {
      if (e.actor !== q.actor || e.task !== q.task) continue;
      for (const x of e.lastRead) {
        if (x.kind !== q.kind || x.target !== q.target) continue;
        const v = { op: x.op, restoreCount: x.restoreCount, read: e.read };
        // Of the same version, the later recorded.
        if (found === undefined || !later(found, v)) found = v;
      }
    }
    return found;
  }

  /** The buffered reads, in the order recorded. */
  entries(): readonly ReadEntry[] {
    return [...this.#entries];
  }

  /** A buffered read by its ID. */
  find(read: ReadId): ReadEntry | undefined {
    return this.#entries.find((e) => e.read === read);
  }
}

const buffers = new WeakMap<object, ReadBuffer>();

/** The read buffer of an open store (one per store object, for as long as it lives). */
export function readBufferOf(store: object): ReadBuffer {
  // Kept by the store's own identity: the same buffer through a proxy as without (./store-identity.ts).
  const at = storeIdentity(store);
  let b = buffers.get(at);
  if (b === undefined) {
    b = new ReadBuffer();
    buffers.set(at, b);
  }
  return b;
}

/** Rows per INSERT statement: 6 parameters each, well below PostgreSQL's 65,535. */
const ROWS_PER_INSERT = 1000;

/** Ordered by code unit, element by element: the order the versions last read are written in. */
const compareKeys = (a: readonly string[], b: readonly string[]): number => {
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as string;
    const y = b[i] as string;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
};

/**
 * The entries less what is of slots deleted whole since they were read (03-deletion «Deleting a whole
 * slot»): a record is written after its read's transaction, and the tombstone, which clears the
 * slot's records, may have been committed between the two. What is left is what the tombstone would
 * have left of the record written before it (`purgeReads`, ../apply/apply.ts): nothing of a read of
 * that slot alone; of one of other slots too, all but this slot's.
 *
 * The rows of the slots the entries name are locked first, in one order, until the record commits.
 * The tombstone takes its slot's row before it clears the records, so it waits for a record being
 * written and clears it, and a record waits for a tombstone being written and finds the slot
 * deleted. Every other write of a slot's row leaves its ID as it is, and neither waits for the other.
 *
 * A slot that is not there was deleted whole or, empty, removed: `deleted_slot_ids` tells which. The
 * records of a removed one are kept.
 */
async function withoutDeletedSlots(
  tx: Tx,
  entries: readonly ReadEntry[],
): Promise<readonly ReadEntry[]> {
  const named = new Set(entries.flatMap(slotsOf));
  if (named.size === 0) return entries;
  const there = await tx.query<{ id: string }>(
    "SELECT id FROM slots WHERE id = ANY($1) ORDER BY id FOR KEY SHARE",
    [[...named]] as never,
  );
  if (there.rows.length === named.size) return entries;
  const left = new Set(there.rows.map((x) => x.id));
  const gone = new Set(
    (
      await tx.query<{ slot_id: string }>(
        "SELECT slot_id FROM deleted_slot_ids WHERE slot_id = ANY($1)",
        [[...named].filter((s) => !left.has(s))] as never,
      )
    ).rows.map((x) => x.slot_id),
  );
  const tables = new Set(
    (await tx.query<{ table_id: string }>("SELECT DISTINCT table_id FROM catalog")).rows.map(
      (x) => x.table_id,
    ),
  );
  return entries.flatMap((e): ReadEntry[] => {
    if (e.slot !== undefined) return gone.has(e.slot) ? [] : [e];
    if (!slotsOf(e).some((s) => gone.has(s))) return [e];
    const shape =
      !SEVERAL_SHAPE_OPERATIONS.includes(e.operation) || e.shape === undefined
        ? undefined
        : severalShapeWithout(
            e.shape,
            (s) => gone.has(s),
            (t) => !tables.has(t),
          );
    if (shape === "whole") return [];
    return [
      {
        ...e,
        ...(shape === undefined ? {} : { shape: shape.shape }),
        rows: e.rows.filter((r) => tables.has(r.table)),
        coarse: e.coarse.filter((t) => tables.has(t)),
        lastRead: e.lastRead.filter((x) => x.kind !== "sv" || !gone.has(x.target)),
      },
    ];
  });
}

/**
 * The slots a record names: its own, those whose `sv` it read, those its shape lists
 * (../store/several-slots-shape.ts). A record of several slots that holds rows or tables is a `sql`
 * read's, which has the `sv` of each; one that holds an item's or a row's version last read has its
 * slot.
 */
function slotsOf(e: ReadEntry): string[] {
  return [
    ...(e.slot === undefined ? [] : [e.slot]),
    ...e.lastRead.filter((x) => x.kind === "sv").map((x) => x.target),
    ...(e.slot === undefined &&
    SEVERAL_SHAPE_OPERATIONS.includes(e.operation) &&
    e.shape !== undefined
      ? (severalShapeSlots(e.shape)?.slots ?? [])
      : []),
  ];
}

/**
 * Writes reads into `read_log` and `read_log_rows`, in the order given, then their versions last
 * read into `last_read`, in the order of their keys; nothing of a slot deleted whole since
 * (`withoutDeletedSlots`).
 */
export async function writeReads(tx: Tx, made: readonly ReadEntry[]): Promise<void> {
  if (made.length === 0) return;
  const entries = await withoutDeletedSlots(tx, made);
  for (const e of entries) {
    await tx.query(
      `INSERT INTO read_log (read_id, actor, task, at, pos, operation, selfcheck, historical,
         slot_id, sv, table_id, shape, valid, source_id, rule_version, evaluated_at, fetched_rows,
         origin)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
         $18::jsonb)`,
      [
        e.read,
        e.actor,
        e.task,
        e.at,
        e.pos,
        e.operation,
        e.selfcheck === true,
        e.historical === true,
        e.slot ?? null,
        e.sv ?? null,
        e.table ?? null,
        e.shape ?? null,
        e.valid === undefined ? null : canonicalize(e.valid),
        e.source ?? null,
        e.ruleVersion ?? null,
        e.evaluatedAt ?? null,
        e.fetchedRows ?? null,
        e.origin === undefined ? null : canonicalize({ ...e.origin } as Record<string, JcsValue>),
      ],
    );
    const rows: [TableId, string | null, ReadVersion | undefined][] = [
      ...e.rows.map((r): [TableId, string | null, ReadVersion | undefined] => [
        r.table,
        r.target,
        r.ver,
      ]),
      ...e.coarse.map((t): [TableId, string | null, ReadVersion | undefined] => [
        t,
        null,
        undefined,
      ]),
    ];
    for (let from = 0; from < rows.length; from += ROWS_PER_INSERT) {
      const chunk = rows.slice(from, from + ROWS_PER_INSERT);
      const params: (string | number | null)[] = [];
      const values = chunk.map(([table, target, ver], i) => {
        params.push(e.read, from + i, table, target, ver?.op ?? null, ver?.restoreCount ?? null);
        const b = i * 6;
        return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6})`;
      });
      await tx.query(
        `INSERT INTO read_log_rows (read_id, k, table_id, target, ver_op, ver_restore_count)
         VALUES ${values.join(", ")}`,
        params,
      );
    }
  }
  // The versions last read, many rows to a statement: each statement is a round trip to the database.
  // Several of one key (a target twice in a read, two reads of a row) are one row, as a statement may
  // take a key only once: the one of the latest position, of equal ones the last given, which is what
  // writing them in turn leaves.
  const latest = new Map<string, { key: string[]; e: ReadEntry; x: LastReadEntry }>();
  for (const e of entries) {
    for (const x of e.lastRead) {
      const key = [e.actor, e.task ?? "", x.kind, x.target];
      const id = JSON.stringify(key);
      const was = latest.get(id)?.x;
      if (
        was === undefined ||
        x.restoreCount > was.restoreCount ||
        (x.restoreCount === was.restoreCount && x.op >= was.op)
      )
        latest.set(id, { key, e, x });
    }
  }
  // In one order whatever the reads' (actor, task, kind, target), which a statement keeps: two
  // connections recording reads of the same rows lock them in the same order, never in opposite
  // ones (a deadlock). Only forward: reads recorded by several processes may come in an order not
  // theirs, so the version last read is the one of the latest position (the restore count, then the
  // operation), not of the latest record (02-architecture §7 «Durability of read_log»).
  const last = [...latest.values()].sort((a, b) => compareKeys(a.key, b.key));
  for (let from = 0; from < last.length; from += ROWS_PER_INSERT) {
    const params: (string | number)[] = [];
    const values = last.slice(from, from + ROWS_PER_INSERT).map(({ e, x }, i) => {
      params.push(e.actor, e.task ?? "", x.target, x.kind, x.op, x.restoreCount, e.read);
      const b = i * 7;
      return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7})`;
    });
    await tx.query(
      `INSERT INTO last_read (actor, task, target, kind, op, restore_count, read_id)
       VALUES ${values.join(", ")}
       ON CONFLICT (actor, task, target, kind)
       DO UPDATE SET op = EXCLUDED.op, restore_count = EXCLUDED.restore_count,
         read_id = EXCLUDED.read_id
       WHERE (last_read.restore_count, last_read.op) <= (EXCLUDED.restore_count, EXCLUDED.op)`,
      params,
    );
  }
}

/**
 * Writes every buffered read in the caller's write transaction and returns them. If the
 * transaction does not commit, the caller puts them back with `buffer.restore(taken)`.
 *
 * A read already in `read_log` is not written again: a flush whose COMMIT went through but was
 * answered with an error puts its reads back, written all the same (02-architecture §7 «Durability
 * of read_log»). Written again, each would fail on its ID, and so would every later flush, and every
 * write after one.
 */
export async function flushBuffer(tx: Tx, buffer: ReadBuffer): Promise<ReadEntry[]> {
  const taken = buffer.take();
  try {
    await writeKeptReads(tx, taken);
  } catch (e) {
    buffer.restore(taken);
    throw e;
  }
  return taken;
}

/**
 * A refusal caused by the record itself: a data exception (SQLSTATE class 22, such as a character
 * the database cannot store) or an integrity violation (class 23). Retried, it would fail forever.
 */
export const refusedForTheRecord = (e: unknown): boolean => {
  const s = sqlStateOf(e);
  return s !== undefined && (s.startsWith("22") || s.startsWith("23"));
};

/** Writes `entries` in `tx`, but those `read_log` already has (`flushBuffer`, one at a time). */
export async function writeKeptReads(tx: Tx, entries: readonly ReadEntry[]): Promise<void> {
  const written = await writtenReads(tx, entries);
  await writeReads(tx, written.size === 0 ? entries : entries.filter((e) => !written.has(e.read)));
}

/**
 * Of the reads given, the IDs of those already in `read_log`. One stored with another actor or
 * position is not this read written before, but another with its ID: never expected (IDs are
 * random), and logged, the database's values left out; it is not written either.
 */
async function writtenReads(tx: Tx, entries: readonly ReadEntry[]): Promise<Set<string>> {
  const found = new Set<string>();
  if (entries.length === 0) return found;
  const r = await tx.query<{ read_id: string; actor: string; pos: number | bigint | string }>(
    "SELECT read_id, actor, pos FROM read_log WHERE read_id = ANY($1)",
    [entries.map((e) => e.read as string)] as never,
  );
  const byId = new Map(entries.map((e) => [e.read as string, e]));
  for (const row of r.rows) {
    found.add(row.read_id);
    const e = byId.get(row.read_id);
    if (e !== undefined && (row.actor !== e.actor || Number(row.pos) !== Number(e.pos))) {
      console.error(
        `reads: a buffered read's ID is stored for another read (another actor or position): ${row.read_id}; not written`,
      );
    }
  }
  return found;
}

/** Whether `a` is of a later position than `b`: its restore count, then its operation. */
const later = (a: LastRead, b: LastRead): boolean =>
  a.restoreCount !== b.restoreCount ? a.restoreCount > b.restoreCount : Number(a.op) > Number(b.op);

/**
 * The version the actor last read of the target: of the buffered and the stored, the one of the
 * latest position (02-architecture §7 «Durability of read_log»); of the same, the buffered.
 */
export async function lastRead(
  tx: ReadTx,
  buffer: ReadBuffer,
  q: LastReadQuery,
): Promise<LastRead | undefined> {
  const buffered = buffer.lastRead(q);
  const r = await tx.query<{ op: string | number; restore_count: number; read_id: string }>(
    `SELECT op, restore_count, read_id FROM last_read
     WHERE actor = $1 AND task = $2 AND kind = $3 AND target = $4`,
    [q.actor, q.task ?? "", q.kind, q.target],
  );
  const [row] = r.rows;
  const stored =
    row === undefined
      ? undefined
      : { op: Number(row.op), restoreCount: row.restore_count, read: row.read_id as ReadId };
  if (buffered === undefined) return stored;
  return stored !== undefined && later(stored, buffered) ? stored : buffered;
}
