// Event header (docs/zh-CN/spec/09-event-format.md §2.1, §4.1, §5) as a discriminated union on
// `type`. Each variant has exactly the header fields its type may carry:
//
// - `op` is absent on head events and required on every other event (§4.1).
// - `slot` is absent on tenant-level events (`tenant.*`, `principal.*`) and required elsewhere.
// - `trigger` appears only on head events whose `actor` is `system` (§2.1, §4.6, §6.9).
// - `node_id`, `restore_count`, `restore_id`, `restored_to`, `high_water`, `imported_upto` appear
//   only where §2.1 lists them.
// - `v` is the type's format version (§1.6): 1 for every type; 2 for `slot.policy_set` as a head
//   event (`policy.set`), 3 when its policy holds `undo_revoke_others`, 4 when its
//   `user_session_only` is not empty; 2 for a `schema.compiled`
//   that uses the slot's description (§5.5); 2 for an `item.created` or `item.refreshed` that uses a
//   shape of `other_writer` (§5.8); 2 for a `principal.revoked` by `system` in the restore flow
//   (§5.3). FORMAT_VERSIONS lists the versions of each type. `principal.scope_changed`, added
//   after 0.3.x, starts at 2: a new type's first `v` is the event format version that introduces
//   it (§1.6, §1.7, EVENT_FORMAT_VERSIONS).

import type { EventType, Trigger } from "./enums.ts";
import type {
  CallerId,
  Hash,
  Instant,
  MemberId,
  NodeId,
  OpNumber,
  PrincipalId,
  RestoreId,
  Seq,
  SlotId,
  SystemPrincipal,
  UserId,
} from "./values.ts";

/** Fields every header has. */
interface HeaderBase<T extends string, V extends number = 1> {
  readonly seq: Seq;
  readonly v: V;
  readonly type: T;
  readonly actor: PrincipalId;
  readonly at: Instant;
  readonly prev_hash: Hash;
}

/** Head event (no `op`) caused by a caller: no `trigger`. */
type CallerHead<
  T extends string,
  A extends PrincipalId = CallerId,
  V extends number = 1,
> = HeaderBase<T, V> & {
  readonly actor: A;
  readonly op?: never;
  readonly trigger?: never;
};

/** Head event produced by the kernel itself: `actor` is `system`, with a `trigger`. */
type SystemHead<T extends string, G extends Trigger, V extends number = 1> = HeaderBase<T, V> & {
  readonly actor: SystemPrincipal;
  readonly op?: never;
  readonly trigger: G;
};

/** Non-head event: carries `op`, never `trigger`. Its `actor` is the head event's. */
type Member<T extends string, V extends number = 1> = HeaderBase<T, V> & {
  readonly op: OpNumber;
  readonly trigger?: never;
};

/** Slot events carry `slot`. */
type InSlot = { readonly slot: SlotId };
/** Tenant-level events carry no `slot`. */
type TenantLevel = { readonly slot?: never };

// --- §5.2 tenant -----------------------------------------------------------------------------

export type TenantGenesisHeader = CallerHead<"tenant.genesis", UserId> &
  TenantLevel & {
    /** Always the first event: `seq` 1, `prev_hash` 64 zeros. */
    readonly seq: 1;
    readonly node_id: NodeId;
  };

export type TenantRestoredHeader = SystemHead<"tenant.restored", "restore"> &
  TenantLevel & {
    readonly node_id: NodeId;
    readonly restore_id: RestoreId;
    readonly restore_count: number;
    readonly restored_to: Seq;
    readonly high_water: Seq;
  };

export type TenantImportedHeader = CallerHead<"tenant.imported", UserId> &
  TenantLevel & {
    readonly node_id: NodeId;
    readonly restore_count: number;
    readonly imported_upto: Seq;
  };

// --- §5.3 principals: head events by a user principal; a connection is also registered by a
// member; a revocation also by the connection or the member itself, or by `system` ----------------

/**
 * At `v` = 1, or 2 with `saveslot.artifact`: a connection, by a user principal or a member (its
 * issuer). At `v` = 3: a member, by a user principal.
 */
export type PrincipalRegisteredHeader =
  | (CallerHead<"principal.registered", UserId | MemberId, 1 | 2> & TenantLevel)
  | (CallerHead<"principal.registered", UserId, 3> & TenantLevel);
export type PrincipalRenamedHeader = CallerHead<"principal.renamed", UserId> & TenantLevel;
/**
 * By a user principal, or by `system` when a restore puts back what a connection or a member last
 * had (only that writing may carry an empty range, checked by `parseEvent`). At `v` = 4 it changes
 * a member, at 2 or 3 a connection.
 */
export type PrincipalScopeChangedHeader =
  | (CallerHead<"principal.scope_changed", UserId, 2 | 3 | 4> & TenantLevel)
  | (SystemHead<"principal.scope_changed", "restore", 2 | 3 | 4> & TenantLevel);
/**
 * At `v` = 1: by a user principal; by the connection revoked, only itself (its `principal` block
 * names its actor, checked by `parseEvent`); by a member, itself or a connection it issued
 * (checked by `apply`); or by `system` when a refresh token is replayed. At `v` = 2: by `system`
 * when a restore puts back a revocation the restored log lacks, a trigger a kernel that knows only
 * `v` = 1 does not accept (§1.6). At `v` = 3: by `system` when a member's account is deleted.
 */
export type PrincipalRevokedHeader =
  | (CallerHead<"principal.revoked", CallerId | MemberId> & TenantLevel)
  | (SystemHead<"principal.revoked", "account_deleted", 3> & TenantLevel)
  | (SystemHead<"principal.revoked", "oauth_refresh_replay"> & TenantLevel)
  | (SystemHead<"principal.revoked", "restore", 2> & TenantLevel);

// --- §5.4 slot policy -------------------------------------------------------------------------

/**
 * `slot.policy_set` (§5.4): at `v` = 1 a member of the slot-creating operation (the initial policy);
 * at `v` = 2, 3 or 4 a head event by a user principal, a change of the policy (`policy.set`): at 4
 * exactly when its `user_session_only` is not empty, else at 3 exactly when it holds
 * `undo_revoke_others`.
 */
export type SlotPolicySetHeader =
  | (Member<"slot.policy_set"> & InSlot)
  | (CallerHead<"slot.policy_set", UserId, 2 | 3 | 4> & InSlot);

/** Removing an empty slot (§5.4): a head event by a user principal, in the slot removed. */
export type SlotRemovedHeader = CallerHead<"slot.removed", UserId> & InSlot;

// --- §5.5 schema ------------------------------------------------------------------------------

export type SchemaDraftSubmittedHeader = CallerHead<"schema.draft_submitted"> & InSlot;
/**
 * At `v` = 3 when it uses a linked table, else at 2 when it uses the slot's description (§5.5,
 * compiledEventVersion).
 */
export type SchemaCompiledHeader = Member<"schema.compiled", 1 | 2 | 3> & InSlot;
export type SchemaConfirmedHeader = Member<"schema.confirmed"> & InSlot;
export type SchemaRejectedHeader = Member<"schema.rejected"> & InSlot;
export type SchemaSupersededHeader = Member<"schema.superseded"> & InSlot;
export type SchemaMigrationStartedHeader = Member<"schema.migration_started"> & InSlot;
/** A member of the submitting / confirming operation, or a head event after a background migration. */
export type SchemaSwitchedHeader =
  | (Member<"schema.switched"> & InSlot)
  | (SystemHead<"schema.switched", "migration"> & InSlot);
export type SchemaMigrationFailedHeader = SystemHead<"schema.migration_failed", "migration"> &
  InSlot;

// --- §5.6 – §5.10 -----------------------------------------------------------------------------

export type SourceRecordedHeader = Member<"source.recorded"> & InSlot;
export type WriteHeadHeader = CallerHead<"write.head"> & InSlot;
export type WriteBaseHeader = Member<"write.base"> & InSlot;
export type WriteDerivedHeader = Member<"write.derived"> & InSlot;
export type ItemCreatedHeader = Member<"item.created"> & InSlot;
export type ItemMergedHeader = Member<"item.merged"> & InSlot;
export type ItemRefreshedHeader = Member<"item.refreshed"> & InSlot;
export type ItemSupersededHeader = Member<"item.superseded"> & InSlot;
export type ItemResolvedHeader = CallerHead<"item.resolved"> & InSlot;
/** By the confirming caller, or by `system` in the restore flow (`trigger: "restore"`). */
export type DeletionConfirmedHeader =
  | (CallerHead<"deletion.confirmed"> & InSlot)
  | (SystemHead<"deletion.confirmed", "restore"> & InSlot);
/** By the cancelling caller, or by `system` in the restore flow (`trigger: "restore"`). */
export type DeletionCancelledHeader =
  | (CallerHead<"deletion.cancelled"> & InSlot)
  | (SystemHead<"deletion.cancelled", "restore"> & InSlot);
export type DeletionExecutedHeader = SystemHead<
  "deletion.executed",
  "deletion_expiry" | "restore_backfill" | "import"
> &
  InSlot;
export type PremiseChangedHeader = Member<"premise.changed"> & InSlot;
/** §5.14: a user has the values an older version left wrong put right; starts at `v` = 5. */
export type ValuesResettledHeader = CallerHead<"values.resettled", UserId, 5> & InSlot;

/** Header type per event type. */
export interface EventHeaders {
  "tenant.genesis": TenantGenesisHeader;
  "tenant.restored": TenantRestoredHeader;
  "tenant.imported": TenantImportedHeader;
  "principal.registered": PrincipalRegisteredHeader;
  "principal.renamed": PrincipalRenamedHeader;
  "principal.scope_changed": PrincipalScopeChangedHeader;
  "principal.revoked": PrincipalRevokedHeader;
  "slot.policy_set": SlotPolicySetHeader;
  "slot.removed": SlotRemovedHeader;
  "schema.draft_submitted": SchemaDraftSubmittedHeader;
  "schema.compiled": SchemaCompiledHeader;
  "schema.confirmed": SchemaConfirmedHeader;
  "schema.rejected": SchemaRejectedHeader;
  "schema.superseded": SchemaSupersededHeader;
  "schema.migration_started": SchemaMigrationStartedHeader;
  "schema.switched": SchemaSwitchedHeader;
  "schema.migration_failed": SchemaMigrationFailedHeader;
  "source.recorded": SourceRecordedHeader;
  "write.head": WriteHeadHeader;
  "write.base": WriteBaseHeader;
  "write.derived": WriteDerivedHeader;
  "item.created": ItemCreatedHeader;
  "item.merged": ItemMergedHeader;
  "item.refreshed": ItemRefreshedHeader;
  "item.superseded": ItemSupersededHeader;
  "item.resolved": ItemResolvedHeader;
  "deletion.confirmed": DeletionConfirmedHeader;
  "deletion.cancelled": DeletionCancelledHeader;
  "deletion.executed": DeletionExecutedHeader;
  "premise.changed": PremiseChangedHeader;
  "values.resettled": ValuesResettledHeader;
}

/** Any event header. */
export type EventHeader = EventHeaders[keyof EventHeaders];

/** The `prev_hash` of the first event (tenant genesis): 64 zeros (§1.5). */
export const GENESIS_PREV_HASH = "0".repeat(64);

/**
 * The header fields that exist in v1 (§2.1: "Apart from these, the event header has no other
 * fields"). Which of them a given type may carry is defined by the types above and by HEADER_RULES.
 */
export const HEADER_FIELDS = [
  "seq",
  "v",
  "type",
  "actor",
  "at",
  "prev_hash",
  "op",
  "slot",
  "trigger",
  "node_id",
  "restore_count",
  "restore_id",
  "restored_to",
  "high_water",
  "imported_upto",
] as const;
export type HeaderField = (typeof HEADER_FIELDS)[number];

/**
 * Runtime summary of the header rules per type, for strict parsing:
 * - `head`: whether the event is a head event (`op` absent), a member (`op` required), or either
 *   (`schema.switched`: a head event only when produced by `system` with `trigger: "migration"`).
 * - `actor`: who may be the actor of a head event: `user` (a user principal), `user_or_member`,
 *   `caller` (user or connection), `system`, `user_or_system`, `caller_or_system`, or
 *   `principal` (any of them). Member events take the head event's actor (`any`).
 * - `slot`: whether `slot` is required (otherwise it is absent).
 * - `triggers`: the triggers a head event by `system` may carry; `trigger` is present exactly when
 *   the head event's actor is `system`.
 * - `extra`: type-specific header fields, all required.
 */
export const HEADER_RULES = {
  "tenant.genesis": { head: "head", actor: "user", slot: false, triggers: [], extra: ["node_id"] },
  "tenant.restored": {
    head: "head",
    actor: "system",
    slot: false,
    triggers: ["restore"],
    extra: ["node_id", "restore_id", "restore_count", "restored_to", "high_water"],
  },
  "tenant.imported": {
    head: "head",
    actor: "user",
    slot: false,
    triggers: [],
    extra: ["node_id", "restore_count", "imported_upto"],
  },
  "principal.registered": {
    head: "head",
    actor: "user_or_member",
    slot: false,
    triggers: [],
    extra: [],
  },
  "principal.renamed": { head: "head", actor: "user", slot: false, triggers: [], extra: [] },
  "principal.scope_changed": {
    head: "head",
    actor: "user_or_system",
    slot: false,
    triggers: ["restore"],
    extra: [],
  },
  "principal.revoked": {
    head: "head",
    actor: "principal",
    slot: false,
    triggers: ["oauth_refresh_replay"],
    extra: [],
  },
  "slot.policy_set": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "slot.removed": { head: "head", actor: "user", slot: true, triggers: [], extra: [] },
  "schema.draft_submitted": { head: "head", actor: "caller", slot: true, triggers: [], extra: [] },
  "schema.compiled": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "schema.confirmed": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "schema.rejected": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "schema.superseded": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "schema.migration_started": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "schema.switched": {
    head: "either",
    actor: "system",
    slot: true,
    triggers: ["migration"],
    extra: [],
  },
  "schema.migration_failed": {
    head: "head",
    actor: "system",
    slot: true,
    triggers: ["migration"],
    extra: [],
  },
  "source.recorded": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "write.head": { head: "head", actor: "caller", slot: true, triggers: [], extra: [] },
  "write.base": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "write.derived": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "item.created": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "item.merged": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "item.refreshed": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "item.superseded": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "item.resolved": { head: "head", actor: "caller", slot: true, triggers: [], extra: [] },
  "deletion.confirmed": {
    head: "head",
    actor: "caller_or_system",
    slot: true,
    triggers: ["restore"],
    extra: [],
  },
  "deletion.cancelled": {
    head: "head",
    actor: "caller_or_system",
    slot: true,
    triggers: ["restore"],
    extra: [],
  },
  "deletion.executed": {
    head: "head",
    actor: "system",
    slot: true,
    triggers: ["deletion_expiry", "restore_backfill", "import"],
    extra: [],
  },
  "premise.changed": { head: "member", actor: "any", slot: true, triggers: [], extra: [] },
  "values.resettled": { head: "head", actor: "user", slot: true, triggers: [], extra: [] },
} as const satisfies Record<
  keyof EventHeaders,
  {
    head: "head" | "member" | "either";
    actor: HeaderRule["actor"];
    slot: boolean;
    triggers: readonly Trigger[];
    extra: readonly HeaderField[];
  }
>;

/**
 * The format versions of each event type (§1.6): the one place where a type gains a version. A
 * header whose `v` is not listed for its type is refused when parsed, so `apply` stops on it rather
 * than read it as another version. Every type is at 1 but `principal.scope_changed`, which starts
 * at 2 (a type added after 0.3.x starts at its event format version, EVENT_FORMAT_VERSIONS);
 * `slot.policy_set`, `schema.compiled` and
 * `principal.revoked` also at 2, and the three `principal.*` of a member at one more (§5.3);
 * `schema.compiled` at 3, 4 and 5 too; `slot.policy_set` at 3
 * (`undo_revoke_others`) and 4 (`user_session_only`); `item.created` and `item.refreshed` at 2 (the shapes of `other_writer`);
 * `write.head` at 2 (`origin`) and 3 (`ops/<i>/op_sources`) and `source.recorded` at 2 (`page_action`); `premise.changed` at 2
 * (`repointed`, `since`).
 */
export const FORMAT_VERSIONS: { readonly [T in keyof EventHeaders]: readonly number[] } = {
  "tenant.genesis": [1],
  "tenant.restored": [1],
  "tenant.imported": [1],
  "principal.registered": [1, 2, 3],
  "principal.renamed": [1],
  "principal.scope_changed": [2, 3, 4],
  "principal.revoked": [1, 2, 3],
  "slot.policy_set": [1, 2, 3, 4],
  "slot.removed": [1],
  "schema.draft_submitted": [1],
  "schema.compiled": [1, 2, 3, 4, 5],
  "schema.confirmed": [1],
  "schema.rejected": [1],
  "schema.superseded": [1],
  "schema.migration_started": [1],
  "schema.switched": [1],
  "schema.migration_failed": [1],
  "source.recorded": [1, 2],
  "write.head": [1, 2, 3],
  "write.base": [1],
  "write.derived": [1],
  "item.created": [1, 2],
  "item.merged": [1],
  "item.refreshed": [1, 2],
  "item.superseded": [1],
  "item.resolved": [1],
  "deletion.confirmed": [1, 2, 3],
  "deletion.cancelled": [1, 2],
  "deletion.executed": [1, 2],
  "premise.changed": [1, 2],
  "values.resettled": [5],
};

/**
 * The event format versions (§1.7): what each one adds, as the format versions of each type it
 * adds; version n is the n-th entry together with every one before it. A shape (a new type, or a
 * new `v` of a type) belongs to the version of the first release that reads it; a version is
 * settled with the release that introduces it and never changes afterwards (event-format.test.ts
 * guards each released one against a copy). The export manifest's `event_format` is the lowest
 * version covering its events, with one exception (§8); an unknown type at a `v` above the highest version is written
 * by a newer kernel (§1.6). Together the entries are FORMAT_VERSIONS, each pair once.
 */
export const EVENT_FORMAT_VERSIONS: readonly Readonly<
  Partial<Record<EventType, readonly number[]>>
>[] = [
  // 1: every type and `v` up to 0.3.x.
  {
    "tenant.genesis": [1],
    "tenant.restored": [1],
    "tenant.imported": [1],
    "principal.registered": [1],
    "principal.renamed": [1],
    "principal.revoked": [1],
    "slot.policy_set": [1, 2],
    "slot.removed": [1],
    "schema.draft_submitted": [1],
    "schema.compiled": [1],
    "schema.confirmed": [1],
    "schema.rejected": [1],
    "schema.superseded": [1],
    "schema.migration_started": [1],
    "schema.switched": [1],
    "schema.migration_failed": [1],
    "source.recorded": [1],
    "write.head": [1],
    "write.base": [1],
    "write.derived": [1],
    "item.created": [1],
    "item.merged": [1],
    "item.refreshed": [1],
    "item.superseded": [1],
    "item.resolved": [1],
    "deletion.confirmed": [1],
    "deletion.cancelled": [1],
    "deletion.executed": [1],
    "premise.changed": [1],
  },
  // 2: what 0.4.0 adds.
  {
    "principal.scope_changed": [2],
    "principal.revoked": [2],
    "slot.policy_set": [3],
    "schema.compiled": [2, 3],
    "item.created": [2],
    "item.refreshed": [2],
    "deletion.confirmed": [2],
    "deletion.executed": [2],
  },
  // 3: what 0.5.0 adds: a connection with `saveslot.artifact` (§5.3 «Versions»), a linked
  // table's field aliases (§5.5, §7), and a policy's `user_session_only` (§5.4).
  {
    "principal.registered": [2],
    "principal.scope_changed": [3],
    "slot.policy_set": [4],
    "schema.compiled": [4],
  },
  // 4: what 0.6.0 adds: a table's or a field's display name, `label` (§5.5, §7).
  {
    "schema.compiled": [5],
  },
  // 5: what 0.7.0 reads: a write made on the page of an Artifact, its `origin` (§5.7) and its
  // sources of kind `page_action` (§5.6); an op with no base write that cites an older source
  // (`ops/<i>/op_sources`, §5.7); and a deletion by source, or its cancellation, that takes
  // that release's rules to replay (§5.9), with the marks of premises it repoints or gives back
  // (§5.10); and the values an older version left wrong, put right.
  // And members: registered, changed, and revoked with an account deleted (§5.3).
  {
    "principal.registered": [3],
    "principal.scope_changed": [4],
    "principal.revoked": [3],
    "source.recorded": [2],
    "write.head": [2, 3],
    "deletion.confirmed": [3],
    "deletion.cancelled": [2],
    "premise.changed": [2],
    "values.resettled": [5],
  },
];

/** The highest event format version this format knows (§1.7): all it can replay. */
export const EVENT_FORMAT: number = EVENT_FORMAT_VERSIONS.length;

/**
 * The event format version a (type, `v`) belongs to (§1.7): the lowest that holds it; undefined
 * for a pair no version this format knows holds.
 */
export function eventFormatVersion(type: string, v: unknown): number | undefined {
  const i = EVENT_FORMAT_VERSIONS.findIndex(
    (added) => Object.hasOwn(added, type) && added[type as EventType]?.includes(v as number),
  );
  return i < 0 ? undefined : i + 1;
}

/**
 * The header rules of a type at a version other than 1, where they differ from HEADER_RULES:
 * `slot.policy_set` at `v` = 2 is a head event by a user principal (§5.4); `principal.revoked` at
 * `v` = 2 is a head event by `system` with the trigger `restore` (§5.3).
 */
export const VERSIONED_HEADER_RULES: {
  readonly [T in keyof EventHeaders]?: Readonly<Record<number, HeaderRule>>;
} = {
  "slot.policy_set": {
    2: { head: "head", actor: "user", slot: true, triggers: [], extra: [] },
    3: { head: "head", actor: "user", slot: true, triggers: [], extra: [] },
    4: { head: "head", actor: "user", slot: true, triggers: [], extra: [] },
  },
  "principal.revoked": {
    2: { head: "head", actor: "system", slot: false, triggers: ["restore"], extra: [] },
    3: { head: "head", actor: "system", slot: false, triggers: ["account_deleted"], extra: [] },
  },
  // A member, by a user principal only.
  "principal.registered": {
    3: { head: "head", actor: "user", slot: false, triggers: [], extra: [] },
  },
};

/** One type's header rules (see HEADER_RULES). */
export interface HeaderRule {
  readonly head: "head" | "member" | "either";
  readonly actor:
    | "user"
    | "user_or_member"
    | "caller"
    | "system"
    | "user_or_system"
    | "caller_or_system"
    | "principal"
    | "any";
  readonly slot: boolean;
  readonly triggers: readonly Trigger[];
  readonly extra: readonly HeaderField[];
}
