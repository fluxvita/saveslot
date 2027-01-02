// What apply plans: the changes an event makes to the materialized state, and why apply stops.

import type {
  CompiledBaseTable,
  CompiledSchema,
  FieldId,
  FieldValue,
  Seq,
} from "@fluxvita/saveslot-contract-core";
import type { SqlValue } from "../store/ports.ts";
import type { TableMap } from "./convert.ts";

/** Where a switch's constant `backfill` gave a value, as its event records it (09 §5.5). */
export interface Backfill {
  /** Event and timeless tables (`backfill_rows/<t>/<f>/<n>`): by field, the rows. */
  readonly rows: ReadonlyMap<FieldId, ReadonlySet<string>>;
  /**
   * State tables (`backfill/<t>/<f>/<n>`, the blocks a deletion removed left out): by entity, its
   * stretches in block order.
   */
  readonly stretches: ReadonlyMap<
    string,
    readonly { readonly field: FieldId; readonly from: string; readonly to: string | null }[]
  >;
  /** The constant of each field filled, as the new version has it. */
  readonly values: ReadonlyMap<FieldId, FieldValue>;
}

export type ApplyErrorReason =
  /** Not a valid event at a format version the kernel knows (§1.6). */
  | "invalid"
  /** A block shape the parser cannot check yet. */
  | "unsupported"
  /** A format version newer than the kernel knows, or a version string it does not know (§1.6). */
  | "unknown_version"
  /** A type, or a form of one, apply does not implement yet. */
  | "not_implemented"
  /** The event does not fit the state: an unknown principal, a principal registered twice. */
  | "inconsistent";

/** apply stopped. An internal error to the caller: the log is ahead of what this kernel can apply. */
export class ApplyError extends Error {
  override readonly name = "ApplyError";
  readonly reason: ApplyErrorReason;
  readonly seq: Seq;
  constructor(reason: ApplyErrorReason, seq: Seq, message: string) {
    super(`apply stopped at seq ${seq}: ${message}`);
    this.reason = reason;
    this.seq = seq;
  }
}

/**
 * A rebuild at a switch that could not be made (08-schema-migration «Failure and crash»): a value that does
 * not convert (`build`), or a rebuilt table that does not match its `tables/<t>` (`verify`). An
 * `ApplyError` like any other to a caller replaying the log; a migration's build records it as
 * `schema.migration_failed` (`build_failed`, `verify_failed`).
 */
export class RebuildFailed extends ApplyError {
  readonly failure: "build" | "verify";
  constructor(failure: "build" | "verify", seq: Seq, message: string) {
    super("inconsistent", seq, message);
    this.failure = failure;
  }
}

/**
 * A row a deletion or a cancellation touches changes where its event lists no change. An
 * `ApplyError` like any other; a cancellation told so looks whether the row's version cells are
 * what the log gives (./from-log.ts).
 */
export class RowChangesUnlisted extends ApplyError {
  constructor(seq: Seq, message: string) {
    super("inconsistent", seq, message);
  }
}

/**
 * The detail of the `internal` error a caller raises when apply stops: `not_implemented` as such
 * (the service layer gives it as `not_in_this_version`), any other stop as `inconsistent`, apply's
 * own reason kept beside it for the logs. An `internal` error's detail never reaches a surface.
 */
export const internalDetailOf = (e: ApplyError) =>
  ({
    reason: e.reason === "not_implemented" ? "not_implemented" : "inconsistent",
    apply_reason: e.reason,
    seq: e.seq,
  }) as const;

/** A row of `principals`, as apply writes it. JSON columns hold JCS text. */
export interface PrincipalRow {
  readonly id: string;
  readonly kind: "user" | "connection" | "member" | "system";
  readonly name: string | null;
  readonly scopes: string | null;
  readonly slots: string | null;
  readonly via: string | null;
  readonly client: string | null;
  readonly state: "active" | "revoked" | "disabled";
  readonly registered_seq: Seq;
  /** A connection's issuer: the user principal or the member that registered it. */
  readonly issuer: string | null;
}

/** A row of `pending_items`. */
export interface ItemRow {
  readonly id: string;
  readonly type: string;
  readonly slot_id: string | null;
  readonly target_table: string | null;
  readonly target_row: string | null;
  readonly state: "open";
  readonly version_op: Seq;
}

/** A row of `flags`. `fields` is the JCS of the item's unit. */
export interface FlagRow {
  readonly table_id: string;
  readonly row_id: string;
  readonly flag: string;
  readonly item_id: string;
  readonly fields: string | null;
  /** JCS of the item's spans, `[{from, to?}, …]` (`scope_valid`); none on other tables. */
  readonly spans: string | null;
}

/** Where an entry block of an item is: `pending_entries`. */
export interface EntryRef {
  readonly item: string;
  readonly n: number;
  readonly seq: Seq;
  readonly path: string;
}

/** A row of `block_deps`: block `path` of event `seq` depends on a contribution. */
export interface BlockDepRow {
  readonly seq: Seq;
  readonly path: string;
  readonly n: number;
  readonly dep_event: Seq;
  /** Field ID, or `existence`. */
  readonly dep_field: string;
  readonly dep_k: number;
  readonly dep_kind: "deps" | "carried";
}

/** A row of `premise_decls`. JSON columns hold JCS text. */
export interface PremiseDeclRow {
  readonly op: Seq;
  readonly op_index: number;
  readonly decl_index: number;
  readonly dep_table: string;
  readonly dep_row: string;
  readonly target_table: string;
  readonly target_row: string;
  readonly fields: string | null;
  readonly range_kind: string;
  readonly valid: string | null;
  readonly seen_op: Seq;
  readonly seen_restore_count: number;
  readonly state: "current" | "changed";
  readonly reason: string | null;
  readonly since: Seq | null;
  readonly declarer: string;
}

/** A row of `premise_edges`: on item (event, field or `existence`, k), the declaration in force for `target`. */
export interface PremiseEdgeRow {
  readonly item_event: Seq;
  readonly field_id: string;
  readonly k: number;
  /** A premise target's row or entity ID; `*` for a clearing entry. */
  readonly target: string;
  readonly decl_op: Seq;
  readonly decl_op_index: number;
  /** Null for a clearing entry: it points at the clearing op. */
  readonly decl_index: number | null;
}

/** A state change of one declaration (`premise.changed`). */
export interface PremiseStateChange {
  readonly op: Seq;
  readonly op_index: number;
  readonly decl_index: number;
  readonly state: "current" | "changed";
  readonly reason: string | null;
  readonly since: Seq | null;
}

/** A physical table of a base table (its business table's name), as a tombstone clears it. */
export interface PhysicalTable {
  readonly name: string;
  readonly timeless: boolean;
  /** A state table: its business table is by `entity_id`, not `row_id`. */
  readonly state: boolean;
  /** The `schema.switched` that built the next one: the table is written to no more since. */
  readonly retired?: Seq;
}

/** One change to the materialized state. */
export type Change =
  | { readonly kind: "principal_insert"; readonly row: PrincipalRow }
  | { readonly kind: "principal_rename"; readonly id: string; readonly name: string | null }
  /** `accountDeleted`: at `v` = 3, a member or a connection a member issued only. */
  | {
      readonly kind: "principal_revoke";
      readonly id: string;
      readonly actor: string;
      readonly accountDeleted: boolean;
    }
  /**
   * `principal.scope_changed`: the principal's scopes and slot range, as the event's `principal`
   * block gives them (canonical JSON; `slots` null: all slots).
   */
  | {
      readonly kind: "principal_scope_change";
      readonly id: string;
      readonly scopes: string;
      readonly slots: string | null;
    }
  /** `tenant.imported`: every active principal registered before it is disabled, `system` aside. */
  | { readonly kind: "principals_disable" }
  /** `tenant.imported`: its user, registered by it or already by the imported log, is active. */
  | { readonly kind: "principal_import_user"; readonly row: PrincipalRow }
  | { readonly kind: "tenant_id"; readonly tenant_id: string }
  /** The request key index (§5.1 `request_key`, `idempotency`): the key now names this operation. */
  | {
      readonly kind: "request_key";
      readonly key: string;
      readonly op: Seq;
      readonly at: string;
      readonly fingerprint: string | null;
    }
  /** §5.6 */
  | {
      readonly kind: "source";
      readonly seq: Seq;
      readonly source_id: string;
      readonly source_kind: string;
      readonly level: string;
      readonly slot: string;
    }
  | {
      readonly kind: "slot_insert";
      readonly id: string;
      readonly name: string;
      readonly timezone: string;
    }
  | {
      readonly kind: "slot_policy";
      readonly id: string;
      readonly seq: Seq;
      readonly policy_version: number;
      /** A change of the policy (`policy.set`): the slot exists and is at the version before. */
      readonly change: boolean;
    }
  /** Physical tables of a version, from its compiled definition. */
  | {
      readonly kind: "ddl";
      readonly sql: string;
      /** The tables it makes that restricted SQL may name: not the version tables. */
      readonly read: readonly string[];
    }
  /**
   * Physical tables dropped, one statement each: with `ApplyOptions.dropWaitMs`, through the
   * store's `execBounded`, waiting at most that long in all for the reads using them (other
   * processes' on PostgreSQL); else one `exec` each (02-architecture §7 «Dropping a table waits a bounded time»).
   */
  | { readonly kind: "drop"; readonly statements: readonly string[] }
  | {
      readonly kind: "catalog_insert";
      readonly table_id: string;
      readonly sv: number;
      readonly slot: string;
      readonly structure: string;
    }
  | { readonly kind: "counts_init"; readonly table_id: string }
  /** An empty slot removed (09 §5.4 `slot.removed`): its row, catalog and counts; not its versions. */
  | { readonly kind: "slot_remove"; readonly slot: string; readonly tables: readonly string[] }
  /** The slot's current version becomes `sv` (its first: this phase only creates slots). */
  | {
      readonly kind: "version_switch";
      readonly slot: string;
      readonly sv: number;
      /** The version switched from; absent when the slot is created. */
      readonly from?: number;
      readonly compiled_seq: Seq;
      readonly draft_id: string;
      readonly name: string;
      readonly timezone: string;
      /** The migration that built the version, when it went through one: it is switched. */
      readonly migration?: string;
    }
  /**
   * A base table rebuilt for the version switched to, every row from the old version's tables
   * (09 §5.5 `schema.switched` `rebuilt_tables`; ./rebuild.ts), then held to its `tables/<t>`.
   */
  | {
      readonly kind: "table_rebuild";
      readonly slot: string;
      readonly op: Seq;
      readonly from: CompiledBaseTable;
      readonly to: CompiledBaseTable;
      readonly map: TableMap;
      /** The version switched to: its number, definition and changes. */
      readonly version: {
        readonly sv: number;
        readonly compiled: CompiledSchema;
        readonly changes: readonly {
          readonly change: string;
          readonly target: Readonly<Record<string, unknown>>;
        }[];
      };
      readonly backfill: Backfill;
      /** `tables/<t>`, unless a deletion removed it. */
      readonly verify?: { readonly rows: number; readonly checksum: string };
    }
  /** A draft compiled into version `sv`, awaiting confirmation (09 §5.5 `schema.compiled` pending). */
  | {
      readonly kind: "version_pending";
      readonly slot: string;
      readonly sv: number;
      readonly compiled_seq: Seq;
      readonly draft_id: string;
    }
  /** A pending draft's version given up: its row and number stay (09 §5.5). */
  | {
      readonly kind: "version_given_up";
      readonly slot: string;
      readonly draft_id: string;
      readonly state: "superseded" | "rejected";
    }
  /**
   * A confirmed draft's migration begun (09 §5.5 `schema.migration_started`): its row only. The slot
   * stays at its version; nothing is built (08 «State machine»: a table being built is local state).
   */
  | {
      readonly kind: "migration_start";
      readonly id: string;
      readonly slot: string;
      readonly draft_id: string;
      readonly from: number;
      readonly to: number;
    }
  /** A migration failed (09 §5.5 `schema.migration_failed`): it and its version marked failed. */
  | { readonly kind: "migration_fail"; readonly id: string; readonly slot: string }
  | { readonly kind: "item_insert"; readonly row: ItemRow }
  | {
      readonly kind: "item_update";
      readonly id: string;
      /** `open`: an item put back undecided by a cancelled deletion (09 §5.9 `restored_items`). */
      readonly state?: "resolved" | "superseded" | "open";
      readonly decision?: string;
      readonly version_op?: Seq;
      /**
       * An `item.refreshed` with `target.other_writer`: the item held `other_writer` (09 §5.8);
       * set, never cleared.
       */
      readonly other_writer?: true;
    }
  | { readonly kind: "entries_insert"; readonly entries: readonly EntryRef[] }
  /** The item's entries in `groups` (and at exactly `paths`) stop counting. */
  | {
      readonly kind: "entries_drop";
      readonly item: string;
      readonly groups: readonly string[];
      readonly paths: readonly string[];
    }
  | { readonly kind: "flag_insert"; readonly row: FlagRow }
  | {
      readonly kind: "flag_valid";
      readonly item: string;
      readonly spans: string | null;
    }
  | { readonly kind: "flags_drop"; readonly item: string }
  /**
   * Rows added to a table: `base_sources`, or a version table a switch rebuilds (its name quoted,
   * built from the compiled definition, ./rebuild.ts).
   */
  | {
      readonly kind: "rows_insert";
      readonly table: string;
      readonly columns: readonly string[];
      readonly rows: readonly (readonly SqlValue[])[];
    }
  /** An item's "reverted" registrations (`base_sources.reverted`, JCS) after a revert. */
  | {
      readonly kind: "base_sources_reverted";
      readonly row_id: string;
      readonly event: Seq;
      readonly field: string;
      readonly k: number;
      readonly reverted: string;
    }
  /** Where an item's content is from now on (`given_seq`, `given_path`): a restatement gave it. */
  | {
      readonly kind: "base_sources_given";
      readonly row_id: string;
      readonly event: Seq;
      readonly field: string;
      readonly k: number;
      readonly given_seq: Seq;
      readonly given_path: string;
    }
  /**
   * A row's or entity's items in the source table, replaced (a deletion event rebuilds the rows it
   * touches), the constants of the switches on it among them.
   */
  | {
      readonly kind: "base_sources_row";
      readonly row_id: string;
      readonly columns: readonly string[];
      readonly rows: readonly (readonly SqlValue[])[];
    }
  /** No write creates the row any more (a deletion's `recreated`); its `entity_keys` row goes too. */
  | { readonly kind: "row_origin_drop"; readonly row_id: string }
  /** Source data's deletion state (`sources.deletion_state`): a deletion pending, cancelled. */
  | {
      readonly kind: "sources_state";
      readonly seqs: readonly Seq[];
      readonly state: "present" | "pending_deletion" | "removed";
    }
  /** A deletion confirmed, pending (`deletions`). */
  | {
      readonly kind: "deletion_insert";
      readonly id: string;
      readonly deletion_kind: string;
      readonly due_at: string;
      readonly confirmed_seq: Seq;
      /** A whole slot's deletion: its slot (09 §5.9 «Deleting a whole slot»). */
      readonly slot_id?: string;
    }
  /** A deletion cancelled (`deletions`). */
  | { readonly kind: "deletion_cancel"; readonly id: string }
  /** A deletion carried out (`deletions`): its tombstone applied. */
  | { readonly kind: "deletion_execute"; readonly id: string }
  /**
   * The impact query's marks on the rows and entities a tombstone touches (`affected_marks`;
   * 02-integrity «Querying the reads a correction affects»): kept without their stretches, so that
   * each stands for its whole target; gone where the target has no version left in its version
   * tables (`versions`), removed whole, unless a deletion still pending touches it: cancelled, it
   * may bring the target back.
   */
  | {
      readonly kind: "marks_unspan";
      /** The deletion carried out: pending still, here. */
      readonly deletion: string;
      readonly targets: readonly {
        readonly table: string;
        readonly row: string;
        readonly versions: readonly string[];
      }[];
    }
  /** Content blocks cleared by a tombstone (log.ts `clearBlocks`; 09 §3.2): idempotent. */
  | {
      readonly kind: "blocks_clear";
      readonly tombstone: Seq;
      readonly positions: readonly { readonly seq: Seq; readonly path: string }[];
    }
  /** The pending items' entries whose blocks a tombstone cleared (`pending_entries`). */
  | {
      readonly kind: "entries_at_drop";
      readonly positions: readonly { readonly seq: Seq; readonly path: string }[];
    }
  /** The request keys of operations whose key block a tombstone cleared (`request_keys`). */
  | { readonly kind: "request_keys_drop"; readonly ops: readonly Seq[] }
  /** Partitions whose mapping's holding `key` block a tombstone cleared (`partitions.group_key`). */
  | { readonly kind: "group_key_clear"; readonly partitions: readonly string[] }
  /**
   * A tombstone cleared the blocks of a switch's constants before these on their entity: their
   * index in the source table and the version tables, in the order given.
   */
  | {
      readonly kind: "constants_renumber";
      readonly items: readonly {
        readonly row: string;
        readonly event: Seq;
        readonly field: string;
        readonly k: number;
        readonly to: number;
        /** The table's physical tables that are still there. */
        readonly physical: readonly string[];
      }[];
    }
  /**
   * A row or entity a tombstone touches: its cells of record time [o, c) erased on each physical
   * version table of its table (retired ones included), the stretch recorded, a timeless table's
   * `last_ver` set again (03-deletion «The version table when a deletion is executed»).
   */
  | {
      readonly kind: "stretch_erase";
      readonly table_id: string;
      readonly row_id: string;
      readonly o: Seq;
      readonly c: Seq;
      /** The physical tables (business table names), each with whether it is timeless. */
      readonly physical: readonly PhysicalTable[];
    }
  /**
   * A slot frozen by a whole-slot deletion's confirmation (`slots.frozen_by`); nothing when the
   * slot is not in the materialized state; apply stops when it is frozen already (09 §5.9).
   */
  | { readonly kind: "slot_freeze"; readonly slot: string; readonly deletion: string }
  /** The slot back as before the confirmation; apply stops when another deletion froze it. */
  | { readonly kind: "slot_unfreeze"; readonly slot: string; readonly deletion: string }
  /**
   * A whole slot's tombstone (09 §5.9 «Deleting a whole slot»): everything of the slot in the
   * materialized state deleted, its tables (`tables`, every version's) by ID and its events by
   * `events.slot`; apply stops when the slot is there and `deletion` is not what froze it, and
   * when the deletion's row is there and the tombstone does not name its confirmation as the row
   * and the confirmation do (`confirmed_seq`, `due_at`, the confirmation's `target.upto`).
   */
  | {
      readonly kind: "slot_purge";
      readonly slot: string;
      readonly deletion: string;
      readonly tables: readonly string[];
      /** The tombstone's `target.upto` and `confirmed`: what its confirmation must have. */
      readonly upto: Seq;
      readonly confirmed_seq: Seq;
      readonly due_at: string;
    }
  /**
   * A deletion's row as a whole slot's tombstone leaves it: inserted, or its state and the two
   * columns set where it is there (`deletions`, 09 §5.12).
   */
  | {
      readonly kind: "deletion_close";
      readonly id: string;
      readonly deletion_kind: string;
      readonly state: "executed" | "cancelled";
      readonly due_at: string;
      readonly confirmed_seq: Seq;
      readonly slot_id: string;
      /** The whole-slot deletion that closed it; none on that deletion's own row. */
      readonly closed_by: string | null;
    }
  /**
   * Every block of every event of `slot` with `seq <= upto` cleared, removed by `by` (the whole
   * slot's tombstone); those an earlier tombstone cleared left as they are (09 §5.9).
   */
  | {
      readonly kind: "slot_blocks_clear";
      readonly slot: string;
      readonly upto: Seq;
      readonly by: Seq;
    }
  /** A wholly deleted slot, its ID not used again, the numbers it used the floor (09 §5.12). */
  | {
      readonly kind: "deleted_slot";
      readonly slot: string;
      readonly max_table: string | null;
      readonly max_rule: string | null;
    }
  /** The blocks a deletion listed, readable again but where another pending deletion lists them. */
  | { readonly kind: "pending_release"; readonly deletion_seq: Seq }
  /** The blocks a pending deletion lists, read no more (`pending_blocks`). */
  | {
      readonly kind: "pending_blocks";
      readonly deletion_seq: Seq;
      readonly positions: readonly { readonly seq: Seq; readonly path: string }[];
    }
  /** The write that first created the row or entity (`row_origins`). */
  | {
      readonly kind: "row_origin";
      readonly row_id: string;
      readonly table_id: string;
      readonly seq: Seq;
      /**
       * The row's ID was allocated by this write, its reads skipped (`FreshRows`): inserted, never
       * replacing an entry, so an ID that has an origin fails the transaction.
       */
      readonly fresh?: true;
    }
  /**
   * A timeless table's row: its `last_ver` set again from its version table, after its cells
   * changed (02-architecture §8 «Storage format v1»: the operation of the row's `ver`, by the one
   * definition reads use). Nothing when the row is not there.
   */
  | { readonly kind: "last_ver"; readonly table: string; readonly row_id: string }
  /**
   * A deletion confirmation or cancellation that changed the row by its metadata (its result's
   * outcome is not `sources_changed`): one of the row's versions, cell or not.
   */
  | {
      readonly kind: "deletion_version";
      readonly table_id: string;
      readonly row_id: string;
      readonly op: Seq;
    }
  /**
   * An entity of a table with `entity_key`: its `entity_keys` row set from the stored blocks of the
   * event `row_origins` names (./entity-keys.ts), after its `row_origin`.
   */
  | { readonly kind: "entity_key"; readonly table: CompiledBaseTable; readonly entity: string }
  /**
   * An entity of a table with `entity_key`, after its cells changed: its `last_ver` set again
   * from version table `<table>__ver`. Nothing when it has no `entity_keys` row.
   */
  | {
      readonly kind: "entity_key_last";
      readonly table_id: string;
      readonly table: string;
      readonly entity: string;
    }
  /**
   * A switch, after its version took effect: each table of the new version with `entity_key`, its
   * `last_ver` set again from its version table; a rebuilt one's keys set again as well (a
   * key written before the switch, in the new version's shape).
   */
  | {
      readonly kind: "entity_keys_switch";
      readonly tables: readonly { readonly table: CompiledBaseTable; readonly rebuilt: boolean }[];
    }
  /** A row's or entity's rows of a business table, replaced by its settled current version. */
  | {
      readonly kind: "rows_replace";
      readonly table: string;
      readonly key: "row_id" | "entity_id";
      readonly id: string;
      readonly columns: readonly string[];
      readonly rows: readonly (readonly SqlValue[])[];
      /** The row's ID was allocated by this write (`FreshRows`): no row of it to delete first. */
      readonly fresh?: true;
    }
  /**
   * A row's version cells: open cells no longer current end at `op` (or are dropped, when `op`
   * opened them), new ones open at `op`.
   */
  | {
      readonly kind: "cells";
      readonly table: string;
      readonly row_id: string;
      readonly state: boolean;
      readonly op: Seq;
      readonly close: readonly {
        readonly field: string;
        readonly valid_from: string | null;
        readonly rec_from: Seq;
      }[];
      readonly columns: readonly string[];
      readonly rows: readonly (readonly SqlValue[])[];
    }
  | { readonly kind: "counts_add"; readonly table_id: string; readonly delta: number }
  /**
   * A table's row count taken again from its business table (09 §5.5 `schema.switched`: `counts`
   * rebuilt from the new version's table): not revoked rows, a state table's segments.
   */
  | {
      readonly kind: "counts_recount";
      readonly table_id: string;
      /** The business table, quoted. */
      readonly business: string;
      readonly state: boolean;
    }
  /**
   * The key index (§5.12 `external_keys`): a row given its whole external key holds it; the values
   * as a JCS array in the order of the table's key fields.
   */
  | {
      readonly kind: "external_key_add";
      readonly table_id: string;
      readonly key_values: string;
      readonly holder_row: string;
    }
  /**
   * The key index: a key transferred (04-write-and-read «How the holder is decided»; 09 §5.7 `key_from`): the
   * entry the revoked row `yielded_row` holds now names `holder_row`, and the revoked row has
   * yielded it.
   */
  | {
      readonly kind: "external_key_transfer";
      readonly table_id: string;
      readonly key_values: string;
      readonly holder_row: string;
      readonly yielded_row: string;
    }
  /** The key index: a table's entries cleared (a switch dropping or changing its key). */
  | { readonly kind: "external_keys_clear"; readonly table_id: string }
  /**
   * A derived table's mappings no longer held (09 §5.5: a switch changing its rule): its
   * partitions' rows gone from `partitions`, to be registered again by the switch's `write.derived`.
   */
  | { readonly kind: "partitions_clear"; readonly table_id: string }
  /**
   * A deletion's confirmation: the rows of derived physical tables no version reads any more (a
   * rule changed, a derived table dropped) whose rule read an affected table, emptied: a derived
   * value of a past moment is computed again, never read from them (08 «The physical approach»), so they hold
   * nothing but what may rest on deleted content (K11).
   */
  | { readonly kind: "derived_rows_clear"; readonly tables: readonly string[] }
  /**
   * A derived partition registered: its group key as JCS (`partitions`); none when the `key` block
   * a tombstone removed registered it (`partition_insert`); a key given back to a partition whose
   * key was cleared (`partition_rekey`).
   */
  | {
      readonly kind: "partition_insert";
      readonly table_id: string;
      readonly partition: string;
      readonly group_key: string | null;
    }
  | {
      readonly kind: "partition_rekey";
      readonly table_id: string;
      readonly partition: string;
      readonly group_key: string;
    }
  /** A derived row set to its recomputed values, `ver` the operation. */
  | {
      readonly kind: "derived_set";
      readonly table: string;
      readonly partition: string;
      readonly columns: readonly string[];
      readonly values: readonly SqlValue[];
      readonly ver: Seq;
    }
  /** A derived row removed: its partition emptied. */
  | { readonly kind: "derived_delete"; readonly table: string; readonly partition: string }
  /** The partition-level read set of a derived write (`derived_reads`). */
  | {
      readonly kind: "derived_reads";
      readonly rows: readonly {
        readonly derived_seq: Seq;
        readonly base_table_id: string;
        readonly partition_id: string;
        readonly rule_version: number;
        readonly read_pos: Seq;
      }[];
    }
  /** The block dependency index (§5.12): blocks → the contributions they depend on. */
  | { readonly kind: "block_deps"; readonly rows: readonly BlockDepRow[] }
  /** Premise declarations (§5.7). */
  | { readonly kind: "premise_decls"; readonly rows: readonly PremiseDeclRow[] }
  /** Premise cover: an edge written over when it is there (§5.7 «Cover»). */
  | { readonly kind: "premise_edges"; readonly rows: readonly PremiseEdgeRow[] }
  /** Declarations' states (§5.10). */
  | { readonly kind: "premise_state"; readonly rows: readonly PremiseStateChange[] };
