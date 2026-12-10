// A whole event (header + content blocks) and the export file shapes
// (docs/zh-CN/spec/09-event-format.md §1.1, §3.3, §8).

import type { EventType } from "./enums.ts";
import type { EventHeaders } from "./header.ts";
import type { Hash, Instant, ItemId, JsonValue, Seq, SlotId, TenantId } from "./values.ts";
import type { EventBlocks, OptionalBlocks, RequiredBlocks } from "./vocabulary.ts";

/** An event of type `T` with all of its blocks present. */
export interface EventOf<T extends EventType> {
  readonly header: EventHeaders[T];
  readonly blocks: EventBlocks<T>;
}

/** Any v1 event. */
export type Event = { [T in EventType]: EventOf<T> }[EventType];

// --- §3.3 block states as written in an export file ---------------------------------------------

/** A present block: its content and checksum (SHA-256 of the content's JCS bytes). */
export interface PresentBlock<V = JsonValue> {
  readonly v: V;
  readonly sum: Hash;
}

/** A block cleared by a tombstone: the tombstone's `seq`. No content, checksum or length. */
export interface RemovedBlock {
  readonly removed_by: Seq;
}

/** A block pending deletion, exported as a placeholder: the earliest confirming deletion's `seq`. */
export interface PendingDeletionBlock {
  readonly pending_deletion: Seq;
}

export type ExportBlockState<V = JsonValue> = PresentBlock<V> | RemovedBlock | PendingDeletionBlock;

// --- §8 export file ---------------------------------------------------------------------------

/**
 * A whole-slot deletion an export lists (§8 `slot_deletions`): executed (`executed` its tombstone's
 * `seq`), or pending and written as placeholders in this segment.
 */
export type ExportSlotDeletion = {
  readonly deletion: ItemId;
  readonly slot_id: SlotId;
  /** The `seq` of its confirmation event. */
  readonly confirmed: Seq;
  /** The confirmation's `target.upto`. */
  readonly covers_upto: Seq;
} & ({ readonly state: "executed"; readonly executed: Seq } | { readonly state: "pending" });

/** First line of an export file. */
export interface ExportManifest {
  /** 2 for a file with `slot_deletions`, 1 otherwise. */
  readonly saveslot_export: 1 | 2;
  /** Current tenant ID: from the latest `tenant.genesis` or `tenant.imported`. */
  readonly tenant_id: TenantId;
  /**
   * The lowest event format version covering every event in this file (§1.7, §8): the highest one
   * any of them belongs to; 1 for a segment with no event.
   */
  readonly event_format: number;
  readonly restore_count: number;
  /** Continuation files only: the file holds events with `seq` greater than this. */
  readonly after?: Seq;
  readonly upto: Seq;
  /** The hash of the header at `upto` (§2.1, as `prev_hash` writes it). */
  readonly upto_hash: string;
  readonly events: number;
  readonly exported_at: Instant;
  readonly pending_deletions: "placeholder" | "included";
  /** Only when there are slots deleted whole, ascending by `confirmed`. */
  readonly slot_deletions?: readonly ExportSlotDeletion[];
}

/** Block states of an export line: blocks every event of the type has are required. */
export type ExportBlocksOf<T extends EventType> = {
  readonly [P in keyof RequiredBlocks<T>]: ExportBlockState<RequiredBlocks<T>[P]>;
} & {
  readonly [P in keyof OptionalBlocks<T>]?: ExportBlockState<NonNullable<OptionalBlocks<T>[P]>>;
};

/**
 * One event line of an export file, typed by event type. `c` is absent when the event has no
 * blocks, so it is required for types with blocks every event has.
 */
export type ExportEventLineOf<T extends EventType> = {
  readonly h: EventHeaders[T];
} & ([keyof RequiredBlocks<T>] extends [never]
  ? { readonly c?: ExportBlocksOf<T> }
  : { readonly c: ExportBlocksOf<T> });

/** Any event line of an export file. */
export type ExportEventLine = { [T in EventType]: ExportEventLineOf<T> }[EventType];
