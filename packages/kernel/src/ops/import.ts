// Import into an empty tenant, the steps into the staging storage (docs/zh-CN/spec/02-architecture.md
// §8 «Format versions, export, import and restore»; 04-contract.md §17 `import`; 09-event-format §8):
//
//   ① the file is checked as it is read (`ExportFileReader`: the checks of `log.verify`);
//   ② each event is appended as it is to a staging storage the host opened for this import; once
//      the whole file is read, the events are given to `apply` in order, their blocks in the three
//      states. Apply waits for the end of the file because the slots deleted whole (§8
//      `slot_deletions`, the union over the segments) must be known before any event is applied:
//      their events are not applied but their tombstones (§5.9 «Deleting a whole slot»), and a later
//      segment's manifest may name a slot an earlier segment wrote. The staging storage is the
//      staged input; the events are read back from it to apply them.
//
// Not here: ③ `tenant.imported` (./import-event.ts), ④–⑥ the marker, the swap and the anchor
// (./import-finish.ts). Apply takes `deletion.confirmed`, `deletion.cancelled`, a whole slot's
// tombstone and the tombstone of a deletion by source (its blocks already cleared in the file, the
// touched rows' stretches erased as at the source), a placeholder read as a block it cannot read.
// An event apply refuses stops the import as `replay_failed`; the staging storage is then left for
// the host to discard and the tenant stays empty.
//
// The staging storage is written in batches of events, each its own transaction: a file is not
// held in memory, and a rejected import leaves a staging storage the host discards as a whole. The
// staging storage is only ever discarded or swapped in whole, so a partly written one is never
// read.

import type { ExportManifest, Seq } from "@fluxvita/saveslot-contract-core";
import { type ClearedStretches, clearedStretches } from "../apply/derived-ahead.ts";
import { ApplyError, applyEvents } from "../apply/index.ts";
import { LeftBehind, type PassedGroup } from "../apply/left-behind.ts";
import type { UncheckedRebuild } from "../apply/unchecked-rebuilds.ts";
import {
  appendExported,
  type ExportedEvent,
  ExportFileReader,
  ImportRejected,
  readAppended,
  readTail,
  tallyActors,
} from "../log/index.ts";
import { loadRsql } from "../rules/index.ts";
import type { ImportId } from "../store/anchor.ts";
import type { TenantStore } from "../store/ports.ts";
import { OpsError } from "./errors.ts";
import { randomCrockford } from "./ids.ts";

/** A new import ID (`im_…`): names the staging storage and pairs with the anchor's marker. */
export const newImportId = (): ImportId => `im_${randomCrockford(16)}`;

export interface StagedImport {
  /** The first segment's manifest, with the last segment's end and restore count (09 §8). */
  readonly manifest: ExportManifest;
  /** The last imported event's `seq`: `imported_upto` of the import's event. */
  readonly importedUpto: Seq;
  readonly events: number;
  readonly segments: number;
  /**
   * The `deletion.confirmed` whose content the file holds as placeholders and that need a
   * tombstone the import adds (09 §5.2), ascending.
   */
  readonly placeholders: readonly Seq[];
  /** The slots deleted whole, whose events the replay did not apply (§8 `slot_deletions`). */
  readonly deletedSlots: ReadonlySet<string>;
  /** The groups of derived tables the replay went past (../apply/left-behind.ts). */
  readonly passed: readonly PassedGroup[];
  /** The events of each `actor` in the file (`unregisteredOf` says which it never registered). */
  readonly actors: ReadonlyMap<string, number>;
}

const BATCH = 200;

/**
 * The longest line an export file may have, in bytes (09 §8): far above any one event's, so that
 * only a file that is not an export meets it, and a body is never held whole in memory.
 */
export const MAX_IMPORT_LINE_BYTES = 16 * 1024 * 1024;

/** A line of the file longer than {@link MAX_IMPORT_LINE_BYTES}: `too_large` (`import_line`). */
export class ImportLineTooLarge extends Error {
  readonly code = "too_large";
  readonly reason = "import_line";
  readonly limitBytes = MAX_IMPORT_LINE_BYTES;
  constructor() {
    super("a line of the export file is longer than the limit");
    this.name = "ImportLineTooLarge";
  }
}

/**
 * Steps ① and ②: reads the export file from `body` (NDJSON, the segments one after the other),
 * checks it and replays it into `staging`, an empty storage the host opened for this import.
 * Throws {@link ImportRejected} at the first problem, `replay_failed` when apply stops at an
 * event, {@link ImportLineTooLarge} for a line over the limit; any other failure of writing the
 * staging storage is an internal error that carries nothing of the file. The staging storage is
 * then the host's to discard.
 */
export async function importIntoStaging(o: {
  readonly staging: TenantStore;
  /** The file's bytes, as a request body gives them. */
  readonly body: AsyncIterable<Uint8Array>;
  /** Events per write transaction. */
  readonly batch?: number;
  /**
   * Told of each rebuilt table the replay could not hold to its switch's checksum, as releases up to
   * 0.7.0-rc.0 could leave a log. Not given: such a log is not imported.
   */
  readonly onUnchecked?: (rebuild: UncheckedRebuild) => void;
  /** Told of each group of a derived table the replay went past (../apply/left-behind.ts). */
  readonly onPassed?: (group: PassedGroup) => void;
}): Promise<StagedImport> {
  // Carrying out a deletion again, or replaying, refreshes derived tables: their rules are
  // evaluated, and a host calls this without having opened the tenant to serve.
  await loadRsql();
  if ((await o.staging.read((tx) => readTail(tx))) !== undefined) {
    throw new OpsError("internal", "importIntoStaging: the staging storage is not empty");
  }
  const reader = new ExportFileReader();
  const size = o.batch ?? BATCH;
  let pending: ExportedEvent[] = [];
  const flush = async () => {
    const events = pending;
    pending = [];
    if (events.length > 0) await append(o.staging, events);
  };
  for await (const line of lines(o.body)) {
    const e = reader.line(line);
    if (e === undefined) continue;
    pending.push(e);
    if (pending.length >= size) await flush();
  }
  await flush();
  const s = reader.end();
  let cleared: ClearedStretches;
  try {
    cleared = await o.staging.read(clearedStretches);
  } catch (err) {
    throw stopped(err);
  }
  const actors = new Map<string, number>();
  const left = new LeftBehind();
  const passed: PassedGroup[] = [];
  for (let from = 1; from <= s.upto; from += size)
    await replay(
      o.staging,
      from,
      Math.min(s.upto, from + size - 1),
      s.deletedSlots,
      cleared,
      actors,
      left,
      o.onUnchecked,
      (x) => {
        passed.push(x);
        o.onPassed?.(x);
      },
    );
  return {
    manifest: s.manifest,
    importedUpto: s.upto,
    events: s.events,
    segments: s.segments,
    placeholders: s.placeholders,
    deletedSlots: s.deletedSlots,
    actors,
    passed,
  };
}

/** Appends a batch of checked events as they are, in one transaction. */
async function append(store: TenantStore, events: readonly ExportedEvent[]): Promise<void> {
  try {
    await store.write(async (tx) => {
      for (const e of events) await appendExported(tx, e);
    });
  } catch {
    // The storage's message does not go out: it may quote the file's content.
    throw new OpsError("internal", "the staging storage could not take an event");
  }
}

/**
 * Applies the appended events `from <= seq <= to`, in one transaction, but those of the slots
 * deleted whole (their tombstones apart).
 */
async function replay(
  store: TenantStore,
  from: Seq,
  to: Seq,
  deletedSlots: ReadonlySet<string>,
  cleared: ClearedStretches,
  actors: Map<string, number>,
  leftBehind: LeftBehind,
  onUnchecked: ((rebuild: UncheckedRebuild) => void) | undefined,
  onPassed: ((group: PassedGroup) => void) | undefined,
): Promise<void> {
  try {
    // Of this batch, kept only once it is committed.
    let found: UncheckedRebuild[] = [];
    let passed: PassedGroup[] = [];
    tallyActors(
      actors,
      await store.write(async (tx) => {
        found = [];
        passed = [];
        const events = await readAppended(tx, from, to);
        for (const e of events)
          await applyEvents(tx, [e], {
            deletedSlots,
            clearedStretches: cleared,
            leftBehind,
            onPassed: (x) => passed.push(x),
            ...(onUnchecked === undefined ? {} : { onUnchecked: (x) => found.push(x) }),
          });
        return events.map((e) => e.header["actor"]);
      }),
    );
    for (const x of found) onUnchecked?.(x);
    for (const x of passed) onPassed?.(x);
  } catch (err) {
    throw stopped(err);
  }
}

/** What stopped the replay, as an import says it. */
function stopped(err: unknown): Error {
  // Neither apply's message nor the storage's goes out: they may quote the file's content.
  if (err instanceof ApplyError) {
    // A version string this kernel does not know (09 §1.6) is a file a newer saveslot wrote, as
    // a newer format version is; any other stop is the replay failing.
    return err.reason === "unknown_version"
      ? new ImportRejected("unsupported_format", "an event of a newer version", {
          seq: err.seq,
          kind: "newer_version",
        })
      : new ImportRejected("replay_failed", "apply stopped at this event", { seq: err.seq });
  }
  if (err instanceof ImportRejected) return err;
  return new OpsError("internal", "the staging storage could not take an event");
}

/**
 * The lines of an NDJSON body (09 §8: UTF-8, each line ending in 0x0A), each decoded whole. Only the
 * bytes that came in are searched for a newline, so the work is linear in the body; a line longer
 * than {@link MAX_IMPORT_LINE_BYTES} stops the import as soon as it is. A last line without its
 * newline is taken as it is: a cut file fails the manifest's counts. An empty line goes to the
 * reader, which refuses it as not JSON.
 */
async function* lines(body: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  // A BOM is kept, not stripped: a line starting with one is not its own JCS text (§8).
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const decode = (parts: readonly Uint8Array[], length: number): string => {
    const bytes = new Uint8Array(length);
    let at = 0;
    for (const p of parts) {
      bytes.set(p, at);
      at += p.length;
    }
    try {
      return decoder.decode(bytes);
    } catch {
      throw new ImportRejected("unsupported_format", "the file is not UTF-8");
    }
  };
  let parts: Uint8Array[] = [];
  let length = 0;
  for await (const chunk of body) {
    if (!(chunk instanceof Uint8Array)) {
      throw new OpsError("internal", "importIntoStaging: a body chunk is not bytes");
    }
    let start = 0;
    for (let i = chunk.indexOf(0x0a); i >= 0; i = chunk.indexOf(0x0a, start)) {
      if (length + (i - start) > MAX_IMPORT_LINE_BYTES) throw new ImportLineTooLarge();
      parts.push(chunk.subarray(start, i));
      yield decode(parts, length + (i - start));
      parts = [];
      length = 0;
      start = i + 1;
    }
    if (start < chunk.length) {
      length += chunk.length - start;
      if (length > MAX_IMPORT_LINE_BYTES) throw new ImportLineTooLarge();
      parts.push(chunk.slice(start));
    }
  }
  if (length > 0) yield decode(parts, length);
}
