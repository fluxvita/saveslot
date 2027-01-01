// `verify` over the stored log (docs/zh-CN/spec/03-data-model/02-integrity-and-records.md
// «Integrity and provenance»; 09-event-format §1.5, §3.3, §5.2; 04-contract-types §8.4 `LogVerifyResult`).
// Pure: the caller feeds the event rows in `seq` order and the content rows in any order.
//
// What it reports:
// - The header chain: each stored header text is canonical JCS, its `seq` is the row's, the first
//   event is the genesis event at `seq` 1 with 64 zeros as `prev_hash`, and every later
//   `prev_hash` is the SHA-256 of the previous header text. `seq` runs without gaps except where a
//   `tenant.restored` event explains one (§5.2: `restored_to` is the previous event, its own `seq`
//   is max(`restored_to`, `high_water`) + 1); those gaps are listed, not counted as breaks. The
//   stored `header_hash` must equal the hash of the stored header text: a header changed in place
//   breaks the chain at that event. Only when the hash column was changed with it does the break
//   show at the next event, whose `prev_hash` no longer matches. Only the first break is reported
//   (`broken_at`).
// - Content blocks: a present block whose checksum does not match its bytes, or a block with
//   neither content nor a removal mark, is a mismatch; a block removed by a tombstone is counted
//   apart (§3.3). Positions only, never content.
// - Index columns (02-architecture §8 `log_events`: type, actor, recorded time, operation number and
//   slot from the header; table, row or entity and referenced event from the `target` block):
//   events whose stored columns differ, listed apart and not counted as breaks — the derived index
//   is what is wrong, and it can be recomputed from the header and `target` (02-integrity-and-records
//   «Integrity and provenance»). Positions only.
// - Required blocks (09 §5: the paths every event of its type has): a missing one is a mismatch at
//   that position. When `target` is missing the event's index columns are not checked. A missing
//   optional block cannot be found: nothing in the header says which blocks an event has.
// - Removal marks: `removed_by` must be a `deletion.executed` event whose `positions` list the
//   block; otherwise the block is a mismatch.
// - Content rows whose `seq` has no event are not reported.
// The event rows must be fed before the content rows (removal marks are checked against the
// tombstones seen among the events).

import {
  type EventType,
  GENESIS_PREV_HASH,
  type JsonValue,
  matchPath,
  type Seq,
  VOCABULARY,
  type VocabularyEntry,
} from "@fluxvita/saveslot-contract-core";
import { targetIndex } from "./build.ts";
import { decodeCanonical, sha256Hex } from "./encode.ts";

/** A row or a derived partition with values that are not what the log gives: IDs and names only. */
export interface WrongValueEntry {
  readonly slot: string;
  readonly table: string;
  /** One of the three; none for a derived group that was never registered. */
  readonly row?: string;
  readonly entity?: string;
  readonly partition?: string;
  /** The fields that differ; absent when a whole derived row is there too many or missing. */
  readonly fields?: readonly string[];
  /** Not put right yet: a pending deletion touches the row, or an item of it does not convert. */
  readonly blocked?: "pending_deletion" | "not_convertible";
}

export interface LogVerifyResult {
  readonly events: number;
  readonly chain: { readonly intact: true } | { readonly intact: false; readonly broken_at: Seq };
  readonly checksum_mismatch: readonly { readonly seq: Seq; readonly path: string }[];
  /** Content blocks removed by a tombstone. */
  readonly removed: number;
  /** `seq` gaps a restore left; not breaks. */
  readonly gaps: readonly { readonly after: Seq; readonly before: Seq; readonly restore: Seq }[];
  /** Events whose index columns differ from their header or `target` block; not breaks. */
  readonly index_mismatch: readonly { readonly seq: Seq }[];
  /**
   * Entries deletions carried out before 0.5.0 left behind; not problems. Worked out by
   * `log.verify` (../delete/left-in-entries.ts `entriesLeftBehind`), not by the pure verifier.
   * `failed`: they could not be worked out; the rest of the check stands.
   */
  readonly left_in_entries:
    | { readonly failed: true }
    | {
        readonly owed: readonly {
          readonly seq: Seq;
          readonly path: string;
          readonly item: string;
          readonly deletion?: string;
        }[];
        readonly inconsistent: readonly {
          readonly seq: Seq;
          readonly path: string;
          readonly item: string;
        }[];
      };
  /**
   * Copies of a value deletions carried out left behind; not problems. Worked out by `log.verify`
   * (../delete/left-values.ts `valuesLeftBehind`), `failed` as above.
   */
  readonly left_values:
    | { readonly failed: true }
    | { readonly left: readonly LeftValue[]; readonly untold: readonly LeftValue[] };
  /**
   * Blocks carried-out deletions of earlier versions had to clear and did not; not problems. Worked
   * out by `log.verify` (../delete/left-blocks.ts `blocksLeftBehind`), `failed` as above.
   */
  readonly left_blocks:
    | { readonly failed: true }
    | {
        readonly left: readonly {
          readonly seq: Seq;
          readonly path: string;
          readonly kind: "group_key" | "decision";
          readonly deletion: string;
        }[];
      };
  /**
   * Version cells that still hold what a deletion carried out removed; not problems of the log.
   * Worked out by `log.verify` (../delete/left-cells.ts `cellsLeftBehind`), `failed` as above.
   */
  readonly left_cells:
    | { readonly failed: true }
    | { readonly left: readonly LeftCellEntry[]; readonly total: number };
  /**
   * Values that read as something other than what the log gives; not problems of the log. Worked out
   * by `log.verify` (../ops/wrong-values.ts). `failed`: as for `left_in_entries`. `unchecked`: the
   * derived tables whose rule could not be evaluated on the data as it is.
   */
  readonly values:
    | { readonly failed: true }
    | {
        readonly wrong: readonly WrongValueEntry[];
        readonly wrong_total: number;
        readonly unchecked?: readonly { readonly slot: string; readonly table: string }[];
      };
  /**
   * Periods where a deletion let a choice made in a conflict stand over another write; none is wrong
   * by itself. Worked out by `log.verify` (../ops/covered-periods.ts), `failed` as above. `certain`:
   * how many are; the others are counted (`total`) and `periods` given, with values, only when asked for.
   */
  readonly covered:
    | { readonly failed: true }
    | {
        readonly certain: number;
        readonly total?: number;
        readonly periods?: readonly CoveredPeriodEntry[];
      };
}

/** A copy of a deleted value: the block, and what kind of copy it is. */
export interface LeftValue {
  readonly seq: Seq;
  readonly path: string;
  readonly copy: "carried" | "results" | "restated" | "entries";
}

/** A version cell whose value a deletion carried out removed, by IDs only. */
export interface LeftCellEntry {
  readonly table: string;
  /** Row or entity ID. */
  readonly row: string;
  readonly field: string;
  /** The event whose block gave the value, and the deletion that cleared it. */
  readonly seq: Seq;
  readonly deletion: string;
}

/** A period where a deletion let a choice made in a conflict stand over another write. */
export interface CoveredPeriodEntry {
  readonly slot: string;
  readonly table: string;
  readonly entity: string;
  /** The slot's schema version and the entity's `ver` now, for writing the value again. */
  readonly sv: number;
  readonly ver: string;
  readonly field: string;
  readonly valid: { readonly from: string; readonly to: string | null };
  readonly deletion: string;
  /** What reads there now; null: empty. */
  readonly now: JsonValue;
  /** The write covered: its operation, when it was recorded, and its value there. */
  readonly covered: { readonly seq: number; readonly at: string; readonly value: JsonValue };
  /** False: not shown for the whole period; the choice may have given some of these days before. */
  readonly certain: boolean;
  /** The field was converted after the write: its value is as written, in the form of then. */
  readonly converted_since?: true;
}

/** What the pure verifier gives: the result without the parts that need the store. */
export type LogCheckResult = Omit<
  LogVerifyResult,
  "left_in_entries" | "left_values" | "left_blocks" | "left_cells" | "values" | "covered"
>;

/** One row of `log_events`, with the `target` block's stored text (null when absent or removed). */
export interface StoredEventRow {
  readonly seq: Seq;
  readonly header: string;
  readonly header_hash: string;
  readonly type: string;
  readonly actor: string;
  readonly at: string;
  readonly op: Seq;
  readonly slot: string | null;
  readonly target_table: string | null;
  readonly target_row: string | null;
  readonly target_event: Seq | null;
  readonly target_body: string | null;
  /** Paths of every content row of this event, present or removed. */
  readonly paths: readonly string[];
  /** `deletion.executed` only: the stored text of its `positions` block (null when absent). */
  readonly positions_body: string | null;
}

/** One row of `log_content`. */
export interface StoredBlockRow {
  readonly seq: Seq;
  readonly path: string;
  readonly body: string | null;
  readonly checksum: string | null;
  readonly removed_by: Seq | null;
  /**
   * Its event's header `slot` and type: a block a whole slot's tombstone cleared is checked by
   * them (09 §5.9 «Deleting a whole slot»), having no position of its own.
   */
  readonly event_slot: string | null;
  readonly event_type: string;
}

/**
 * The header chain (09 §1.5, §5.2), fed one header at a time in `seq` order: whether each header
 * links to the one before, and the `seq` gaps restores explain. Shared by `verify` over the stored
 * log and the check of an export file as an import reads it.
 */
export class HeaderChain {
  private prev: { seq: Seq; hash: string } | undefined;
  private readonly gapList: { after: Seq; before: Seq; restore: Seq }[] = [];

  /**
   * Whether the header `h`, whose JCS text hashes to `hash`, links to the previous one, the first
   * being the genesis event at `seq` 1. Records a restore's gap. The header becomes the previous
   * one either way.
   */
  link(seq: Seq, h: Readonly<Record<string, unknown>>, hash: string): boolean {
    const linked = this.linked(seq, h);
    this.prev = { seq, hash };
    return linked;
  }

  /** Makes the header the previous one without looking at its link (it is already a break). */
  pass(seq: Seq, hash: string): void {
    this.prev = { seq, hash };
  }

  /** `seq` gaps a restore left; not breaks. */
  get gaps(): readonly { readonly after: Seq; readonly before: Seq; readonly restore: Seq }[] {
    return this.gapList;
  }

  private linked(seq: Seq, h: Readonly<Record<string, unknown>>): boolean {
    const prev = this.prev;
    if (prev === undefined) {
      return seq === 1 && h["type"] === "tenant.genesis" && h["prev_hash"] === GENESIS_PREV_HASH;
    }
    if (h["prev_hash"] !== prev.hash) return false;
    if (seq === prev.seq + 1) {
      // 09 §5.2: an import's event follows the last imported event.
      return h["type"] !== "tenant.imported" || h["imported_upto"] === prev.seq;
    }
    if (h["type"] !== "tenant.restored") return false;
    const restoredTo = h["restored_to"];
    const highWater = h["high_water"];
    if (typeof restoredTo !== "number" || typeof highWater !== "number") return false;
    if (restoredTo !== prev.seq || seq !== Math.max(restoredTo, highWater) + 1) return false;
    this.gapList.push({ after: prev.seq, before: seq, restore: seq });
    return true;
  }
}

/**
 * Whether a block is a metadata block (09 §1.1: its kind in the vocabulary, by its event's type and
 * its path). A block the vocabulary does not know is taken as data: whatever may hold content is
 * never treated as metadata.
 */
export const isMetaBlock = (type: string, path: string): boolean =>
  matchPath(type, path)?.kind === "meta";

/** The paths every event of this type has (09 §5); none for a type the vocabulary does not know. */
export function requiredPaths(type: unknown): readonly string[] {
  const entries = (
    typeof type === "string" && Object.hasOwn(VOCABULARY, type) ? VOCABULARY[type as EventType] : []
  ) as readonly VocabularyEntry[];
  return entries.filter((e) => e.always).map((e) => e.path);
}

/** The positions a tombstone's `positions` block lists, as `seq/path`; malformed items are left out. */
export function tombstonePositions(positions: unknown): Set<string> {
  const listed = new Set<string>();
  if (Array.isArray(positions)) {
    for (const a of positions) {
      if (a !== null && typeof a === "object" && !Array.isArray(a)) {
        const { seq, path } = a as Record<string, unknown>;
        if (typeof seq === "number" && typeof path === "string") listed.add(`${seq}/${path}`);
      }
    }
  }
  return listed;
}

export class LogVerifier {
  private count = 0;
  private readonly chain = new HeaderChain();
  private brokenAt: Seq | undefined;
  private readonly mismatches: { seq: Seq; path: string }[] = [];
  private removedCount = 0;
  private readonly indexMismatch: { seq: Seq }[] = [];
  /** Tombstone `seq` → the positions it lists, as `seq/path`. */
  private readonly tombstones = new Map<Seq, Set<string>>();
  /** A whole slot's tombstone `seq` → its slot and `upto` (09 §5.9 «Deleting a whole slot»). */
  private readonly slotTombstones = new Map<Seq, { readonly slot: string; readonly upto: Seq }>();
  /** A wholly deleted slot → the highest `upto` its tombstones name. */
  private readonly slotUpto = new Map<string, Seq>();

  /** Feeds the next event row; rows must come in ascending `seq`. */
  addEvent(row: StoredEventRow): void {
    this.count++;
    const hash = sha256Hex(row.header);
    const decoded = decodeCanonical(row.header);
    const h =
      decoded !== undefined &&
      decoded !== null &&
      typeof decoded === "object" &&
      !Array.isArray(decoded)
        ? (decoded as Record<string, unknown>)
        : undefined;
    // A header that is not canonical JCS, or whose stored hash or `seq` is not its own, is a
    // break without its link being looked at; the next header links to its hash all the same.
    if (h === undefined || row.header_hash !== hash || h["seq"] !== row.seq) {
      this.chain.pass(row.seq, hash);
      this.brokenAt ??= row.seq;
    } else if (!this.chain.link(row.seq, h, hash)) {
      this.brokenAt ??= row.seq;
    }
    const type = h?.["type"];
    const present = new Set(row.paths);
    let targetMissing = false;
    for (const path of requiredPaths(type)) {
      if (!present.has(path)) {
        this.mismatches.push({ seq: row.seq, path });
        if (path === "target") targetMissing = true;
      }
    }
    // A header that is not canonical JCS breaks the chain; its index columns cannot be checked,
    // nor can they when the `target` block they come from is missing.
    if (h !== undefined && !targetMissing && !this.indexMatches(row, h)) {
      this.indexMismatch.push({ seq: row.seq });
    }
    if (type === "deletion.executed") {
      const t = row.target_body === null ? undefined : decodeCanonical(row.target_body);
      const upto =
        t !== null && typeof t === "object" && !Array.isArray(t)
          ? (t as Record<string, unknown>)["upto"]
          : undefined;
      if (typeof upto === "number" && row.slot !== null) {
        this.slotTombstones.set(row.seq, { slot: row.slot, upto });
        this.slotUpto.set(row.slot, Math.max(upto, this.slotUpto.get(row.slot) ?? 0));
      }
      this.tombstones.set(
        row.seq,
        tombstonePositions(
          row.positions_body === null ? undefined : decodeCanonical(row.positions_body),
        ),
      );
    }
  }

  private indexMatches(row: StoredEventRow, h: Record<string, unknown>): boolean {
    const op = typeof h["op"] === "number" ? h["op"] : h["seq"];
    const target = targetIndex(
      row.target_body === null ? undefined : decodeCanonical(row.target_body),
    );
    return (
      row.type === h["type"] &&
      row.actor === h["actor"] &&
      row.at === h["at"] &&
      row.op === op &&
      row.slot === (h["slot"] ?? null) &&
      row.target_table === target.table &&
      row.target_row === target.row &&
      row.target_event === target.event
    );
  }

  /**
   * Feeds a content row, in any order, once every event row is fed: a block a whole slot's
   * tombstone should have cleared is known by the tombstones.
   */
  addBlock(row: StoredBlockRow): void {
    if (row.removed_by !== null) {
      const whole = this.slotTombstones.get(row.removed_by);
      const listed =
        whole !== undefined
          ? row.event_slot === whole.slot &&
            row.seq <= whole.upto &&
            !isMetaBlock(row.event_type, row.path)
          : (this.tombstones.get(row.removed_by)?.has(`${row.seq}/${row.path}`) ?? false);
      if (row.body === null && row.checksum === null && listed) this.removedCount++;
      else this.mismatches.push({ seq: row.seq, path: row.path });
      return;
    }
    if (row.body === null || row.checksum === null || sha256Hex(row.body) !== row.checksum) {
      this.mismatches.push({ seq: row.seq, path: row.path });
      return;
    }
    // A data block of a wholly deleted slot, up to the tombstone's `upto`, still held: the
    // tombstone left it uncleared (09 §5.9 «Deleting a whole slot»).
    const upto = row.event_slot === null ? undefined : this.slotUpto.get(row.event_slot);
    if (upto !== undefined && row.seq <= upto && !isMetaBlock(row.event_type, row.path))
      this.mismatches.push({ seq: row.seq, path: row.path });
  }

  result(): LogCheckResult {
    return {
      events: this.count,
      chain:
        this.brokenAt === undefined
          ? { intact: true }
          : { intact: false, broken_at: this.brokenAt },
      checksum_mismatch: [...this.mismatches].sort((a, b) =>
        a.seq !== b.seq ? a.seq - b.seq : a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
      ),
      removed: this.removedCount,
      gaps: [...this.chain.gaps],
      index_mismatch: [...this.indexMismatch],
    };
  }
}
