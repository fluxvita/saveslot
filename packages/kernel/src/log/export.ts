// The export file (docs/zh-CN/spec/09-event-format.md §8; 04-contract-types §8.4 `export`): the
// manifest line, then one line per event with its blocks in the three states of §3.3.
//
// The export is made in steps: `exportStart` (the manifest, which fixes `upto`) and `exportBatch`
// (event lines), each in a read transaction the caller opens, so a long log never sits in memory
// and a caller that streams to a slow reader need not hold one transaction throughout. Every step
// after the manifest reads only up to `upto`: events appended meanwhile are not in the file, and
// the file says what it holds.
//
// Content pending deletion (§3.3, §8): by default each block a deletion in its grace period lists
// is written as a placeholder, `{"pending_deletion": <seq of the earliest deletion.confirmed
// listing it>}`, and the manifest says `placeholder`; only when asked (`include_pending_deletion`,
// a user session's choice) is its content written, and the manifest says `included`. Which blocks
// are pending is read as the log's other readers read it (../store/readable-content.ts).
//
// Slots deleted whole (§8 `slot_deletions`, 09 §5.9 «Deleting a whole slot»): the manifest lists each
// whole-slot deletion executed by `upto`, and each one pending whose slot this file writes blocks
// of as placeholders, so that an import knows before it applies anything which slots it does not
// apply; with such a list the export format is 2.
//
// The event format (§8 `event_format`, §1.7): the lowest event format version covering every event
// of the file, so that a kernel that cannot replay one of them refuses the file at its manifest. A
// file that holds an event of a whole-slot deletion says at least 4, though a lower version covers
// those events: 0.4 and 0.5 replay them, but their deletion register cannot take them.

import {
  canonicalize,
  EVENT_FORMAT,
  EVENT_FORMAT_VERSIONS,
  type ExportManifest,
  type ExportSlotDeletion,
  eventFormatVersion,
  type Instant,
  type JsonValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import { hashText } from "../store/log-columns.ts";
import type { ReadTx } from "../store/ports.ts";
import { pendingBy } from "../store/readable-content.ts";
import { decodeCanonical } from "./encode.ts";
import { isMetaBlock } from "./verify.ts";

export type ExportErrorCode = "invalid_after_seq" | "changed_during_export" | "corrupt_log";

export class ExportError extends Error {
  readonly code: ExportErrorCode;
  constructor(code: ExportErrorCode, message: string) {
    super(message);
    this.name = "ExportError";
    this.code = code;
  }
}

export interface ExportParams {
  /** Continue after this event: the file holds events with a greater `seq`. */
  readonly afterSeq?: Seq | undefined;
  /** Include the content of deletions still in their grace period (default: no). */
  readonly includePendingDeletion?: boolean | undefined;
  /** The export time, written in the manifest. */
  readonly exportedAt: Instant;
}

export interface ExportSummary {
  readonly upto: Seq;
  readonly events: number;
  readonly pendingDeletions: "placeholder" | "included";
}

const n = (v: unknown): number => Number(v);
const BATCH = 500;

/** The deletions confirmed and neither executed nor cancelled, by deletion ID. */
async function pendingDeletions(tx: ReadTx, upto: Seq): Promise<string[]> {
  const r = await tx.query<{ type: string; body: string | null }>(
    `SELECT e.type, c.body FROM log_events e
     JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.seq <= $1 AND e.type IN ('deletion.confirmed', 'deletion.cancelled', 'deletion.executed')
     ORDER BY e.seq`,
    [upto],
  );
  const pending = new Set<string>();
  for (const row of r.rows) {
    if (row.body === null) throw new ExportError("corrupt_log", "a deletion event lost its target");
    const id = (JSON.parse(row.body) as { deletion?: unknown }).deletion;
    if (typeof id !== "string") throw new ExportError("corrupt_log", "a deletion target has no ID");
    if (row.type === "deletion.confirmed") pending.add(id);
    else pending.delete(id);
  }
  return [...pending];
}

/**
 * The least `event_format` of a file that holds an event of a whole-slot deletion (09 §8): the
 * version 0.6.0 adds. Fixed, not `EVENT_FORMAT`: a later version does not raise it.
 */
const WHOLE_SLOT_EVENT_FORMAT = 4;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * The whole-slot deletions the manifest lists (09 §8 `slot_deletions`), ascending by confirmation:
 * each executed by `upto`; each pending (neither executed nor cancelled by `upto`) when this file
 * writes at least one block of its slot as a placeholder, which it does only without
 * `include_pending_deletion`. `inFile`: whether the file holds an event of a whole-slot deletion
 * (its confirmation, cancellation or tombstone), listed or not.
 */
async function slotDeletions(
  tx: ReadTx,
  after: Seq,
  upto: Seq,
  included: boolean,
): Promise<{ readonly listed: ExportSlotDeletion[]; readonly inFile: boolean }> {
  const r = await tx.query<{
    seq: unknown;
    type: string;
    slot: string | null;
    body: string | null;
  }>(
    `SELECT e.seq, e.type, e.slot, c.body FROM log_events e
     JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
     WHERE e.seq <= $1 AND e.type IN ('deletion.confirmed', 'deletion.cancelled', 'deletion.executed')
     ORDER BY e.seq`,
    [upto],
  );
  const confirmed = new Map<string, { seq: Seq; slot: string; upto: Seq }>();
  const executed = new Map<string, Seq>();
  const cancelled = new Set<string>();
  let inFile = false;
  for (const row of r.rows) {
    const t = row.body === null ? undefined : decodeCanonical(row.body);
    if (!isObj(t) || typeof t["deletion"] !== "string") continue;
    const id = t["deletion"];
    if (row.type === "deletion.confirmed" && typeof t["upto"] === "number") {
      if (row.slot === null) throw new ExportError("corrupt_log", "a slot's deletion in no slot");
      confirmed.set(id, { seq: n(row.seq), slot: row.slot, upto: t["upto"] });
    } else if (confirmed.has(id)) {
      if (row.type === "deletion.executed") executed.set(id, n(row.seq));
      if (row.type === "deletion.cancelled") cancelled.add(id);
    } else continue;
    if (n(row.seq) > after) inFile = true;
  }
  const out: ExportSlotDeletion[] = [];
  for (const [deletion, c] of confirmed) {
    const common = {
      deletion: deletion as ExportSlotDeletion["deletion"],
      slot_id: c.slot as ExportSlotDeletion["slot_id"],
      confirmed: c.seq,
      covers_upto: c.upto,
    };
    const tombstone = executed.get(deletion);
    if (tombstone !== undefined) out.push({ ...common, state: "executed", executed: tombstone });
    else if (
      !cancelled.has(deletion) &&
      !included &&
      (await writesPlaceholder(tx, c.slot, c.seq, after, upto))
    )
      out.push({ ...common, state: "pending" });
  }
  return { listed: out, inFile };
}

/**
 * Whether the events `after < seq <= upto` hold a data block of `slot` that a pending whole-slot
 * deletion confirmed at `confirmed` holds back (its operations up to the confirming one, as
 * `pendingBy` has it), still held: the file writes it as a placeholder. Read in pages, stopping at
 * the first.
 */
async function writesPlaceholder(
  tx: ReadTx,
  slot: string,
  confirmed: Seq,
  after: Seq,
  upto: Seq,
): Promise<boolean> {
  // After the whole of event `after`, whose blocks the segment before this one holds.
  let at = { seq: after + 1, path: "" };
  for (;;) {
    const r = await tx.query<{ seq: unknown; type: string; path: string }>(
      `SELECT c.seq, e.type, c.path FROM log_events e JOIN log_content c ON c.seq = e.seq
       WHERE e.slot = $1 AND e.op <= $2 AND c.seq <= $3 AND (c.seq, c.path) > ($4, $5)
         AND c.removed_by IS NULL AND c.body IS NOT NULL
       ORDER BY c.seq, c.path LIMIT $6`,
      [slot, confirmed, upto, at.seq, at.path, BATCH],
    );
    if (r.rows.some((b) => !isMetaBlock(b.type, b.path))) return true;
    const last = r.rows[r.rows.length - 1];
    if (last === undefined || r.rows.length < BATCH) return false;
    at = { seq: n(last.seq), path: last.path };
  }
}

/** The types a version after the first adds a `v` of: only their events may need more than 1. */
const LATER_TYPES = [...new Set(EVENT_FORMAT_VERSIONS.slice(1).flatMap((a) => Object.keys(a)))]
  .map((t) => `'${t}'`)
  .join(", ");

/**
 * The lowest event format version covering every event after `after` up to `upto` (09 §8
 * `event_format`, §1.7): the highest version any of them belongs to, `least` for none. Read in
 * batches, the headers of the types a later version adds a `v` of only, until the highest version is
 * found.
 */
async function coveringVersion(tx: ReadTx, after: Seq, upto: Seq, least: number): Promise<number> {
  let covering = least;
  let at = after;
  while (covering < EVENT_FORMAT) {
    const r = await tx.query<{ seq: unknown; type: string; header: string }>(
      `SELECT seq, type, header FROM log_events
       WHERE seq > $1 AND seq <= $2 AND type IN (${LATER_TYPES}) ORDER BY seq LIMIT $3`,
      [at, upto, BATCH],
    );
    for (const e of r.rows) {
      const version = eventFormatVersion(e.type, (JSON.parse(e.header) as { v?: unknown }).v);
      if (version === undefined) {
        throw new ExportError("corrupt_log", "an event of no event format version this one knows");
      }
      covering = Math.max(covering, version);
    }
    const last = r.rows[r.rows.length - 1];
    if (last === undefined || r.rows.length < BATCH) break;
    at = n(last.seq);
  }
  return covering;
}

/** What the first step of an export settles: its manifest line and the bounds of the rest. */
export interface ExportStart {
  /** The manifest, as its line (with `\n`). */
  readonly line: string;
  readonly after: Seq;
  readonly upto: Seq;
  readonly events: number;
  readonly included: boolean;
  /** The deletions pending when the export started, by ID. */
  readonly pending: readonly string[];
}

/**
 * The first step of an export, in a read transaction the caller holds: checks the parameters,
 * fixes `upto` (the log's end now) and writes nothing. Every later step reads only up to it.
 */
export async function exportStart(tx: ReadTx, params: ExportParams): Promise<ExportStart> {
  const after = params.afterSeq ?? 0;
  if (!Number.isSafeInteger(after) || after < 0) {
    throw new ExportError("invalid_after_seq", "after_seq is not a count");
  }
  const end = await tx.query<{ seq: unknown }>("SELECT max(seq) AS seq FROM log_events");
  const upto = n(end.rows[0]?.seq ?? 0);
  if (upto === 0) throw new ExportError("corrupt_log", "the log is empty");
  if (after > upto) throw new ExportError("invalid_after_seq", "after_seq is beyond the log's end");

  const included = params.includePendingDeletion === true;
  const pending = await pendingDeletions(tx, upto);

  const count = await tx.query<{ c: unknown }>(
    "SELECT count(*) AS c FROM log_events WHERE seq > $1 AND seq <= $2",
    [after, upto],
  );
  const events = n(count.rows[0]?.c);

  // The current tenant ID and restore count: from the latest genesis / imported event, and the
  // latest restored / imported event.
  const tenantRow = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM log_content c
     WHERE c.path = 'tenant' AND c.seq = (
       SELECT max(seq) FROM log_events WHERE type IN ('tenant.genesis', 'tenant.imported') AND seq <= $1)`,
    [upto],
  );
  const tenantBody = tenantRow.rows[0]?.body;
  if (tenantBody === null || tenantBody === undefined) {
    throw new ExportError("corrupt_log", "the log has no tenant block");
  }
  const tenantId = (JSON.parse(tenantBody) as { tenant_id: string }).tenant_id;
  // The two types first, then the latest: not a walk of the key of `log_events` backwards on a wrong
  // guess of how rare they are (store/restore-point.ts LATEST_RESTORE).
  const rc = await tx.query<{ header: string }>(
    `WITH r AS MATERIALIZED (
       SELECT seq, header FROM log_events
       WHERE type IN ('tenant.restored', 'tenant.imported') AND seq <= $1)
     SELECT header FROM r ORDER BY seq DESC LIMIT 1`,
    [upto],
  );
  const restoreCount =
    rc.rows[0] === undefined
      ? 0
      : n((JSON.parse(rc.rows[0].header) as { restore_count: unknown }).restore_count);

  // The header at `upto`: the last one has no next `prev_hash` to vouch for it (§8 `upto_hash`).
  const last = await tx.query<{ header_hash: string }>(
    `SELECT ${hashText("e", "header_hash")} AS header_hash FROM log_events e WHERE e.seq = $1`,
    [upto],
  );
  const uptoHash = last.rows[0]?.header_hash;
  if (uptoHash === undefined) throw new ExportError("corrupt_log", "the log's end has no header");

  const { listed: slots, inFile } = await slotDeletions(tx, after, upto, included);
  const manifest = {
    saveslot_export: slots.length > 0 ? 2 : 1,
    ...(slots.length > 0 ? { slot_deletions: slots } : {}),
    tenant_id: tenantId,
    event_format: await coveringVersion(tx, after, upto, inFile ? WHOLE_SLOT_EVENT_FORMAT : 1),
    restore_count: restoreCount,
    ...(after > 0 ? { after } : {}),
    upto,
    upto_hash: uptoHash,
    events,
    exported_at: params.exportedAt,
    pending_deletions: included ? "included" : "placeholder",
  } as ExportManifest;
  return {
    line: `${canonicalize(manifest as never)}\n`,
    after,
    upto,
    events,
    included,
    pending,
  };
}

/**
 * One batch of event lines after `from`, up to `start.upto`, in a read transaction the caller
 * holds; `next` is where the next batch starts, undefined when this was the last. Without
 * `include_pending_deletion`, a deletion confirmed since the export started stops it
 * (`changed_during_export`): its content may be in the lines still to come, and the file holds no
 * event to make it a placeholder. So does one cancelled since: lines already written hold its
 * placeholders, the lines to come would hold its content.
 */
export async function exportBatch(
  tx: ReadTx,
  start: ExportStart,
  from: Seq,
  batch = BATCH,
): Promise<{ readonly lines: readonly string[]; readonly next: Seq | undefined }> {
  if (!start.included) {
    // The whole log, not up to `upto`: a deletion confirmed after the start is an event past it,
    // and the content it names may be in the lines still to come.
    const now = await pendingDeletions(tx, Number.MAX_SAFE_INTEGER);
    if (now.some((id) => !start.pending.includes(id))) {
      throw new ExportError(
        "changed_during_export",
        "a deletion was confirmed while the export ran; export again",
      );
    }
    if (start.pending.some((id) => !now.includes(id))) {
      throw new ExportError(
        "changed_during_export",
        "a deletion was cancelled or executed while the export ran; export again",
      );
    }
  }
  const evs = await tx.query<{ seq: unknown; header: string; type: string }>(
    "SELECT seq, header, type FROM log_events WHERE seq > $1 AND seq <= $2 ORDER BY seq LIMIT $3",
    [from, start.upto, batch],
  );
  const last = evs.rows[evs.rows.length - 1];
  if (last === undefined) return { lines: [], next: undefined };
  const blocks = await tx.query<{
    seq: unknown;
    path: string;
    body: string | null;
    checksum: string | null;
    removed_by: unknown;
    placeholder_of: unknown;
    pending_by: unknown;
  }>(
    `SELECT c.seq, c.path, c.body, ${hashText("c", "checksum")} AS checksum, c.removed_by,
       c.placeholder_of,
       ${pendingBy("c")} AS pending_by
     FROM log_content c WHERE c.seq > $1 AND c.seq <= $2 ORDER BY c.seq, c.path COLLATE "C"`,
    [from, n(last.seq)],
  );
  const typeOf = new Map(evs.rows.map((e) => [n(e.seq), e.type]));
  const bySeq = new Map<number, Record<string, JsonValue>>();
  for (const b of blocks.rows) {
    // No prototype: a block path is never taken for an inherited key.
    const c = bySeq.get(n(b.seq)) ?? (Object.create(null) as Record<string, JsonValue>);
    bySeq.set(n(b.seq), c);
    if (b.removed_by !== null && n(b.removed_by) > start.upto) {
      // Cleared by a deletion executed after the start: the file would say the block is present
      // in the lines already written and removed here, by an event it does not hold. In both
      // modes: a deletion confirmed and executed between two steps leaves no pending trace.
      throw new ExportError(
        "changed_during_export",
        "a deletion was executed while the export ran; export again",
      );
    }
    if (b.removed_by !== null) c[b.path] = { removed_by: n(b.removed_by) };
    // A metadata block is never a placeholder: a frozen slot's are pending under `pendingBy`, but
    // only its data blocks are pending deletion (09 §3.3; metadata is exported as it is).
    else if (
      b.body !== null &&
      b.pending_by !== null &&
      !start.included &&
      !isMetaBlock(typeOf.get(n(b.seq)) ?? "", b.path)
    )
      c[b.path] = { pending_deletion: n(b.pending_by) };
    else if (b.body !== null) c[b.path] = { v: JSON.parse(b.body) as JsonValue, sum: b.checksum };
    else if (b.placeholder_of !== null) c[b.path] = { pending_deletion: n(b.placeholder_of) };
    else throw new ExportError("corrupt_log", "a content block has no state");
  }
  const lines = evs.rows.map((e) => {
    const c = bySeq.get(n(e.seq));
    // The header text is the stored JCS text; the line is `{"c": …, "h": …}` in JCS key order.
    return c === undefined
      ? `{"h":${e.header}}\n`
      : `{"c":${canonicalize(c as never)},"h":${e.header}}\n`;
  });
  const lastSeq = n(last.seq);
  return { lines, next: evs.rows.length < batch || lastSeq >= start.upto ? undefined : lastSeq };
}

/**
 * The whole export in one read transaction the caller holds, through `sink`, one line (with its
 * `\n`) per call: `exportStart` and every `exportBatch` in turn. For callers that hold the
 * transaction anyway (tests, a copy); a service streaming to a reader opens one transaction per
 * step instead, so that a slow reader does not hold the tenant (`ops.exportLog`).
 */
export async function writeExport(
  tx: ReadTx,
  params: ExportParams,
  sink: (line: string) => Promise<void>,
): Promise<ExportSummary> {
  const start = await exportStart(tx, params);
  await sink(start.line);
  for (let from: Seq | undefined = start.after; from !== undefined; ) {
    const b = await exportBatch(tx, start, from);
    for (const l of b.lines) await sink(l);
    from = b.next;
  }
  return {
    upto: start.upto,
    events: start.events,
    pendingDeletions: start.included ? "included" : "placeholder",
  };
}
