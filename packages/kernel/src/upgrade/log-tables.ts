// The log's own tables in the step from format 5 to 6 (02-architecture §8 «Format versions, export, import and restore»
// «The log's tables in the 5 → 6 step», «Requirements for the upgrade mechanism»; docs/zh-CN/process/decisions/
// log-tables-in-an-upgrade.md §1, §2, §5): `events` and `content` are copied into `log_events` and
// `log_content`, whose hash and checksum are 32 bytes beside a nullable column for any other text,
// and the step proves, in its own transaction, that nothing the log says changed. The old tables
// are dropped at the end of the step, in both modes (0.4.0 stops every process to upgrade,
// §8 «The upgrade mechanism» «Steps only add»).
//
// Everything this step reads and writes the log with is its own and frozen here, not the kernel's
// normal path (decision §2.2): the format 5 readers of the old tables, the format 6 DDL and readers
// of the new ones, the feed into `verify`, and the reader filtered by `pending_blocks`. A later
// version runs this step on a store of format 5 all the same, while its normal path reads a later
// format. What it shares with the normal path is above the rows: the digest's tuples and the
// checks of `verify` (../log/verify.ts `LogVerifier`).
//
// The proof:
// 1. a digest per event, over the old and the new tables read as stored (not through any filter of
//    the blocks: a block a pending deletion lists is read as present), streamed in `seq` order over
//    the union of both sides' `seq`s (a `seq` with blocks and no event row counts), compared one by
//    one, the first difference failing the step;
// 2. the whole `verify` of each side, fed in the same pass, the two results equal: every mismatch
//    the store had is carried over as it was, none required to be absent;
// 3. every row of `pending_blocks`, read through the filtered reader on the new table, unreadable.
// Any difference: an `UpgradeStepError` with its class and `seq` (no value, no SQLSTATE), the step
// rolled back, the store of format 5.

import { canonicalize, type JcsValue } from "@fluxvita/saveslot-contract-core";
import { sha256Hex } from "../log/encode.ts";
import {
  LogVerifier,
  type LogVerifyResult,
  type StoredBlockRow,
  type StoredEventRow,
} from "../log/verify.ts";
import { UpgradeStepError, type UpgradeTx } from "../store/upgrade.ts";

/**
 * What the proof found different (02-architecture §8 «Failure»): an event's header bytes or its row
 * (`header`), its stored hash (`header_hash`), an index column (`index_columns`), a block there on
 * one side only (`block_presence`), a block's state, tombstone or key (`block_state`), its value
 * (`value`), its checksum (`checksum`), the two `verify` results (`verify`), a block a pending
 * deletion lists readable on the new table (`pending_readable`).
 */
export type LogProofClass =
  | "header"
  | "header_hash"
  | "index_columns"
  | "block_presence"
  | "block_state"
  | "value"
  | "checksum"
  | "verify"
  | "pending_readable";

/**
 * A fault the step makes in the new tables after copying them, before the proof, or in its
 * filtered reader: what a defect of the copy or of the new readers would do. Tests only (the
 * backends' `formatUpgrade` option, `upgradeStepOf`); the kernel's own step has none.
 */
export type LogTablesFault =
  /** The block is not copied. */
  | { readonly kind: "drop_block"; readonly seq: number; readonly path: string }
  /** The block is copied as removed by `by`, its value and checksum gone. */
  | {
      readonly kind: "mark_removed";
      readonly seq: number;
      readonly path: string;
      readonly by: number;
    }
  /** One character of the event's header is changed. */
  | { readonly kind: "alter_header"; readonly seq: number }
  /** The event's `op` index column is moved to a wrong value. */
  | { readonly kind: "index_column"; readonly seq: number }
  /** The block's value is changed, its checksum with it (the two agree). */
  | { readonly kind: "alter_value"; readonly seq: number; readonly path: string }
  /** The event's stored hash is `hash` (bytes when lowercase hex, else its text). */
  | { readonly kind: "header_hash"; readonly seq: number; readonly hash: string }
  /**
   * The block's stored checksum is `to` (bytes when lowercase hex, else its text), its value left:
   * other bytes, the same hex as upper-case text, or an upper-case text normalized to bytes.
   */
  | { readonly kind: "checksum"; readonly seq: number; readonly path: string; readonly to: string }
  /** A placeholder row copied as an empty block (`placeholder_of` left out). */
  | { readonly kind: "placeholder_as_empty"; readonly seq: number; readonly path: string }
  /** The filtered reader does not filter by `pending_blocks`. */
  | { readonly kind: "unfiltered_reader" };

// --- format 6's log tables, as this step builds them --------------------------------------------

const T = 'TEXT COLLATE "C"';

/** `log_events` without its secondary indexes (built after the copy). */
const CREATE_LOG_EVENTS = `CREATE TABLE log_events (
  seq BIGINT PRIMARY KEY CHECK (seq >= 1),
  header ${T} NOT NULL,             -- JCS text of the event header; authoritative
  header_hash BYTEA                 -- SHA-256 of the header bytes, when stored as 64 lowercase hex
    CHECK (octet_length(header_hash) = 32),
  header_hash_text ${T}             -- the stored hash text when it is not that
    CHECK (header_hash_text !~ '^[0-9a-f]{64}$'),
  -- Index columns, derived from the header; verify checks them against it.
  type ${T} NOT NULL,
  actor ${T} NOT NULL,
  at ${T} NOT NULL,
  op BIGINT NOT NULL,               -- operation number; equals seq for a head event
  slot ${T},
  -- Index columns derived from the metadata block "target".
  target_table ${T},
  target_row ${T},                  -- row or entity ID
  target_event BIGINT,              -- referenced event seq (origin_event, by_event)
  CHECK ((header_hash IS NULL) <> (header_hash_text IS NULL))
)`;

const LOG_EVENTS_INDEXES = [
  "CREATE INDEX log_events_op ON log_events (op)",
  "CREATE INDEX log_events_type ON log_events (type)",
  "CREATE INDEX log_events_slot ON log_events (slot, seq)",
  "CREATE INDEX log_events_target_row ON log_events (target_table, target_row, seq)",
  "CREATE INDEX log_events_target_event ON log_events (target_event)",
] as const;

const CREATE_LOG_CONTENT = `CREATE TABLE log_content (
  seq BIGINT NOT NULL,
  path ${T} NOT NULL,
  body ${T},                        -- JCS text of the block; content for data blocks
  checksum BYTEA                    -- SHA-256 of the body bytes, when stored as 64 lowercase hex;
    CHECK (octet_length(checksum) = 32), -- content (computed from it)
  checksum_text ${T}                -- the stored checksum text when it is not that; content
    CHECK (checksum_text !~ '^[0-9a-f]{64}$'),
  removed_by BIGINT,                -- seq of the tombstone that cleared the block
  key_id ${T},                      -- reserved for encryption
  placeholder_of BIGINT,            -- staging storage of an import only: pending-deletion placeholder
  PRIMARY KEY (seq, path),
  CHECK (checksum IS NULL OR checksum_text IS NULL),
  CHECK ((body IS NULL) = (checksum IS NULL AND checksum_text IS NULL)),
  CHECK (removed_by IS NULL OR body IS NULL),
  CHECK (placeholder_of IS NULL OR (body IS NULL AND removed_by IS NULL))
)`;

/**
 * Format 6's DDL of the log's two tables as this step makes it, statement by statement, for the
 * check that it is what a new store of format 6 is made with (format-v1.ts `KERNEL_TABLES`).
 */
export const LOG_TABLES_DDL = {
  log_events: [CREATE_LOG_EVENTS, ...LOG_EVENTS_INDEXES],
  log_content: [CREATE_LOG_CONTENT],
} as const;

/** A text stored as bytes: 64 lowercase hex characters; any other is kept as it is. */
const HEX = `'^[0-9a-f]{64}$'`;
const asBytes = (c: string) => `CASE WHEN ${c} ~ ${HEX} THEN decode(${c}, 'hex') END`;
const asText = (c: string) => `CASE WHEN ${c} ~ ${HEX} THEN NULL ELSE ${c} END`;

/** The copy: every column as stored, index columns not recomputed, hash texts not normalized. */
const COPY_EVENTS = `INSERT INTO log_events (seq, header, header_hash, header_hash_text, type, actor,
    at, op, slot, target_table, target_row, target_event)
  SELECT seq, header, ${asBytes("header_hash")}, ${asText("header_hash")}, type, actor, at, op,
    slot, target_table, target_row, target_event
  FROM events ORDER BY seq`;

const COPY_CONTENT = `INSERT INTO log_content (seq, path, body, checksum, checksum_text, removed_by,
    key_id, placeholder_of)
  SELECT seq, path, body, ${asBytes("checksum")}, ${asText("checksum")}, removed_by, key_id,
    placeholder_of
  FROM content ORDER BY seq, path`;

// --- the step's readers -------------------------------------------------------------------------

/** An event row as both readers give it: the hash as its text. */
interface EventRow {
  readonly seq: unknown;
  readonly header: string;
  readonly header_hash: string;
  readonly type: string;
  readonly actor: string;
  readonly at: string;
  readonly op: unknown;
  readonly slot: string | null;
  readonly target_table: string | null;
  readonly target_row: string | null;
  readonly target_event: unknown;
}

/** A block row as both readers give it: the checksum as its text. */
interface BlockRow {
  readonly seq: unknown;
  readonly path: string;
  readonly body: string | null;
  readonly checksum: string | null;
  readonly removed_by: unknown;
  readonly key_id: string | null;
  readonly placeholder_of: unknown;
}

/** One side's reader: its events and its blocks, each in `seq` order (blocks by path within). */
interface SideReader {
  readonly events: string;
  readonly blocks: string;
}

const EVENT_COLUMNS = "type, actor, at, op, slot, target_table, target_row, target_event";

/** Format 5's tables as stored: the hash and checksum are text columns, read as text. */
const FORMAT_5: SideReader = {
  events: `SELECT seq, header, header_hash, ${EVENT_COLUMNS} FROM events ORDER BY seq`,
  blocks: `SELECT seq, path, body, checksum, removed_by, key_id, placeholder_of
    FROM content ORDER BY seq, path`,
};

/** Format 6's tables as stored: the bytes in lowercase hex, else the text column. */
const FORMAT_6: SideReader = {
  events: `SELECT seq, header, COALESCE(header_hash_text, encode(header_hash, 'hex')) AS header_hash,
    ${EVENT_COLUMNS} FROM log_events ORDER BY seq`,
  blocks: `SELECT seq, path, body, COALESCE(checksum_text, encode(checksum, 'hex')) AS checksum,
    removed_by, key_id, placeholder_of FROM log_content ORDER BY seq, path`,
};

/**
 * `log_content` read through `pending_blocks` (a block a pending deletion lists has no body), as
 * the kernel's lowest block reader of the version that wrote this step does it
 * (../store/readable-content.ts `READABLE_CONTENT`): this step's own copy. Without that reader's
 * branch for a slot a whole-slot deletion froze: a store of format 5 has no frozen slot (0.3 has no
 * such deletion, and `slots.frozen_by` comes with a later part of this step), so the branch is
 * never taken there, and reads a column this step has not made yet.
 */
export const FILTERED_LOG_CONTENT = `(SELECT rc.seq, rc.path, rc.removed_by, pb.deletion AS pending_by,
     CASE WHEN pb.deletion IS NULL THEN rc.body END AS body, (rc.body IS NOT NULL) AS held
   FROM log_content rc LEFT JOIN LATERAL (SELECT (SELECT min(p.deletion_seq) FROM pending_blocks p WHERE p.seq = rc.seq AND p.path = rc.path) AS deletion) pb ON TRUE)`;

/** The fault `unfiltered_reader`'s reader: every held body readable. */
const UNFILTERED_LOG_CONTENT = `(SELECT rc.seq, rc.path, rc.removed_by, NULL::bigint AS pending_by,
     rc.body, (rc.body IS NOT NULL) AS held FROM log_content rc)`;

/** Rows a cursor fetches at a time: memory holds that many, not the log. */
const FETCH = 500;

/** A cursor of the step's transaction, read ahead `FETCH` rows at a time. */
class Cursor<R> {
  #buf: readonly R[] = [];
  #i = 0;
  #done = false;
  private readonly tx: UpgradeTx;
  private readonly name: string;
  private constructor(tx: UpgradeTx, name: string) {
    this.tx = tx;
    this.name = name;
  }

  static async open<R>(tx: UpgradeTx, name: string, sql: string): Promise<Cursor<R>> {
    await tx.query(`DECLARE ${name} NO SCROLL CURSOR FOR ${sql}`);
    return new Cursor<R>(tx, name);
  }

  async peek(): Promise<R | undefined> {
    if (this.#i < this.#buf.length) return this.#buf[this.#i];
    if (this.#done) return undefined;
    const r = await this.tx.query<R & Record<string, unknown>>(
      `FETCH FORWARD ${FETCH} FROM ${this.name}`,
    );
    this.#buf = r.rows;
    this.#i = 0;
    if (r.rows.length < FETCH) this.#done = true;
    return this.#buf[0];
  }

  async next(): Promise<R | undefined> {
    const r = await this.peek();
    if (r !== undefined) this.#i++;
    return r;
  }

  async close(): Promise<void> {
    await this.tx.query(`CLOSE ${this.name}`);
  }
}

/** One event of one side: its row (none: a `seq` with blocks only) and its blocks. */
interface Group {
  readonly seq: number;
  readonly event: EventRow | undefined;
  readonly blocks: readonly BlockRow[];
}

/** One side read event by event, over its two cursors. */
class Side {
  private readonly events: Cursor<EventRow>;
  private readonly blocks: Cursor<BlockRow>;
  private constructor(events: Cursor<EventRow>, blocks: Cursor<BlockRow>) {
    this.events = events;
    this.blocks = blocks;
  }

  static async open(tx: UpgradeTx, name: string, r: SideReader): Promise<Side> {
    return new Side(
      await Cursor.open<EventRow>(tx, `upgrade_6_${name}_events`, r.events),
      await Cursor.open<BlockRow>(tx, `upgrade_6_${name}_blocks`, r.blocks),
    );
  }

  /** The `seq` of the next event, or undefined at the end. */
  async peek(): Promise<number | undefined> {
    const e = await this.events.peek();
    const b = await this.blocks.peek();
    if (e === undefined && b === undefined) return undefined;
    return Math.min(
      e === undefined ? Number.POSITIVE_INFINITY : Number(e.seq),
      b === undefined ? Number.POSITIVE_INFINITY : Number(b.seq),
    );
  }

  /** The event at `seq`: what this side has of it, maybe nothing. */
  async take(seq: number): Promise<Group> {
    const e = await this.events.peek();
    const event = e !== undefined && Number(e.seq) === seq ? await this.events.next() : undefined;
    const blocks: BlockRow[] = [];
    for (;;) {
      const b = await this.blocks.peek();
      if (b === undefined || Number(b.seq) !== seq) break;
      blocks.push((await this.blocks.next()) as BlockRow);
    }
    return { seq, event, blocks };
  }

  async close(): Promise<void> {
    await this.events.close();
    await this.blocks.close();
  }
}

// --- the digest -----------------------------------------------------------------------------------

const nOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** The index columns of an event row, in format v1's fixed order, as stored. */
const indexColumns = (e: EventRow): JcsValue[] => [
  e.type,
  e.actor,
  e.at,
  Number(e.op),
  e.slot,
  e.target_table,
  e.target_row,
  nOrNull(e.target_event),
];

/** A block's state as stored (a pending deletion's listing is elsewhere and not read here). */
const stateOf = (b: BlockRow): string =>
  b.removed_by !== null
    ? "removed"
    : b.placeholder_of !== null
      ? "placeholder"
      : b.body !== null
        ? "present"
        : "empty";

/** The SHA-256 of a block's stored value, or null without one. */
const valueHash = (b: BlockRow): string | null => (b.body === null ? null : sha256Hex(b.body));

/**
 * An event's digest: one tuple for its row, `[seq, header, hash, …index columns]` (nulls when it
 * has none), then one for each block in path order, `[path, state, removed_by, key_id, checksum,
 * SHA-256 of the value]`; each written by JCS, joined by line feeds (09 §5.13's form), hashed.
 * Hashes and checksums are the texts export writes, never decoded or recomputed.
 */
function digest(g: Group): string {
  const e = g.event;
  const lines: JcsValue[] = [
    e === undefined
      ? [g.seq, null, null, null, null, null, null, null, null, null, null]
      : [g.seq, e.header, e.header_hash, ...indexColumns(e)],
    ...g.blocks.map((b): JcsValue[] => [
      b.path,
      stateOf(b),
      nOrNull(b.removed_by),
      b.key_id,
      b.checksum,
      valueHash(b),
    ]),
  ];
  return sha256Hex(lines.map((l) => canonicalize(l)).join("\n"));
}

/** What differs between two groups of one `seq` whose digests differ. */
function classify(a: Group, b: Group): LogProofClass {
  if ((a.event === undefined) !== (b.event === undefined) || a.event?.header !== b.event?.header)
    return "header";
  if (a.event?.header_hash !== b.event?.header_hash) return "header_hash";
  if (
    a.event !== undefined &&
    b.event !== undefined &&
    canonicalize(indexColumns(a.event)) !== canonicalize(indexColumns(b.event))
  )
    return "index_columns";
  const bm = new Map(b.blocks.map((x) => [x.path, x]));
  if (a.blocks.length !== b.blocks.length || a.blocks.some((x) => !bm.has(x.path)))
    return "block_presence";
  for (const x of a.blocks) {
    const y = bm.get(x.path) as BlockRow;
    if (
      stateOf(x) !== stateOf(y) ||
      nOrNull(x.removed_by) !== nOrNull(y.removed_by) ||
      x.key_id !== y.key_id ||
      nOrNull(x.placeholder_of) !== nOrNull(y.placeholder_of)
    )
      return "block_state";
    if (valueHash(x) !== valueHash(y)) return "value";
    if (x.checksum !== y.checksum) return "checksum";
  }
  // Same rows, same blocks, yet another digest: the paths' order. Not a difference of what the
  // log says, but the proof does not pass on what it cannot explain.
  return "block_presence";
}

// --- the feed into verify -------------------------------------------------------------------------

/**
 * `verify` of one side, fed event by event in the pass that takes the digest. A removed block is
 * checked against the tombstone listing it, which comes after it in the log: those wait for the
 * end (memory grows with the removed blocks, not with the log); every other block is checked as it
 * comes. The result is what `verify` gives over the same rows read as stored.
 */
class VerifyFeed {
  readonly #v = new LogVerifier();
  readonly #removed: StoredBlockRow[] = [];

  add(g: Group): void {
    const e = g.event;
    if (e !== undefined) {
      const body = (path: string) => g.blocks.find((b) => b.path === path)?.body ?? null;
      const row: StoredEventRow = {
        seq: g.seq,
        header: e.header,
        header_hash: e.header_hash,
        type: e.type,
        actor: e.actor,
        at: e.at,
        op: Number(e.op),
        slot: e.slot,
        target_table: e.target_table,
        target_row: e.target_row,
        target_event: nOrNull(e.target_event),
        target_body: body("target"),
        paths: g.blocks.map((b) => b.path),
        positions_body: body("positions"),
      };
      this.#v.addEvent(row);
    }
    for (const b of g.blocks) {
      const row: StoredBlockRow = {
        seq: g.seq,
        path: b.path,
        body: b.body,
        checksum: b.checksum,
        removed_by: nOrNull(b.removed_by),
        // The block's event, as `verify` reads it with the block (a missing event row is reported
        // by the digest, not here).
        event_slot: e?.slot ?? null,
        event_type: e?.type ?? "",
      };
      if (row.removed_by === null) this.#v.addBlock(row);
      else this.#removed.push(row);
    }
  }

  result(): LogVerifyResult {
    for (const b of this.#removed) this.#v.addBlock(b);
    this.#removed.length = 0;
    return this.#v.result();
  }
}

/** The first `seq` at which two `verify` results differ, or null when no one event says. */
function firstDifference(a: LogVerifyResult, b: LogVerifyResult): number | null {
  const at: number[] = [];
  const brokenA = a.chain.intact ? undefined : a.chain.broken_at;
  const brokenB = b.chain.intact ? undefined : b.chain.broken_at;
  if (brokenA !== brokenB) at.push(Math.min(brokenA ?? Infinity, brokenB ?? Infinity));
  const lists: [readonly { seq: number }[], readonly { seq: number }[]][] = [
    [a.checksum_mismatch, b.checksum_mismatch],
    [a.index_mismatch, b.index_mismatch],
    [a.gaps.map((g) => ({ seq: g.after })), b.gaps.map((g) => ({ seq: g.after }))],
  ];
  for (const [x, y] of lists) {
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if (canonicalize(x[i] as never) !== canonicalize(y[i] as never)) {
        at.push(Math.min(x[i]?.seq ?? Infinity, y[i]?.seq ?? Infinity));
        break;
      }
    }
  }
  const first = Math.min(...at);
  return Number.isFinite(first) ? first : null;
}

// --- the step's part ------------------------------------------------------------------------------

function fail(cls: LogProofClass, seq: number | null): never {
  throw new UpgradeStepError(
    `the log's tables as copied differ from the old ones: ${cls}${seq === null ? "" : ` at seq ${seq}`}`,
    { mismatch: { class: cls, seq } },
  );
}

/** The fault's statements, made in the new tables after the copy (tests only). */
async function makeFault(tx: UpgradeTx, f: LogTablesFault): Promise<void> {
  switch (f.kind) {
    case "drop_block":
      await tx.query("DELETE FROM log_content WHERE seq = $1 AND path = $2", [f.seq, f.path]);
      return;
    case "mark_removed":
      await tx.query(
        `UPDATE log_content SET body = NULL, checksum = NULL, checksum_text = NULL, removed_by = $3
         WHERE seq = $1 AND path = $2`,
        [f.seq, f.path, f.by],
      );
      return;
    case "alter_header":
      // The third character: a letter of the first key's name (`{"actor":…`).
      await tx.query(
        `UPDATE log_events SET header = overlay(header placing
           CASE WHEN substr(header, 3, 1) = 'x' THEN 'y' ELSE 'x' END from 3 for 1)
         WHERE seq = $1`,
        [f.seq],
      );
      return;
    case "index_column":
      await tx.query("UPDATE log_events SET op = op + 1000000 WHERE seq = $1", [f.seq]);
      return;
    case "alter_value":
      await tx.query(
        `UPDATE log_content SET body = '"altered"', checksum = sha256(convert_to('"altered"', 'UTF8')),
           checksum_text = NULL WHERE seq = $1 AND path = $2`,
        [f.seq, f.path],
      );
      return;
    case "header_hash":
      await tx.query(
        `UPDATE log_events SET header_hash = ${asBytes("$2::text")},
           header_hash_text = ${asText("$2::text")} WHERE seq = $1`,
        [f.seq, f.hash],
      );
      return;
    case "checksum":
      await tx.query(
        `UPDATE log_content SET checksum = ${asBytes("$3::text")},
           checksum_text = ${asText("$3::text")} WHERE seq = $1 AND path = $2`,
        [f.seq, f.path, f.to],
      );
      return;
    case "placeholder_as_empty":
      await tx.query("UPDATE log_content SET placeholder_of = NULL WHERE seq = $1 AND path = $2", [
        f.seq,
        f.path,
      ]);
      return;
    case "unfiltered_reader":
      return;
  }
}

/**
 * The step's first part: the new log tables made, copied, proved to say what the old ones say.
 * The old tables stay until `dropOldLogTables`, at the end of the step.
 */
export async function swapLogTables(tx: UpgradeTx, fault?: LogTablesFault): Promise<void> {
  await tx.query(CREATE_LOG_EVENTS);
  await tx.query(CREATE_LOG_CONTENT);
  await tx.query(COPY_EVENTS);
  await tx.query(COPY_CONTENT);
  for (const s of LOG_EVENTS_INDEXES) await tx.query(s);
  if (fault !== undefined) await makeFault(tx, fault);

  // 1 and 2: the digests, event by event, and each side's verify, in one pass over both.
  const old = await Side.open(tx, "old", FORMAT_5);
  const neu = await Side.open(tx, "new", FORMAT_6);
  const verifyOld = new VerifyFeed();
  const verifyNew = new VerifyFeed();
  for (;;) {
    const a = await old.peek();
    const b = await neu.peek();
    if (a === undefined && b === undefined) break;
    const seq = Math.min(a ?? Number.POSITIVE_INFINITY, b ?? Number.POSITIVE_INFINITY);
    const ga = await old.take(seq);
    const gb = await neu.take(seq);
    if (digest(ga) !== digest(gb)) fail(classify(ga, gb), seq);
    verifyOld.add(ga);
    verifyNew.add(gb);
  }
  await old.close();
  await neu.close();
  const ra = verifyOld.result();
  const rb = verifyNew.result();
  if (canonicalize(ra as never) !== canonicalize(rb as never))
    fail("verify", firstDifference(ra, rb));

  // 3: every block a pending deletion lists, unreadable on the new table.
  const reader =
    fault?.kind === "unfiltered_reader" ? UNFILTERED_LOG_CONTENT : FILTERED_LOG_CONTENT;
  const readable = await tx.query<{ seq: unknown }>(
    `SELECT p.seq FROM pending_blocks p
     WHERE EXISTS (SELECT 1 FROM ${reader} x WHERE x.seq = p.seq AND x.path = p.path AND x.body IS NOT NULL)
     ORDER BY p.seq, p.path LIMIT 1`,
  );
  const r = readable.rows[0];
  if (r !== undefined) fail("pending_readable", Number(r.seq));
}

/** The step's last part, before its commit: the old tables, read by no one any more. */
export async function dropOldLogTables(tx: UpgradeTx): Promise<void> {
  // Another session's transaction that has read an old table (a dump, a console, a report) holds a
  // lock the drop waits for, while the step holds the tenant's: bounded as the residue clean-up's
  // statements are. Past it the drop fails (55P03), the step rolls back whole and the store stays
  // of format 5, upgraded at a later open. Set back after the drops: the bound is theirs only.
  await tx.query(`SET LOCAL lock_timeout = '${DROP_LOCK_TIMEOUT}'`);
  await tx.query("DROP TABLE content");
  await tx.query("DROP TABLE events");
  await tx.query("SET LOCAL lock_timeout TO DEFAULT");
}

/** How long dropping an old log table waits for another session's lock (PostgreSQL). */
export const DROP_LOCK_TIMEOUT = "5s";
