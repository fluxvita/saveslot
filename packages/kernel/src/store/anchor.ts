// The anchor store port (docs/zh-CN/spec/02-architecture.md §8 «Anchor storage»;
// entries: docs/zh-CN/spec/03-data-model/03-deletion.md «deletion register», «连接状态：恢复备份不让吊销与范围
// 变化失效»).
//
// The anchor store keeps what must be remembered after a tenant's storage is replaced as a whole:
// the deletion registry, the connection state, the `seq` high water mark, the restore count, and the "restore in progress"
// and "import in progress" markers. It must be stored and backed up separately from the tenant
// storage. Every write must be durable before the returned promise resolves.

/** Tenant ID (`tn_…`). */
export type TenantId = string;
/** Deletion ID; the same as the pending item ID of the deletion (`pi_…`). */
export type DeletionId = string;
/** Restore ID (`rs_…`). */
export type RestoreId = string;
/** Import ID: names the staging storage and pairs with the "import in progress" marker; not in any event. */
export type ImportId = string;
/** Log position. */
export type Seq = number;
/** UTC instant with millisecond precision, e.g. `2026-11-10T04:41:07.123Z`. */
export type Instant = string;

/**
 * Registry entry state.
 * - `intent`: written before the tenant transaction; whether that transaction committed is unknown.
 * - `pending`: confirmed, waiting to be executed.
 * - `cancelled`: cancelled within the grace period.
 * - `executed`: physically deleted.
 */
export const DELETION_ENTRY_STATES = ["intent", "pending", "cancelled", "executed"] as const;
export type DeletionEntryState = (typeof DELETION_ENTRY_STATES)[number];

/**
 * The deletion kinds this release reads and writes: privacy deletion by source data. A whole slot's
 * deletion (`slot`, 03-deletion «An entry for a whole-slot deletion») has its entry's shape here and
 * is read and written as well; evidence deletion comes later.
 */
export const DELETION_KINDS = ["privacy"] as const;
export type DeletionKind = (typeof DELETION_KINDS)[number] | "slot";

/** Opaque address of a content block: `(seq, path)`. Paths never contain user content. */
export interface BlockPosition {
  readonly seq: Seq;
  readonly path: string;
}

/** One other deletion of a slot, as a whole slot's entry lists it: its ID and kind. */
export interface ListedDeletionRef {
  readonly deletion: DeletionId;
  readonly kind: DeletionKind;
}

/**
 * One deletion in the registry. Stores no content: only IDs, kind, state, due time, the seq of
 * the confirmation event, and the opaque positions of the deleted sources and content blocks.
 * A whole slot's entry (`kind: "slot"`) has no sources or positions (both empty), and has its
 * `slotId` and `deletions` (03-deletion «An entry for a whole-slot deletion»); no other entry has
 * either.
 */
/** A deleted source: the `seq` of its `source.recorded` event, and its ID (`s_…`). */
export interface DeletedSource {
  readonly seq: Seq;
  readonly id: string;
}

/**
 * An event a deletion lists positions in, told from another timeline's under the same `seq` by the
 * hash of its header: each header has the hash of the one before, so logs with the same hash at a
 * `seq` are the same up to there. A header has no content and stays when content is erased.
 */
export interface ListedEvent {
  readonly seq: Seq;
  /** Of the event's header, as the next event's `prev_hash` has it (09-event-format §2.1). */
  readonly hash: string;
  /** The blocks listed in it, ascending. */
  readonly paths: readonly string[];
}

export interface DeletionEntry {
  readonly deletion: DeletionId;
  readonly kind: DeletionKind;
  readonly state: DeletionEntryState;
  /** Due time of the physical deletion. Authoritative: restore keeps the registry's value. */
  readonly dueAt: Instant;
  /**
   * A held deletion's: not carried out before this instant, its due time passed or not
   * (03-deletion «A held deletion»). On a privacy deletion's `pending` entry only; gone with any
   * change of state (`inState`). Read by this release, never set by it.
   */
  readonly heldUntil?: Instant;
  /**
   * `seq` of the `deletion.confirmed` event. Every state has it: entries are written under the
   * tenant's serial write lock, so the seq the confirmation event will get is known when the
   * `intent` entry is written.
   */
  readonly confirmedSeq: Seq;
  /** The deleted source data, by the `seq` of their `source.recorded` events. */
  readonly sources: readonly Seq[];
  /**
   * The IDs of `sources` (03-deletion «Source data is recognized by its ID»): a `seq` alone may be
   * another source's in a log of another timeline. Ascending by `seq`; one of `sources` not in it, or
   * all with the key absent, is of an entry an earlier release wrote whose ID is not known. Never on a
   * whole slot's entry. Written only for a tenant at storage format 8 or later.
   */
  readonly sourceIds?: readonly DeletedSource[];
  /** The content blocks the deletion removes at expiry. */
  readonly positions: readonly BlockPosition[];
  /**
   * The events of `positions`, and of every list the entry had before on another timeline
   * (03-deletion «Listed positions are recognized by their events»), by `seq`, then hash; no pair
   * twice. Not of the confirmation itself, whose hash is not known as the entry is written. Absent
   * where it is not known which timeline `positions` is of: an entry of an earlier release. Never on
   * a whole slot's entry. Written only for a tenant at storage format 9 or later.
   */
  readonly places?: readonly ListedEvent[];
  /**
   * The "absent at restore" mark (03-deletion «Absent at restore»): the restore count of the restore that
   * found no such deletion in the restored log and left this entry `cancelled` or `executed`. An
   * open takes `cancelled` / `executed` with no such deletion in the log as consistent only when the
   * log has the `tenant.restored` of this count. A whole slot's entry `executed` with it, and those of
   * the deletions it lists: the restored log had no such slot, and the restore made its tombstone up;
   * nothing was carried out, and `dueAt` is still when it would be. Written only by the restore flow;
   * absent on every other entry.
   */
  readonly absentAtRestore?: number;
  /**
   * The restore that wrote this entry while confirming an `intent` entry again (03-deletion
   * «In the restore procedure the register is authoritative and fills in the log»): its restore count, with the due time it gave. A re-entry of the same
   * restore keeps that due time while it has not passed. Written only by the restore flow, and gone
   * once the entry is `pending`.
   */
  readonly confirmedAtRestore?: number;
  /** A whole slot's entry only: the slot (`sl_…`). */
  readonly slotId?: string;
  /**
   * A whole slot's entry only: every other deletion of the slot at its confirmation, of both kinds,
   * cancelled ones included, as the confirmation event's `deletions` lists them (09 §5.9): taken
   * from the log wherever the entry is built from it, never worked out again. No `upto`: the
   * tombstone's position is taken from the confirmation event alone.
   */
  readonly deletions?: readonly ListedDeletionRef[];
}

/** A connection's or a member's state, as `principals` has it. */
export const PRINCIPAL_STATES = ["active", "revoked", "disabled"] as const;
export type PrincipalState = (typeof PRINCIPAL_STATES)[number];

/**
 * The latest state of a connection or a member (03-deletion «Connection state»): kept for each the
 * log has a `principal.revoked` or `principal.scope_changed` of. No name, no content.
 */
export interface PrincipalEntry {
  /** The ID of the connection (`ci_…`) or the member (`mb_…`). */
  readonly principal: string;
  readonly state: PrincipalState;
  readonly scopes: readonly string[];
  /** Slot IDs, ascending. Absent: all slots, including later ones. */
  readonly slots?: readonly string[];
}

/** Everything the anchor store holds for one tenant. */
export interface Anchor {
  readonly deletions: readonly DeletionEntry[];
  /** The connection state, one entry per connection or member, in the order first written. */
  readonly principals: readonly PrincipalEntry[];
  /** Highest `seq` known to have been allocated. Never decreases; never above the committed log end. */
  readonly highWater: Seq;
  /** Restore count; starts at 0, +1 on each restore and on import. */
  readonly restoreCount: number;
  /** Set while a restore is in progress; the restore flow re-enters on it. */
  readonly restoreInProgress?: RestoreId;
  /** Set while an import is in progress; `openTenant` checks it first. */
  readonly importInProgress?: ImportId;
}

/**
 * Why an anchor store refused or failed an operation. `code` is stable; the message is for people
 * and never carries the stored content.
 * - `invalid_entry`: a deletion entry, connection state, seq or count given to a write is not of the port's shape.
 * - `not_in_progress`: `endRestore` / `endImport` / `abortImport` with no such marker, or with
 *   another ID.
 * - `import_refused`: `beginImport` on an anchor that is not empty.
 * - `corrupt`: the stored anchor cannot be read (implementation).
 * - `too_new`: the stored anchor holds a deletion entry a newer release wrote, of a kind or with a
 *   key this version does not know: the tenant is refused as newer, as a store of a newer format
 *   is (02-architecture §8), never read without the entry.
 * - `conflict`: another writer changed the stored anchor (implementation).
 */
export type AnchorStoreErrorCode =
  | "invalid_entry"
  | "not_in_progress"
  | "import_refused"
  | "corrupt"
  | "too_new"
  | "conflict";

export class AnchorStoreError extends Error {
  readonly code: AnchorStoreErrorCode;
  constructor(code: AnchorStoreErrorCode, message: string, opts: { cause?: unknown } = {}) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = "AnchorStoreError";
    this.code = code;
  }
}

/**
 * The anchor store port. The high water mark never decreases on any path: `advanceHighWater`,
 * `endRestore` and `endImport` each keep the larger of the stored and the given value.
 */
export interface AnchorStore {
  /** The tenant's anchor; a tenant never written has the empty anchor (no entries, 0, 0). */
  read(tenant: TenantId): Promise<Anchor>;
  /** Adds an entry or replaces the entry with the same deletion ID as a whole. */
  putDeletion(tenant: TenantId, entry: DeletionEntry): Promise<void>;
  /**
   * Adds the connection state of each entry's principal, or replaces it as a whole: all of them in
   * one write, or none. An empty list writes nothing; a principal given twice, or any entry not of
   * the port's shape, is refused (`invalid_entry`). Written before the tenant transaction that
   * records the changes commits.
   */
  putPrincipals(tenant: TenantId, entries: readonly PrincipalEntry[]): Promise<void>;
  /** Removes the entry with this deletion ID; nothing when there is none. */
  removeDeletion(tenant: TenantId, deletion: DeletionId): Promise<void>;
  /** Only increases; a lower value is ignored. */
  advanceHighWater(tenant: TenantId, seq: Seq): Promise<void>;
  /**
   * Sets "restore in progress" and increments the restore count. If a restore is already in
   * progress, returns the anchor unchanged.
   */
  beginRestore(tenant: TenantId, restore: RestoreId): Promise<Anchor>;
  /**
   * Clears "restore in progress" and advances the high water mark to `highWater` (never lowers
   * it). `not_in_progress` when no restore, or another restore, is in progress.
   */
  endRestore(tenant: TenantId, restore: RestoreId, highWater: Seq): Promise<void>;
  /**
   * Sets "import in progress". Refused (`import_refused`) when the anchor is not empty: any
   * deletion entry or connection state, a non-zero restore count, or any in-progress marker, including this import's.
   */
  beginImport(tenant: TenantId, importId: ImportId): Promise<void>;
  /**
   * Writes, in one durable write, the deletion entries derived from the imported log, the high
   * water mark (never lowering it) and the restore count, and clears the marker. Writes no
   * connection state: the next opening's correction makes it from the imported log.
   * `not_in_progress` when no import, or another import, is in progress.
   */
  endImport(
    tenant: TenantId,
    importId: ImportId,
    r: {
      readonly deletions: readonly DeletionEntry[];
      readonly highWater: Seq;
      readonly restoreCount: number;
    },
  ): Promise<void>;
  /**
   * Clears only the "import in progress" marker, writes no entries (rollback). Nothing when no
   * import is in progress (re-entry may call it twice); `not_in_progress` for another import.
   */
  abortImport(tenant: TenantId, importId: ImportId): Promise<void>;
}
