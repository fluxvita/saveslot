// The log over the tenant store (02-architecture §4 `log`: event append and `seq` assignment,
// header encoding and chaining, content blocks with checksums, clearing blocks by position,
// `verify`). Every function takes the transaction `ops` opened; none opens its own.
//
// Appending does not apply anything: the events go to `apply` separately, in the same
// transaction (K3).

import {
  canonicalize,
  type Hash,
  type Instant,
  type JcsValue,
  type JsonValue,
  type PrincipalId,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import { type AppendedHead, noteAppended } from "../store/appended.ts";
import { hashParams, hashText } from "../store/log-columns.ts";
import type { ReadTx, SqlValue, Tx } from "../store/ports.ts";
import { READABLE_CONTENT, rawContentOf } from "../store/readable-content.ts";
import {
  buildContinuation,
  buildOperation,
  type LogTail,
  type NewEvent,
  type NewOperation,
  type PreparedEvent,
  type PreparedOperation,
  targetIndex,
} from "./build.ts";
import { decodeCanonical } from "./encode.ts";
import type { ExportedEvent } from "./import-file.ts";
import { unregistered } from "./registered.ts";
import {
  isMetaBlock,
  type LogCheckResult,
  LogVerifier,
  type StoredBlockRow,
  type StoredEventRow,
} from "./verify.ts";

// BIGINT columns may come back as bigint or string depending on the driver.
const n = (v: unknown): number => Number(v);
const nOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** The last event of the log, or undefined when the log is empty. */
export async function readTail(tx: ReadTx): Promise<LogTail | undefined> {
  const r = await tx.query<{ seq: unknown; header_hash: string; at: string }>(
    `SELECT e.seq, ${hashText("e", "header_hash")} AS header_hash, e.at
     FROM log_events e ORDER BY e.seq DESC LIMIT 1`,
  );
  const row = r.rows[0];
  return row === undefined
    ? undefined
    : { seq: n(row.seq), hash: row.header_hash as Hash, at: row.at as Instant };
}

/** The log's end, and whether `actor` was registered by then, in one statement. */
export interface EndOfLog {
  readonly tail: LogTail | undefined;
  /** False for an empty log, which registers nobody. */
  readonly registered: boolean;
}

export async function readEnd(tx: ReadTx, actor: PrincipalId): Promise<EndOfLog> {
  const r = await tx.query<{ seq: unknown; header_hash: string; at: string; known: boolean }>(
    `SELECT e.seq, ${hashText("e", "header_hash")} AS header_hash, e.at,
       EXISTS (SELECT 1 FROM principals p WHERE p.id = $1) AS known
     FROM log_events e ORDER BY e.seq DESC LIMIT 1`,
    [actor],
  );
  const row = r.rows[0];
  return row === undefined
    ? { tail: undefined, registered: false }
    : {
        tail: { seq: n(row.seq), hash: row.header_hash as Hash, at: row.at as Instant },
        registered: row.known,
      };
}

/** The operations whose own event registers their `actor` (09 §5.2). */
const REGISTERS_ITS_ACTOR: ReadonlySet<string> = new Set(["tenant.genesis", "tenant.imported"]);

/**
 * Appends one operation: builds its events on the current tail (LogAppendError on a defect) and
 * inserts the events and their content blocks. Returns what was appended, for `apply`. An `actor`
 * the log never registered is refused (LogAppendError; 09 §5.3 «The actor was registered»): here
 * and not in `apply`, which takes a log as it is. `known` is the log's end as the caller read it
 * for this `actor` in this transaction (`readEnd`), nothing appended since: not read again.
 */
export async function appendOperation(
  tx: Tx,
  input: NewOperation,
  known?: EndOfLog,
): Promise<PreparedOperation> {
  const end = known ?? (await readEnd(tx, input.actor));
  const prepared = buildOperation(end.tail, input);
  if (
    !end.registered &&
    input.actor !== "system" &&
    !REGISTERS_ITS_ACTOR.has(input.events[0]?.type ?? "")
  )
    throw unregistered(input.actor);
  await insertEvents(tx, prepared);
  return prepared;
}

/**
 * Appends more events to an operation this transaction appended, still the end of the log
 * (LogAppendError if another operation came after it): `appended` is what its last append or
 * continuation returned. Returns the new events only, for `apply`.
 */
export async function continueOperation(
  tx: Tx,
  appended: PreparedOperation,
  events: readonly NewEvent[],
): Promise<PreparedOperation> {
  const prepared = buildContinuation(await readTail(tx), appended, events);
  await insertEvents(tx, prepared);
  return prepared;
}

/**
 * At most this many bind parameters a statement: PostgreSQL and PGlite take 65,535; well under it,
 * so that a statement's text and its parameters stay of a moderate size.
 */
const MAX_PARAMS = 30_000;

/**
 * Inserts `rows` into `table` with one statement per batch of rows (each batch under
 * `MAX_PARAMS`), in their order: `columns` names the columns, `values` gives each column's value
 * expression with `?` for its parameter (such as `decode(?, 'hex')`). The rows are the same as one
 * statement a row would insert; a batch that fails fails the transaction, as one row would.
 */
async function insertRows(
  tx: Tx,
  table: string,
  columns: readonly string[],
  values: readonly string[],
  rows: readonly (readonly SqlValue[])[],
): Promise<void> {
  const per = Math.max(1, Math.floor(MAX_PARAMS / columns.length));
  for (let i = 0; i < rows.length; i += per) {
    const batch = rows.slice(i, i + per);
    const params: SqlValue[] = [];
    const tuples = batch.map((row) => {
      if (row.length !== columns.length) throw new Error(`a row of ${table} of the wrong width`);
      const exprs = values.map((v, k) => {
        params.push(row[k] as SqlValue);
        return v.replace("?", `$${params.length}`);
      });
      return `(${exprs.join(", ")})`;
    });
    await tx.query(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES ${tuples.join(", ")}`,
      params,
    );
  }
}

/** What a waiter on the log is matched by (../store/appended.ts), from a head event. */
function headOf(e: PreparedEvent): AppendedHead {
  const b = e.type.startsWith("principal.")
    ? e.blocks.find((x) => x.path === "principal")
    : undefined;
  // Its block `principal` is `{principal, …}` (09-event-format §5.3).
  const principal =
    b === undefined ? undefined : (JSON.parse(b.body) as { principal?: unknown }).principal;
  // A whole slot's tombstone: its `target` carries `upto` (09-event-format §3.2, §5.9).
  const t = e.type === "deletion.executed" ? e.blocks.find((x) => x.path === "target") : undefined;
  const whole = t !== undefined && Object.hasOwn(JSON.parse(t.body) as object, "upto");
  return {
    seq: e.seq,
    type: e.type,
    actor: e.actor,
    slot: e.slot,
    ...(typeof principal === "string" ? { principal } : {}),
    ...(whole ? { whole_slot: true as const } : {}),
  };
}

/**
 * A prepared operation's events and their blocks, the events first, each table's rows in one
 * statement a batch, not one an event or a block. The rows and their order of `seq` are those
 * one statement each would insert.
 */
async function insertEvents(tx: Tx, prepared: PreparedOperation): Promise<void> {
  noteAppended(tx, prepared.events.filter((e) => e.seq === e.op).map(headOf));
  await insertRows(
    tx,
    "log_events",
    [
      "seq",
      "header",
      "header_hash",
      "header_hash_text",
      "type",
      "actor",
      "at",
      "op",
      "slot",
      "target_table",
      "target_row",
      "target_event",
    ],
    ["?", "?", "decode(?, 'hex')", "?", "?", "?", "?", "?", "?", "?", "?", "?"],
    prepared.events.map((e) => [
      e.seq,
      e.header,
      ...hashParams(e.hash),
      e.type,
      e.actor,
      e.at,
      e.op,
      e.slot,
      e.target.table,
      e.target.row,
      e.target.event,
    ]),
  );
  await insertRows(
    tx,
    "log_content",
    ["seq", "path", "body", "checksum", "checksum_text"],
    ["?", "?", "?", "decode(?, 'hex')", "?"],
    prepared.events.flatMap((e) =>
      e.blocks.map((b) => [e.seq, b.path, b.body, ...hashParams(b.checksum)]),
    ),
  );
}

/**
 * Appends one event of an export file as it is (02-architecture §8 «Format versions, export, import and restore»
 * step ②), into the staging storage of an import: the header's bytes are the file's, the index
 * columns come from the header and `target` as for any event, and each block lands in its state
 * (09 §3.3): present with its content and checksum, removed with its tombstone's `seq`, or a
 * pending-deletion placeholder with the confirming deletion's `seq` in `placeholder_of` and no
 * content. The caller checked the event (`ExportFileReader`); nothing is built or re-chained here.
 */
export async function appendExported(tx: Tx, e: ExportedEvent): Promise<void> {
  const h = e.header;
  const target = e.blocks.find((b) => b.path === "target");
  const index = targetIndex(target?.state === "present" ? target.value : undefined);
  await tx.query(
    `INSERT INTO log_events (seq, header, header_hash, header_hash_text, type, actor, at, op,
       slot, target_table, target_row, target_event)
     VALUES ($1, $2, decode($3, 'hex'), $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      e.seq,
      e.text,
      ...hashParams(e.hash),
      h["type"] as string,
      h["actor"] as string,
      h["at"] as string,
      (h["op"] as number | undefined) ?? e.seq,
      (h["slot"] as string | undefined) ?? null,
      index.table,
      index.row,
      index.event,
    ] satisfies SqlValue[],
  );
  for (const b of e.blocks) {
    await tx.query(
      `INSERT INTO log_content (seq, path, body, checksum, checksum_text, removed_by,
         placeholder_of)
       VALUES ($1, $2, $3, decode($4, 'hex'), $5, $6, $7)`,
      [
        e.seq,
        b.path,
        b.state === "present" ? canonicalize(b.value as JcsValue) : null,
        ...hashParams(b.state === "present" ? b.sum : null),
        b.state === "removed" ? b.by : null,
        b.state === "placeholder" ? b.of : null,
      ] satisfies SqlValue[],
    );
  }
}

/**
 * The events `from <= seq <= to` an import appended (`appendExported`), as apply reads them: each
 * block in the state the file gave it, a placeholder read as removed by the deletion it names, the
 * state the tombstone for it gives the block in the end (09 §5.2). Read from `content` itself: an
 * import's blocks are the file's, not held back by the deletions its replay has applied so far.
 */
export async function readAppended(
  tx: ReadTx,
  from: Seq,
  to: Seq,
): Promise<{ seq: Seq; header: Record<string, JsonValue>; blocks: Map<string, BlockState> }[]> {
  const evs = await tx.query<{ seq: unknown; header: string }>(
    "SELECT seq, header FROM log_events WHERE seq BETWEEN $1 AND $2 ORDER BY seq",
    [from, to],
  );
  const blocks = await tx.query<{
    seq: unknown;
    path: string;
    body: string | null;
    removed_by: unknown;
    placeholder_of: unknown;
  }>(
    `SELECT seq, path, body, removed_by, placeholder_of FROM log_content
     WHERE seq BETWEEN $1 AND $2 ORDER BY seq, path COLLATE "C"`,
    [from, to],
  );
  const bySeq = new Map<number, Map<string, BlockState>>();
  for (const b of blocks.rows) {
    const m = bySeq.get(n(b.seq)) ?? new Map<string, BlockState>();
    bySeq.set(n(b.seq), m);
    if (b.body !== null)
      m.set(b.path, { state: "present", value: JSON.parse(b.body) as JsonValue });
    else m.set(b.path, { state: "removed", by: n(b.removed_by ?? b.placeholder_of) });
  }
  return evs.rows.map((e) => ({
    seq: n(e.seq),
    header: JSON.parse(e.header) as Record<string, JsonValue>,
    blocks: bySeq.get(n(e.seq)) ?? new Map(),
  }));
}

/**
 * A content block as read back (09 §3.3): present; pending, listed by a deletion not yet run and
 * read no more (`by`: the earliest `deletion.confirmed` listing it); or removed by a tombstone.
 */
export type BlockState =
  | { readonly state: "present"; readonly value: JsonValue }
  | { readonly state: "pending"; readonly by: Seq }
  | { readonly state: "removed"; readonly by: Seq };

export interface StoredEvent {
  readonly seq: Seq;
  /** The header's authoritative JCS text. */
  readonly text: string;
  readonly header: Readonly<Record<string, JsonValue>>;
  readonly blocks: ReadonlyMap<string, BlockState>;
}

/**
 * Reads events with `from <= seq <= to`, with their blocks, in `seq` order. A block a pending
 * deletion lists (`pending_blocks`) is read as pending, without its content (09 §5.9: read no more
 * from the confirmation on): every path reading the log's blocks through here sees it so.
 */
export async function readEvents(tx: ReadTx, from: Seq, to: Seq): Promise<StoredEvent[]> {
  const evs = await tx.query<{ seq: unknown; header: string }>(
    "SELECT seq, header FROM log_events WHERE seq BETWEEN $1 AND $2 ORDER BY seq",
    [from, to],
  );
  const blocks = await tx.query<{
    seq: unknown;
    path: string;
    body: string | null;
    removed_by: unknown;
    pending_by: unknown;
    held: boolean;
    placeholder_of: unknown;
  }>(
    `SELECT c.seq, c.path, c.body, c.removed_by, c.pending_by, c.held, c.placeholder_of
     FROM ${READABLE_CONTENT} c WHERE c.seq BETWEEN $1 AND $2 ORDER BY c.seq, c.path COLLATE "C"`,
    [from, to],
  );
  const bySeq = new Map<number, Map<string, BlockState>>();
  for (const b of blocks.rows) {
    const m = bySeq.get(n(b.seq)) ?? new Map<string, BlockState>();
    bySeq.set(n(b.seq), m);
    // A placeholder an import has not made a removed block yet is one all the same (09 §3.3), as
    // `readAppended` gives it: left out, the event would seem to lack a block it has.
    const removed = b.removed_by ?? b.placeholder_of;
    if (removed !== null) m.set(b.path, { state: "removed", by: n(removed) });
    else if (b.pending_by !== null && b.held)
      m.set(b.path, { state: "pending", by: n(b.pending_by) });
    else if (b.body !== null)
      m.set(b.path, { state: "present", value: JSON.parse(b.body) as JsonValue });
  }
  const out = evs.rows.map((e) => ({
    seq: n(e.seq),
    text: e.header,
    header: JSON.parse(e.header) as Record<string, JsonValue>,
    blocks: bySeq.get(n(e.seq)) ?? new Map(),
  }));
  // A pending metadata block: its slot is frozen by a whole-slot deletion (a deletion by source
  // lists data blocks only). Metadata is read on (09 §3.3), through the reader that returns it only.
  const frozen = out.filter((e) =>
    [...e.blocks].some(
      ([path, b]) => b.state === "pending" && isMetaBlock(String(e.header["type"]), path),
    ),
  );
  if (frozen.length > 0) {
    const meta = await readMetaBlocks(
      tx,
      frozen.map((e) => e.seq),
    );
    for (const e of frozen) {
      for (const [path, value] of meta.get(e.seq) ?? []) {
        if (e.blocks.get(path)?.state === "pending")
          e.blocks.set(path, { state: "present", value });
      }
    }
  }
  return out;
}

/**
 * The metadata blocks of the events `seqs` lists, by event and path, whatever deletion is pending
 * over them (09 §1.1, §3.3): metadata is never content and stays readable while its event's data
 * blocks are pending, as when the slot is frozen by a whole slot's deletion. Only blocks the
 * vocabulary names as metadata for the event's type are returned; a block it does not know is
 * taken as data and left out. Removed blocks are not returned.
 */
export async function readMetaBlocks(
  tx: ReadTx,
  seqs: readonly Seq[],
): Promise<Map<Seq, Map<string, JsonValue>>> {
  const r = await tx.query<{ seq: unknown; type: string; path: string; body: string | null }>(
    `SELECT c.seq, e.type, c.path, c.body FROM ${rawContentOf("$1")} c JOIN log_events e ON e.seq = c.seq
     WHERE c.removed_by IS NULL AND c.body IS NOT NULL`,
    [[...seqs]] as never,
  );
  const out = new Map<Seq, Map<string, JsonValue>>();
  for (const b of r.rows) {
    if (!isMetaBlock(b.type, b.path)) continue;
    const seq = n(b.seq) as Seq;
    const m = out.get(seq) ?? new Map<string, JsonValue>();
    m.set(b.path, JSON.parse(b.body as string) as JsonValue);
    out.set(seq, m);
  }
  return out;
}

/**
 * Clears content blocks by position for a tombstone (09 §3.2): the content and checksum (either
 * column it is in, 02-architecture §8 «Storage format v1») are emptied and the tombstone's `seq` recorded. A block already removed keeps the tombstone that
 * removed it first. Returns how many blocks this call cleared.
 */
export async function clearBlocks(
  tx: Tx,
  tombstone: Seq,
  positions: readonly { readonly seq: Seq; readonly path: string }[],
): Promise<number> {
  let cleared = 0;
  for (const p of positions) {
    const r = await tx.query(
      `UPDATE log_content SET body = NULL, checksum = NULL, checksum_text = NULL, removed_by = $1, placeholder_of = NULL
       WHERE seq = $2 AND path = $3 AND removed_by IS NULL`,
      [tombstone, p.seq, p.path],
    );
    cleared += r.affectedRows ?? 0;
  }
  return cleared;
}

/** `rows` in slices of at most 5,000, one statement's parameters each. */
function* slices<T>(rows: readonly T[]): Generator<readonly T[]> {
  for (let i = 0; i < rows.length; i += 5000) yield rows.slice(i, i + 5000);
}

/**
 * Clears the data blocks of a wholly deleted slot for its tombstone (09 §5.9 «Deleting a whole slot»):
 * every data block of every event whose header `slot` is `slot` and whose `seq` is at most `upto`,
 * emptied with the tombstone's `seq` recorded; metadata blocks stay, as with any deletion. A block
 * already removed keeps the tombstone that removed it first, so a second call clears nothing. An
 * import's placeholder (`placeholder_of`, staging storage only) becomes an ordinary removed block.
 * Returns how many blocks this call cleared.
 */
export async function clearSlotBlocks(
  tx: Tx,
  tombstone: Seq,
  slot: string,
  upto: Seq,
): Promise<number> {
  const r = await tx.query<{ seq: unknown; type: string; path: string }>(
    `SELECT e.seq, e.type, c.path FROM log_events e JOIN log_content c ON c.seq = e.seq
     WHERE e.slot = $1 AND e.seq <= $2 AND c.removed_by IS NULL`,
    [slot, upto],
  );
  const data = r.rows.filter((x) => !isMetaBlock(x.type, x.path));
  let cleared = 0;
  for (const bs of slices(data)) {
    const u = await tx.query(
      `UPDATE log_content SET body = NULL, checksum = NULL, checksum_text = NULL, removed_by = $1,
         placeholder_of = NULL
       FROM unnest(CAST($2 AS bigint[]), CAST($3 AS text[])) AS u(seq, path)
       WHERE log_content.seq = u.seq AND log_content.path = u.path AND log_content.removed_by IS NULL`,
      [tombstone, bs.map((x) => n(x.seq)), bs.map((x) => x.path)] as never,
    );
    cleared += u.affectedRows ?? 0;
  }
  return cleared;
}

/**
 * The wholly deleted slots of the log (09 §3.2, §5.9 «Deleting a whole slot»): the header `slot` of each
 * whole slot's tombstone (a `deletion.executed` whose `target` has `upto`). Read from the
 * tombstones' headers and `target` metadata blocks only, before a replay applies any event: the
 * events of these slots are not applied, but their tombstones.
 */
export async function wholeSlotTombstones(tx: ReadTx): Promise<ReadonlySet<string>> {
  const r = await tx.query<{ slot: string; body: string | null }>(
    `SELECT e.slot, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.type = 'deletion.executed' AND e.slot IS NOT NULL`,
  );
  const out = new Set<string>();
  for (const x of r.rows) {
    const t = x.body === null ? undefined : decodeCanonical(x.body);
    if (t !== null && typeof t === "object" && !Array.isArray(t) && "upto" in t) out.add(x.slot);
  }
  return out;
}

/** `verify` over the whole log, read in batches. */
export async function verifyLog(tx: ReadTx, batch = 1000): Promise<LogCheckResult> {
  const v = new LogVerifier();
  let after = 0;
  for (;;) {
    const r = await tx.query<Record<string, unknown>>(
      `SELECT e.seq, e.header, ${hashText("e", "header_hash")} AS header_hash, e.type, e.actor,
              e.at, e.op, e.slot,
              e.target_table, e.target_row, e.target_event
       FROM log_events e WHERE e.seq > $1 ORDER BY e.seq LIMIT $2`,
      [after, batch],
    );
    const first = r.rows[0];
    const last = r.rows[r.rows.length - 1];
    // Paths of the batch's blocks, with the bodies of `target` and `positions` only.
    const blocks = new Map<
      number,
      { paths: string[]; target: string | null; positions: string | null }
    >();
    if (first !== undefined && last !== undefined) {
      const c = await tx.query<{ seq: unknown; path: string; body: string | null }>(
        `SELECT seq, path, CASE WHEN path IN ('target', 'positions') THEN body END AS body
         FROM log_content WHERE seq BETWEEN $1 AND $2`,
        [n(first["seq"]), n(last["seq"])],
      );
      for (const b of c.rows) {
        const seq = n(b.seq);
        const x = blocks.get(seq) ?? { paths: [], target: null, positions: null };
        x.paths.push(b.path);
        if (b.path === "target") x.target = b.body;
        if (b.path === "positions") x.positions = b.body;
        blocks.set(seq, x);
      }
    }
    for (const row of r.rows) {
      const seq = n(row["seq"]);
      const b = blocks.get(seq);
      const ev: StoredEventRow = {
        seq,
        header: row["header"] as string,
        header_hash: row["header_hash"] as string,
        type: row["type"] as string,
        actor: row["actor"] as string,
        at: row["at"] as string,
        op: n(row["op"]),
        slot: (row["slot"] as string | null) ?? null,
        target_table: (row["target_table"] as string | null) ?? null,
        target_row: (row["target_row"] as string | null) ?? null,
        target_event: nOrNull(row["target_event"]),
        target_body: b?.target ?? null,
        paths: b?.paths ?? [],
        positions_body: b?.positions ?? null,
      };
      v.addEvent(ev);
      after = ev.seq;
    }
    if (r.rows.length < batch) break;
  }
  let cursor: { seq: number; path: string } = { seq: 0, path: "" };
  for (;;) {
    const r = await tx.query<{
      seq: unknown;
      path: string;
      body: string | null;
      checksum: string | null;
      removed_by: unknown;
      event_slot: string | null;
      event_type: string;
    }>(
      `SELECT c.seq, c.path, c.body, ${hashText("c", "checksum")} AS checksum, c.removed_by,
              e.slot AS event_slot, e.type AS event_type
       FROM log_content c JOIN log_events e ON e.seq = c.seq
       WHERE (c.seq, c.path) > ($1, $2) ORDER BY c.seq, c.path LIMIT $3`,
      [cursor.seq, cursor.path, batch],
    );
    for (const row of r.rows) {
      const b: StoredBlockRow = {
        seq: n(row.seq),
        path: row.path,
        body: row.body,
        checksum: row.checksum,
        removed_by: nOrNull(row.removed_by),
        event_slot: row.event_slot,
        event_type: row.event_type,
      };
      v.addBlock(b);
      cursor = { seq: b.seq, path: b.path };
    }
    if (r.rows.length < batch) break;
  }
  return v.result();
}

/** Parses a stored header text, or undefined when it is not canonical JCS. */
export function parseHeader(text: string): Readonly<Record<string, JsonValue>> | undefined {
  const v = decodeCanonical(text);
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, JsonValue>)
    : undefined;
}
