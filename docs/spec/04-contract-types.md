# SaveSlot · Type definitions of the operation contract

English · [简体中文](../zh-CN/spec/04-contract-types.md)

> This document is the **structure** of the operation contract: the parameters, results, errors and all enumerations of every operation, written as TypeScript types. The rules and explanations (what is returned when, and why) are in [`04-contract.md`](04-contract.md); the kernel rules are in [`03-data-model/`](03-data-model/README.md); how MCP and HTTP carry the contract is in [`05-surfaces.md`](05-surfaces.md).
> **Field names, nested structures and enumeration values are defined by this document.** The two packages `contract-core` / `contract` in the implementation correspond to it item by item; the MCP `inputSchema` is composed from the types in this file by the mapping table in section 1 of [`05-surfaces.md`](05-surfaces.md), written by hand rather than generated from the contract ([`02-architecture.md`](02-architecture.md) §6). The `description` of an MCP parameter is wording written for the model: what it must make clear is in [`05-surfaces.md`](05-surfaces.md) 9.1, and the text is in the implementation; the comments on parameters in this document describe types and constraints.

## 0. Conventions

### 0.1 Notation

- Types are written in TypeScript and express shape only; `?` marks an optional field. Constraints such as "required" and "mutually exclusive" in comments are checked by the server, and a violation reports `invalid_argument` (unless stated otherwise).
- **Belonging to `contract-core` (a kernel dependency)**: the common types in sections 1 to 3, the data part of each operation's result, and the domain errors in section 9. **Belonging to `contract` (the outer wrapping)**: `task`, `idempotency_key`, `limit` / `cursor`, `detail`, handles, `notices`, `replayed`, `truncated`, the outer errors in section 9, and the administrative operations in section 8.
- **Identifiers in examples** are written as "prefix + the first few characters + `…`"; `s_1` and `s_2` are shorthand labels for the two sources in the examples that run through the documents. The length and character set of real identifiers are in "How identifiers are written" in the data model.
- **Enumerations only grow**: adding an optional field, an error code or an enumeration value raises the minor version of the contract, and callers must tolerate unknown fields and enumeration values (the architecture document §6).
- **Uniform key names**:

  | Meaning | Key name |
  |---|---|
  | Operation number (see 1.2) | `seq` |
  | Recorded time | At the top level of a result: `recorded_at`; inside a nested object that describes an event that has happened (`resolution`, `superseded`, `reads[]`, `removed`): `at` |
  | Who did it | `actor` |
  | Kind of an object | `type` (items), `kind` (evidence, sources, deletion); for schema changes, `change` (the change code) and `class` (the class) |
  | Code | `code` (errors, warnings, hints, validation details), `reason` (the reason code: why an item arose or was superseded, the cause of a flag, a refinement of an error); the origin of a candidate uses `cause` (the same name as in the event format) |
  | Pending item | `item` (the ID only) or `{id, item_ver}` |

### 0.2 Not implemented in the first version

This document writes out the complete design. Parameters, values and operations that the first version does not implement are all marked `@later`. **Calling anything the first version does not implement always reports `not_in_this_version`** (section 9), and the schema generated for the first version does not contain them. The table below lists what the first version does not implement; this version has further parts that are not provided yet, listed after the table.

| Where | What the first version does not implement |
|---|---|
| `write` | `mode: "job"` and jobs (`status: "job"`, `job`, a single op that exceeds the threshold being turned into a job automatically); `revert: {to, fields}`; the per-field result `applied_by_rule`; the intent `applied_by_rule` |
| `write` (MCP) | the op-level `acknowledge`; the `level` of an evidence segment (open on HTTP) |
| Evidence | the source level `external_authority` |
| `history` | `mode: "composition"` |
| `sources` | full-text search in `mode: "search"` (the first version does substring matching, with the same parameters) |
| `deletion_preview` / `delete` | `kind: "evidence"`, `rows`; `reextract`, `cleared`, `collateral_rows` in the result |
| `pending` / `resolve` | the item type `migration_diff` and its decisions; jobs (`jb_…`); the supersession reasons `evidence_deleted`, `migration_failed`; the candidate origin `displaced_by_rule` |
| `schema_draft` | the change class `reextract`; `reextract` on a field; `extends`, `compatibility`; `derived` changed to `base`; **on a table that has been written to**: a change of the time type of the table, adding, removing or changing `entity_key`, changing `granularity`, `base` changed to `derived`, converting `ref` to or from other types, changing the target of a `ref`, replacing the set of external keys (`change_external_key`), changing the type of an external key field or tightening its constraints, changing the unit or the precision of a key field of `entity_key` or tightening its constraints (`change_unit`, `change_precision`, `tighten_constraint`), changing a type (`change_type`), replacing a dimension (`change_dimension`) (the corresponding change codes are in 5.3; `reason` is `table_written`); `migrate` on a field, and `backfill` in expression form (the constant form is carried out; `reason` is `parameter`, and `param` points to that key); a `migrate` / `backfill` expression that references fields other than its own field; a derivation rule whose outermost operation is not an aggregate, and sandbox function rules. When one appears in a draft, the whole draft reports `not_in_this_version` |
| Flags | `stale`, `pending_extraction`; `applied_by_rule` of `possibly_affected` |
| Warnings | `job_items_appended` |
| Hints | `job_failed`; `migration_progress` |
| Operations | `extract_claim`, `extract_submit` |
| Errors | `lease_expired`, `referenced` |
| Slot policy | arbitration by source level during a conflict (the first version has only `keep_current`); extra high-impact tables / fields; the switch restricting whole kinds by item type and decision, "a kind of handling accepts confirmation only from a user session" (`user_session_only`; the kind derived from a judgement and given only to a user session is governed by `undo_revoke_others`, see contract §6) |
| Profile | In the first version the table profile of `catalog` has only the row count, the valid-time range and the size hint `scale` (the `profile` at the `table` level); there is no "time of the most recent write". The per-field value examples at the `table` level (`examples`, the latest K distinct values) and `described_by` are not provided in the first version; the per-slot hints at the `list` level (`hints`: common values, latest record, order of magnitude of rows) are not those, see 4.2 |

**Not provided in this version yet (part of the first version)**: this version provides only a part of the first version ([`07-scope-v1.md`](07-scope-v1.md) section 7). The items below are within the design scope of the first version and are written out in this document as they are; calling them in this version reports `not_in_this_version`. This is separate from the table above: the table above lists what the first version does not do, and the table below lists what the first version does and this version does not provide yet.

| Which part | What it includes | Where the types are |
|---|---|---|
| The rest of privacy deletion | paging the preview's `rows[]`; `dangling_refs` and `orphaned_sources` in the preview and the receipt | 4.7, 5.4 |
| Some structural changes | changing the time zone (`change_timezone`) and the time field (`change_time_field`) | 5.3 |
| Comparison | `log.reconcile` (implemented in the kernel, not yet wired to an interface) | the `log.reconcile` part of 8.4 |

---

## 1. Common types

### 1.1 Identifiers

```ts
type SlotName = string;         // unique within a user; slot_id is also accepted
type TableName = string;        // "ledger.expenses", or "expenses" when the name is not duplicated within the visible range
type FieldName = string;        // does not start with "_"; is not valid / valid_from / valid_to / row_id / entity_id; unique within its scope ignoring ASCII case (see 04-contract section 1)

type SlotId   = string;         // "sl_…"
type RowId    = string;         // "r_…"   one row of an event table or a timeless table
type EntityId = string;         // "e_…"   one entity of a state table
type SourceId = string;         // "s_…"   one source
type ItemId   = string;         // "pi_…"  a pending item; a deletion ID is also one
type DraftId  = string;         // "d_…"   a schema draft
type ReadId   = string;         // "rd_…"  one read
type ConnectionId = string;     // "ci_…"  a connection
type JobId    = string;         // "jb_…"  @later

type DeleteConfirm = string;    // "dc_…"  deletion confirmation handle, signed
type Cursor        = string;    // "cur_…" paging handle, signed
```

### 1.2 Sequence numbers and version tokens

```ts
/**
 * Operation number. Each write / resolve / delete / deletion cancellation has one: the seq of its head event.
 * Every #n that appears externally is an operation number: the seq of a receipt, the number in ver, the entries of the timeline, the n of undo,
 * the values of as_of / since / until. The seq of the individual events inside one operation is not exposed.
 */
type Seq = number;

/** "v57.0" = (the operation number of the most recent change to this row / the entity's current state, the tenant's restore count). The restore count starts at 0. Returned on reads, passed back unchanged on writes.
 *  The operation number is taken from the latest version in the version table whose intent is not schema_switch: the backfill of a schema switch does not change ver. */
type Ver = string;

/** "h41.0": a historical version returned by as_of of history. It cannot be used for writes and does not take part in the fallback. The operation number is taken in the same way as for Ver (the backfill of a schema switch is not counted). */
type HistoricalVer = string;

/** The schema version of a slot, an integer, starting at 1. */
type Sv = number;

/** "iv_…": the version token of a pending item. Returned in the item details and in a receipt for an item that is "newly created and whose receipt gives the full content", and passed back on resolve. */
type ItemVer = string;
```

### 1.3 Time

```ts
type DateStr = string;          // "2026-11-10"
type Instant = string;          // RFC 3339, with an offset: "2026-11-10T12:31:00+08:00"
/**
 * RFC 9557: "2026-11-10T12:31:00+08:00[Asia/Shanghai]".
 * When given (values in read results and receipts): the wall-clock time of that zone at that instant, to millisecond precision (no fraction is written when the milliseconds are 0); the offset is the exact offset of that zone
 * at that instant rounded to a whole minute (rounded half away from zero: -00:44:30 is written as -00:45), written as ±HH:MM;
 * the part in square brackets is the recorded zone name. UTC is written as "+00:00[UTC]".
 * When accepted (writes): if both the offset and the zone name are written, the offset must equal the exact offset of that zone at this wall-clock time rounded to a whole minute by the same rule (the hour that is set back
 * has two instants: first take the one whose exact offset equals the written offset exactly, and if there is none, take the one that is equal after rounding to a whole minute); if equal, the instant is taken by the exact offset, otherwise it is inconsistent with the zone and rejected ("+00:00" and "-00:00"
 * are also compared as offsets); if Z plus a zone name is written, Z means the instant is UTC and the local offset is unknown (RFC 9557), so this UTC instant is taken and this zone is recorded,
 * and the offset is not compared; if only a zone name is written, the instant is taken from the wall-clock time in that zone (a local time a forward transition skips is taken later by the length of the gap, one a backward transition repeats as the earlier, as RFC 9557 / Temporal's "compatible"; with local_time_shifted and local_time_ambiguous respectively); if only an offset is written, the instant is taken by the offset and the zone is recorded as the slot's. So a value that is read and written back unchanged
 * gives the same instant and zone.
 */
type ZonedDateTime = string;

/** A point on valid time. When the granularity of the table is date it takes DateStr, when instant it takes Instant. */
type BizTime = DateStr | Instant;

/** A point on recorded time: an operation number, or an instant (converted to the last operation number not later than it; a future instant equals the latest). */
type RecordPoint = Seq | Instant;   // a moment without an offset is read in the slot time zone, with timezone_assumed (04-contract section 4)

/** An interval on valid time, closed on the left and open on the right. */
interface Interval {
  /** null means the start is open. It appears only in: an item interval (ItemTarget.spans) and the whole time span in the details segments (valid_to is also null then,
   *  and the revocation of the whole entity becomes a candidate), and the first segment of an item interval or a details segment whose start is open (after a write-back over the whole time span has been cut up by other items);
   *  in a write receipt, the segment on a state table that acts on the whole time span: a revoke of the whole (a revoke without an interval), the undo of a revoke of the whole (the intent of the op can be
   *  update or correct), and the whole segment that include_later reverts together and turns into a candidate (both applied and candidate), where valid_to is also null;
   *  in a write receipt and in the timeline, the write-back segment that reverts a revoke of the whole (its start is open when it is cut up by other items).
   *  A row in a read result has a start (but for an end from deleted content in history's as_of: that key of the Row is left out there, not null); the item segments in flags are cut by the interval of the row, and when the first segment of an item has an open start it takes the start of the row, so it also always has a start. */
  valid_from: BizTime | null;
  valid_to: BizTime | null;        // null = continues indefinitely
  valid_to_inclusive?: DateStr;    // given only when the granularity is date and valid_to is not null: the last day in the interval
}
/** The interval of a history changes entry: as Interval, but on a row a deletion still pending touches, an end on a day no kept request states for that field leaves its key out (left out is not null, which is open; valid_to_inclusive is left out with valid_to), and the entry is marked partially_deleted. */
interface ChangeInterval { valid_from?: BizTime | null; valid_to?: BizTime | null; valid_to_inclusive?: DateStr }
```

### 1.4 Values

```ts
interface Quantity { value: string; unit: string }   // value is a decimal string: "45", "5.2"

/**
 * The value of a field, according to the type declared in the schema:
 *   text → string (UntrustedText when returned)     integer → decimal string  decimal → decimal string
 *   boolean → boolean                                enum → string             date → DateStr
 *   zoned_datetime → ZonedDateTime                   quantity → Quantity       ref → RowId | EntityId | "@temporary name"
 * integer is a 64-bit signed integer and can exceed the safe range of JSON numbers (2^53 − 1), so results always write it as a decimal string (consistent with the event format).
 * On writes, integer and decimal also accept a JSON number (parsed from the original text, not through a double); an integer given as a JSON number must be within the safe range, otherwise write it as a string.
 * null = clear (only for optional fields; a required field reports validation_failed / required_missing). Clearing is a contribution, and the value source is the evidence of this write.
 */
type Value = string | number | boolean | Quantity | null;

type Values = Record<FieldName, Value>;

/** Text that comes from user content or is written by the caller and may contain instructions. The field value is kept unchanged; the untrusted boundary is added by the surface (05-surfaces). */
type UntrustedText = string;
```

**Comparison with the notation of the event format** (the same value is written differently in a log event and in the external contract, and an implementation follows each side separately; see [`09-event-format.md`](09-event-format.md) 1.2 and 1.3):

| Value | Contract (external) | Event format (in the log) |
|---|---|---|
| Instant | RFC 3339, may carry an offset | UTC, fixed millisecond precision, ending in `Z` |
| Time with a zone `zoned_datetime` | one string (with the offset and the zone name) | `{"instant": <instant>, "zone": <IANA zone name>}` |
| Interval on valid time | `{valid_from, valid_to}`, with `null` on an open end; for `date` granularity `valid_to_inclusive` is also given. The whole time span (item intervals, and the segment of a receipt that acts on the whole time span: a revoke of the whole, its undo, the candidate that include_later reverts together): `{valid_from: null, valid_to: null}`; start open (the write-back segment that reverts a revoke of the whole): `valid_from` is `null` | `{"from", "to"}`, with the open end omitted: `{"to"}` has an open start, `{"from"}` has an open end, `{}` is the whole time span (the whole time span of `scope_valid` is written `[{}]`; see 09 §1.2) |
| Integer, decimal, quantity, date, boolean, enum, text | the same on both sides (integers and decimals are both decimal strings) | same as on the left |
| "Existence" (whether this row / this segment exists) | write `"*"` in the position of the field name: the key of `fields`, and the field arrays in `unit` and in flags | `"existence"`; the `unit` of an item `target` is written `["existence"]` |
| Per-row result of a deletion | `result` | `outcome` (`results/<k>/target`), with the same values |
| Segments that execution will change (the impact of an item) | `impact.overwritten` (the segments overwritten) and `impact.filled_gaps` (the intervals without a value that are filled) | `overwritten_segment` of `impact/<k>`: a segment that carries `gap` (an interval without a value) goes into `filled_gaps` in the contract; the others (including a segment whose value is cleared to `null`) go into `overwritten` |
| Row hit as a suspected duplicate | `FlaggedDetail.related` (the group of key values that matched is given separately in `matched_values`) | `matched` (the `duplicate` of `write.base`, the `matched/<k>` of `item.created`) |

### 1.5 Targets

```ts
/** Locates a row / an entity / a derived row. Exactly one besides table is given (none for insert).
 *  Exception: when adding a key to a row that has no external key, the write op gives both row and external_key (04-contract 5.1). */
interface Target {
  table: TableName;
  row?: RowId;                             // event table, timeless table
  entity?: EntityId;                       // state table
  entity_key?: Record<FieldName, Value>;   // state table, when the schema declares entity_key: {"category": "Dining"}
  /** External key: for event tables and timeless tables whose schema declares external_key, the values of all the key fields: {"origin": "band_app", "external_id": "m-2"}.
   *  Used only for writes; the parameters of read operations do not accept it, and giving it reports invalid_argument. */
  external_key?: Record<FieldName, Value>;
  key?: Record<FieldName, Value>;          // the group key of a derived table: {"month": "2026-11-01"}; for an overall aggregate without grouping: the empty object {}. Read only
}

/** Row identification in results: the server always gives the ID; when there is a natural key / external key / group key it is given too. A derived row gives only key (the group key; an overall aggregate without grouping is the empty object {}). */
interface TargetRef {
  table: TableName;
  /** Given by a deletion's preview, receipt and item details, and by the receipt of its cancellation, when the table was dropped since: table is then the last name it had, and this is its ID, as another table may have that name now. As of the operation for a receipt, also when the request is sent again; as of the read for a preview and item details. */
  dropped_table?: TableId;
  row?: RowId;
  entity?: EntityId;
  entity_key?: Record<FieldName, Value>;
  external_key?: Record<FieldName, Value>;
  key?: Record<FieldName, Value>;
}
```

### 1.6 Principals

```ts
interface Actor {
  kind: "connection" | "user" | "member" | "system";
  id: string;            // a ConnectionId, a user ID, a member ID ("mb_…"), or "system"
  name: string;          // the connection name ("MacBook · Claude Code"), the name the user filled in for themselves (their ID when there is none, see below), a member's label, or "system"
  /** Given when the principal has been revoked (revoked) or deactivated by an import (disabled); not given when normal. The actor of the data it has written does not change, and the name is still displayed as before. */
  state?: "revoked" | "disabled";
}
```

The `Actor` in a write receipt (including a write triggered by `resolve`) takes the form it had at the time of that write operation: `name` is the name given by the last registration or renaming in the log that is not later than this write, and `state` is the state at that time. "This write" means the operation the receipt belongs to, not the earlier operation that `seq` in a field points to: for example, `by: {seq: 11, actor}` says that the value now in effect was given by operation 11, and the name and state of `actor` are still those at the time of this write. The results of read operations and administrative operations take the present ones. So a later renaming or revocation does not change the receipt of a write, and an idempotent replay gives the same principal as well ("The receipt of an idempotent replay" in [`03-data-model/04-write-and-read.md`](03-data-model/04-write-and-read.md)).

**A user's name** is not in the log: a genesis and an import register the user with an ID only. The user fills it in with `tenants.rename` (server mode); it is kept in the control plane only (architecture §5 `principal_names`), and the service layer puts it in `Actor.name`:

- **The results of read operations and administrative operations** give the present name, for old records in the history too; when it was never filled in, or was cleared, they give the ID. Whoever can see the record sees the name, connections included.
- **A write receipt always gives the ID**, not the name: the name is not in the log, so there is no "name at the time of the write" to take, and giving the present one would make an idempotent replay differ.
- The account's name and the display name of an external login are not used in its place: the person has not agreed to show them to others.
- It goes by the principal's ID: after an import, the user of the tenant the export came from (disabled) is given by ID; when it is the person's own export and the user ID is the same, by the name they filled in for this tenant.
- Local mode has no control plane and always gives the ID.

### 1.7 Parameters and results every operation has

```ts
interface CommonParams {
  /** An optional task identifier, self-reported. Reads and writes of the same task use the same value; it takes part in the fallback for ver / item_ver / sv and in the server-side request key. Passed in a request header on HTTP. */
  task?: string;
}

interface WriteCommonParams extends CommonParams {
  /** An optional explicit idempotency key. The window is 24 hours; the same key with different request content reports invalid_argument. Passed in a request header on HTTP. */
  idempotency_key?: string;
}

interface PageParams {
  limit?: number;                  // default 20, maximum 200
  cursor?: Cursor;
}

interface CommonResult {
  warnings?: Warning[];            // section 7
  notices?: Notice[];              // section 7, at most 3
}

interface PageResult {
  total: number;                   // the total number that satisfy the conditions
  next_cursor?: Cursor;            // not given when there is no next page
  truncated?: { shown: number; total: number };   // given when the surface cuts the result short according to the result budget; the cut point is the page boundary
}
```

---

## 2. Evidence

```ts
type EvidenceKind = "user_message" | "agent_note" | "tool_result" | "file_ref" | "source_ref";
type SourceLevel  = "user_stated" | "agent_inferred";      // external_authority @later

type EvidenceSegment = TextSegment | FileRefSegment | SourceRefSegment;

interface TextSegment {
  kind: "user_message" | "agent_note" | "tool_result";
  text: string;                    // required, non-empty
  level?: SourceLevel;             // overrides the default derived from kind. Not exposed on MCP
  stated_at?: Instant;             // optional: when this sentence was said / when this result was obtained. Unknown when not given
}

interface FileRefSegment {
  kind: "file_ref";
  name: string;                    // required
  mime: string;                    // required
  size: number;                    // required, in bytes
  sha256: string;                  // required, hexadecimal
  origin?: string;                 // source location (URL / path)
  excerpt?: string;                // text excerpt
  level?: SourceLevel;
  stated_at?: Instant;
}

interface SourceRefSegment {
  kind: "source_ref";
  id: SourceId;                    // an existing source in the same slot that was handed in by a caller; an api_call or page_action one, or one awaiting deletion within the grace period, cannot be referenced
}
```

The three evidence-related fields on an op (defined on `WriteOp`; `ResolveParams` takes only `evidence` and `evidence_by_field`, see 5.2):

```ts
interface EvidenceOnOp {
  /** Segments that belong to this op only. */
  evidence?: EvidenceSegment[];
  /** Indexes into the request-level evidence. When neither evidence nor evidence_refs is given, all the request-level segments are referenced. */
  evidence_refs?: number[];
  /**
   * Names the evidence per field: field name → an array of indexes. The indexes count the segments visible to this op: first the inline segments, then the request-level segments in the order of evidence_refs.
   * The reserved key "valid" refers to the origin of the interval parameters of a state table (the start, an explicit end).
   * A field whose value did not change counts as corroborated only if it appears here. The array cannot be empty, and an index cannot be out of bounds.
   */
  evidence_by_field?: Record<FieldName | "valid", number[]>;
}
```

Sources have two more kinds than evidence, `api_call` (the request itself when no evidence was given) and `page_action` (the request of a write a person made on the page of an Artifact), and one fewer, `source_ref` (a reference does not produce a new source). A "correction" is not a kind but an annotation derived from the write intent: when a source is used as a value source by a write with `intent: correct`, the read result carries `correction: true`.

```ts
type SourceKind = "user_message" | "agent_note" | "tool_result" | "file_ref" | "api_call" | "page_action";
```

---

## 3. Flags

Each row of a read result carries `marks` (not given when there is no flag).

```ts
interface Marks {
  /** There is an open conflict item; the value given is the value in effect as decided by the rule. A row can have several items. */
  disputed?: Array<{ item: ItemId; fields: Array<FieldName | "*">; spans?: Interval[] }>;   // "*" = what is disputed is whether this row / this segment exists; spans: the segments of the item interval
  /** There is a proposal that has not taken effect yet; the value given is the current value. */
  awaiting?: Array<{ item: ItemId; fields: Array<FieldName | "*">; spans?: Interval[]; proposed?: Values | null; proposed_revert?: { undo: Seq } }>;  // proposed: null = a proposed revoke; when the proposal is a revert, proposed is not given and proposed_revert is given
  /** The value has taken effect and is only flagged. */
  flagged?: Array<{ item: ItemId; reason: FlaggedReason; related?: TargetRef }>;   // related: among the rows matched, the row with the largest operation number; the full list is in the related of the item details
  /** This row has been corrected. */
  corrected?: true;
  /** This row has been revoked. Appears only with include_revoked: true. */
  revoked?: { seq: Seq };
  /** This target, read earlier by this connection, was affected later (per target; per segment on state tables); removed if the value is later restored. With several reasons, one is given: revoke > correct > retroactive > plan_changed. */
  possibly_affected?: { reason: AffectedReason };
  /** When read by instant and restored, part of the data at that time has been deleted. */
  partially_deleted?: true;
  /** This row is affected by a deletion that can still be canceled (within the grace period; for the criterion see "affected" in "Deletion · Cancelling a deletion and the grace period" in the data model). */
  pending_deletion?: { item: ItemId };
  /** A row / entity that a ref field of this row points to has been revoked, or has been privacy-deleted. The value of the referencing row does not change (the ID is kept) and is only flagged; when the revoke of the target is undone, the flag disappears. */
  dangling_ref?: Array<{ field: FieldName; state: "revoked" | "deleted" }>;
  /** A premise used by the current value of this row has since changed (04-contract 5.1 "The premises of a write"). The value was not touched; whether it still holds is for the reader to judge.
   *  Visible to any reader. At most 10 are listed, from newest to oldest by since; when there are more, premise_changed_total is given in addition. Adding and removing the flag do not change the ver of this row.
   *  Of several with the same since, the one declared later comes first. When the table (or slot) that the premise target is in is not visible to the reader, there is a second shape: only what belongs to this row itself (the fields covered and since),
   *  with the target, the declared fields, the version seen, the reason and the table name not given. When the table that the premise target is in has been deleted in a schema switch (reason is schema_switched),
   *  and the reader's range contains it (the whole slot, or it is listed by table ID), the first shape is given, with the table name and the declared fields as of the last version before the deletion;
   *  otherwise it is the second shape: the table merely being in the range now does not mean the reader could see the deleted one back then. */
  premise_changed?: Array<{
    premise: TargetRef;            // the row / entity the premise is on
    premise_fields?: FieldName[];  // the declared fields; absent = the whole row
    seen: Ver;                     // the version seen at the time of the declaration
    reason: PremiseReason;
    since: Seq;                    // the operation that made the premise differ from the value seen (after a deletion, it points to that deletion instead)
    fields: FieldName[];           // the fields in this row that this declaration covers
    declared: { seq: Seq; actor: Actor };   // which write declared it
  } | {
    hidden: true;                  // the premise target is not visible to the reader
    since: Seq;
    fields: FieldName[];           // the fields in this row that this declaration covers
  }>;
  premise_changed_total?: number;  // when premise_changed has more than 10 entries: the total count
  /** A derived row is computed at read time (the rule depends on "now", or a state table is read without a valid-time qualifier): the value depends on the time of the read, and this row carries no ver. */
  computed_at_read?: true;
  /** A linked table's row: fetched from the provider at read time; no ver, no sources, no history, and it may differ between two reads (04-contract "Reading linked tables"). */
  linked?: true;
  stale?: { job: JobId };                        // @later
  pending_extraction?: { fields: FieldName[] };  // @later
}

type FlaggedReason  = "duplicate_keys";
type AffectedReason = "correct" | "revoke" | "retroactive" | "plan_changed" | "applied_by_rule" /* @later */;

/** The reasons a premise changed. correct, revoke, retroactive and plan_changed have the same names and meanings as in AffectedReason; update: the premise was changed (an update on an event table or a timeless table also counts);
 *  deleted: a privacy deletion changed the value of the premise; schema_switched: a schema switch removed the declared field (including fields removed along with a table).
 *  When one write has both a retroactive part and a future part on the declared range, retroactive is taken. */
type PremiseReason = "correct" | "update" | "revoke" | "retroactive" | "plan_changed" | "deleted" | "schema_switched";

/** A derived row has no flags of its own and carries a summary over its inputs: among the base rows that fall into this partition (the rows after the WHERE of the rule; FILTER has no effect and HAVING is not involved),
 *  the number of rows that carry a flag on the fields the rule depends on, or on the "existence" of the row. The same kind of flag on the same row is counted once. Given even when all four items are 0. */
interface InputMarks {
  disputed: number;
  awaiting: number;
  flagged: number;
  premise_changed: number;   // the number of base rows that carry premise_changed on the fields the rule depends on
  items: ItemId[];       // the open items involved, in the string order of their IDs, at most 10
}
```

---
## 4. Read operations

### 4.1 A row in a read result

```ts
interface Row extends TargetRef {
  /** Always present on a base table row. Derived rows carry it too: the operation number of the latest operation that changed its value; it cannot be used for writes.
   *  A derived row computed at read time (marks.computed_at_read) does not carry it: it has no derived write, and its value depends on the moment of the read. Nor does a linked table's row (marks.linked). */
  ver?: Ver | HistoricalVer;
  historical?: true;             // a historical version read with as_of
  values: Values;                // field name → value. Contains only the requested fields (all by default)
  /** State table: the valid interval of this segment. One row per segment; the segments of the same entity have the same entity and ver.
   *  In history's as_of, on a row a deletion still pending touches, an end on a day no kept request states for a field read that ends there leaves this key out (valid_to_inclusive is left out with valid_to), and the row is marked partially_deleted;
   *  left out is not open: an open end is valid_to: null. */
  valid_from?: BizTime;
  valid_to?: BizTime | null;
  valid_to_inclusive?: DateStr;
  marks?: Marks;
  /** Base table rows only: the writer of the operation in ver, given only when it is not the caller itself (as_of of query and history). */
  changed_by?: Actor;
  input_marks?: InputMarks;      // derived rows only
  detail?: RowDetail;            // when detail is "detailed"
}

interface RowDetail {
  seq: Seq;                      // the operation number of the latest operation that changed it (the same number as in ver: a backfill from a schema switch does not count)
  recorded_at: Instant;
  fields: Record<FieldName, {
    field_id: string;
    level?: SourceLevel;         // the highest declared level among the value sources still present that have a literal match or are a page_action; not given without either
    literal: "hit" | "miss" | "na";   // literal match
    ref?: { values: Values };    // ref field: a summary of the referenced row
  }>;
  /** All premise declarations currently in effect on this row (including unchanged ones). A field means the same as in Marks.premise_changed; with state: current, reason and since are not given. Not given when there are no declarations.
   *  A declaration whose target table is not visible gives only hidden, state, since (when changed) and fields, the same as Marks. as_of of history does not give it (the state of premise declarations is not kept by moment). */
  premises?: Array<
    | { premise: TargetRef; premise_fields?: FieldName[]; seen: Ver;
        state: "current" | "changed"; reason?: PremiseReason; since?: Seq;
        fields: FieldName[]; declared: { seq: Seq; actor: Actor } }
    | { hidden: true; state: "current" | "changed"; since?: Seq; fields: FieldName[] }
  >;
}
```

### 4.2 `catalog`

```ts
interface CatalogParams extends CommonParams {
  /** list (default): the list of slots and tables. table: the fields and profile of some tables. schema: the complete schema document of a slot. */
  level?: "list" | "table" | "schema";
  slot?: SlotName;               // list: look at this slot only. schema: required
  /** schema only: reads the document of the whole slot after switching to this draft (IDs filled in, base_version is the current version), not the current version. A draft in any state can be read; a read record is made as usual.
   *  A draft that does not exist, does not belong to the slot or is not visible reports not_found (draft); when not all tables of the slot are within the visible range, its draft is not visible. */
  draft?: DraftId;
  tables?: TableName[];          // table: required, 1–10 tables
  limit?: number;                // list only: default 50, maximum 200 (counted in tables)
  include_profiles?: boolean;    // list only: each table of the page with its profile, as the table level gives it; default false
  /** list only: when true, each slot also gets counts (the number of rows and of pending items). Default false: Agents do not need it day to day and do not pay for it; the MCP tool does not expose it. */
  counts?: boolean;
  cursor?: Cursor;
}

type CatalogResult = CatalogList | CatalogTables | CatalogSchema;

interface CatalogList extends CommonResult, PageResult {
  level: "list";
  slots: Array<{
    slot: SlotName; slot_id: SlotId; sv: Sv; timezone: string;
    description?: UntrustedText;                 // the slot's description (the schema document's slot-level description); not given when there is none
    migration?: MigrationStatus;                 // while a migration is in progress
    /** Hints computed from this slot's data (04-contract.md section 10, catalog, "Hints at the list level"); not written to the store, kept per table until its slot is next written, the day changes in the slot's time zone, or a segment of a state table at `instant` granularity starts or ends.
     *  Only the visible base tables count; not given when they have no rows, nor for the slots after the page's hints reach the limit, or with tables left for a later call to work out (see hints_omitted).
     *  When a slot's tables span several pages, given only on the first page where it appears. */
    hints?: {
      common?: UntrustedText[];                  // common values, at most 8, by descending count; not given when no field counts
      latest?: DateStr;                          // latest record: the latest valid time not after today, as a date in the slot's time zone; not given when no event or state table has a row
      rows_about: "<10" | "10+" | "100+" | "1k+" | "10k+" | "100k+";   // the order of magnitude of the total rows of the visible base tables; each table counted no further than one past comfortable_rows, 100k+ the top
    };
    /** Given only with counts: true. rows: the sum of profile.rows of the base tables (counted as in the table level's profile; derived tables not counted);
     *  pending: the number of pending items the caller can see (as in pending's default list). */
    counts?: { rows: number; pending: number };
    /** aliases: aliases of the table, not given when there are none. Aliases take no part in name resolution (04-contract.md section 10, catalog). */
    /** profile: only with include_profiles, as CatalogTables' profile; never for a linked table or a derived table computed when read. */
    tables: Array<{ table: TableName; table_id: TableId; kind: "base" | "derived" | "linked"; description: UntrustedText; aliases?: UntrustedText[]; label?: Record<string, UntrustedText>; profile?: CatalogTables["tables"][number]["profile"] }>;
  }>;
  /** How many slots on this page were given no hints: the hints' total length reached the limit, or the slot has tables left for a later call to work out; not given when all were given. */
  hints_omitted?: number;
  /** Who the caller is (04-contract section 10 catalog). Always in the result of the list level; MCP's slot_list text does not show it. */
  caller: {
    actor: PrincipalId;
    kind: "user" | "member" | "connection";
    name?: UntrustedText;            // a connection's name, or a member's label; not given for a user session
    scopes: Scope[];                 // every scope for a user session
    slots: "all" | SlotId[];
  };
}

interface CatalogTables extends CommonResult {
  level: "table";
  tables: Array<{
    table: TableName; slot: SlotName; sv: Sv; timezone: string;
    table_id: TableId;                           // the table's ID, unchanged by a rename (data model "Identifiers and objects"); what a link to the table uses
    kind: "base" | "derived" | "linked";
    description: UntrustedText;
    aliases?: UntrustedText[];                   // aliases of the table, at most 8; they take no part in name resolution
    label?: Record<string, UntrustedText>;       // display name by language tag (07 "Display names"), not given when there is none; for people only: no name resolution, no matching of words
    link?: { provider: string; facts?: { rows?: number; earliest?: Instant; latest?: Instant } | { unavailable: true } };   // a linked table: its provider (not the target), and the provider's facts, asked once for this catalog (hints; unavailable when it cannot tell them now)                 // a linked table: the provider its rows come from (not the target)
    /** Not given for derived tables: none of the three values applies to a derived table. */
    time?: { type: "none" } | { type: "event"; field: FieldName } | { type: "state"; granularity: "date" | "instant" };
    entity_key?: FieldName[];
    external_key?: FieldName[];                  // key fields of the external key (event tables, timeless tables)
    duplicate_keys?: FieldName[][];
    together?: FieldName[][];                    // field groups: fields in the same group form one conflict unit
    fields: Array<{
      name: FieldName; type: FieldType; description: UntrustedText;
      aliases?: UntrustedText[];                 // aliases of the field, at most 8; they take no part in name resolution
      label?: Record<string, UntrustedText>;     // display name of the field, as the table's; never on a linked table's field
      required?: true; unit?: string; min?: string; max?: string; values?: string[];
      ref?: { table: TableName; target: "row" | "entity" };
      /** decimal and quantity fields: the number of decimal places and the rounding mode (when the schema does not declare them, the defaults filled in by the compiler). On write, digits beyond it are rounded by it (warning rounded). */
      precision?: { scale: number; rounding: Rounding };
      examples?: UntrustedText[];                // the latest K distinct values
    }>;
    /** depends_on: the fields the rule depends on, each written as "table name.field name" ("runs.distance"). A derivation rule does not cross slots; the table name is the short table name within the same slot, without a slot prefix. */
    rule?: { id: string; version: number; sql: UntrustedText; time_dependency: "none" | "bucketed" | "now"; depends_on: string[] };
    /** Profile: every table at level `table` carries it. The first version does not give the examples and described_by of a field; see 0.2.
     *  rows: for event tables and timeless tables, the number of rows not revoked; for state tables, the number of interval segments (adjacent segments with the same value in all fields are merged first; a revoke in a state table is an interval without a value and takes no row); for derived tables, their own number of rows.
     *  time_range: for event tables, the earliest and the latest value of the time field (only rows not revoked are counted); for state tables, from is the earliest interval start and to is the latest valid_to (exclusive, the same convention as every valid_to in the contract);
     *  for event tables, to is inclusive (the latest value of the time field); for state tables, to is not given when a segment continues without end;
     *  not given for timeless tables, derived tables and empty tables. A date type gives DateStr, an instant type gives Instant (UTC).
     *  A derived table computed at read time (rule.time_dependency is now) carries no profile. */
    profile?: {
      rows: number;
      time_range?: { from: BizTime; to?: BizTime };   // for state tables, to is not given when a segment continues without end
      /** Scale hint: given when the number of rows exceeds the comfortable line; computed at read time from the current number of rows and the limits shipped with the kernel; it does not enter an event and is not a data flag.
       *  large: above comfortable_rows and not above tested_rows; beyond_tested: above tested_rows. */
      scale?: { level: "large" | "beyond_tested"; comfortable_rows: number; tested_rows: number };
    };
    described_by?: { actor: Actor; sv: Sv };     // who wrote the description, and in which version
  }>;
}

type FieldType = "text" | "integer" | "decimal" | "boolean" | "enum" | "date" | "zoned_datetime" | "quantity" | "ref";

/** half_up: round half up, away from zero exactly at the half. half_even: round half to even exactly at the half. */
type Rounding = "half_up" | "half_even";

interface CatalogSchema extends CommonResult {
  level: "schema";
  slot: SlotName;
  sv: Sv;                        // with draft, the version this draft would become once confirmed; otherwise the current version
  draft?: DraftId;               // echoed unchanged when the draft parameter is given
  document: SchemaDocument;      // IDs and base_version are filled in; after editing it can be handed directly to schema_draft. With the draft parameter, the document of the whole slot after switching to that draft
  policy: SlotPolicy;            // read-only, 8.2. Always the policy currently in effect: a draft does not change the policy
}

/** The schema document. The authoritative definition of the format is in "Schema document format" in the data model. */
type SchemaDocument = Record<string, unknown>;

interface MigrationStatus {
  target_sv: Sv;
  state: "building" | "failed";
  progress?: { done: number; total: number };  // @later: in the first version the build is one transaction, with no progress before it commits
  item?: ItemId;                 // the corresponding schema_change (or @later migration_diff) item
  failure?: {                    // only in an item's detail, the build having failed on a value that does not convert: where the first such value is, worked out again on the log as it is when read (data model "Failure and crash"); never the value
    table: TableName;            // by its name in the version migrated from
    field: FieldName;
    row: RowId;
    reason: "out_of_range" | "unit_dimension";
  };
}
```

Example (`level: "list"`):

```json
{ "level": "list" }
```
```json
{
  "level": "list", "total": 3,
  "slots": [{
    "slot": "ledger", "slot_id": "sl_4KTZ…", "sv": 2, "timezone": "Asia/Shanghai",
    "description": "Household spending and budgets; not investments",
    "hints": { "common": ["rent", "fund", "takeout", "Hema"], "latest": "2026-12-15", "rows_about": "1k+" },
    "tables": [
      { "table": "expenses", "kind": "base", "description": "One row per expense" },
      { "table": "budgets", "kind": "base", "description": "Monthly budget per category" },
      { "table": "monthly_total", "kind": "derived", "description": "Total expenses per month" }
    ]
  }]
}
```

### 4.3 `query`

```ts
interface QueryParams extends CommonParams, PageParams {
  table: TableName;
  /** Read only this row (event tables, timeless tables) or this entity (state tables), holding together with where and the other conditions.
   *  When it does not exist, does not belong to this table, or is revoked (without include_revoked), empty rows are returned, not an error. Giving both reports invalid_argument / mutually_exclusive.
   *  row on a state table: invalid_argument / malformed; entity on an event or timeless table: invalid_argument / not_state_table; on a derived table: derived_table; on a linked table: linked_table, before the provider is asked (04-contract section 10 query).
   *  In this version MCP's saveslot_query does not expose these two parameters (the tool's parameters do not change). */
  row?: RowId;
  entity?: EntityId;
  /** Conditions are combined with "and". On a state table with valid_during, field can also be "valid_from" / "valid_to". */
  where?: Array<{ field: FieldName | "valid_from" | "valid_to"; op: WhereOp; value?: Value | Value[] | boolean }>;
  /** Default: event tables by occurrence time, descending; state tables by entity, then by valid_from; timeless tables by latest change, descending; derived tables by group key, ascending. */
  order?: Array<{ field: FieldName; dir?: "asc" | "desc" }>;
  fields?: FieldName[];
  /** A moment in valid time. State tables only. */
  valid_at?: BizTime;
  /** A valid-time interval [a, b). State tables: returns every segment that intersects it. Event tables: filters by the occurrence time field. */
  valid_during?: [BizTime, BizTime | null];
  /** Segments returned by valid_during: true = endpoints are cut to the interval. Default false. */
  clip?: boolean;
  /** Segments returned by valid_during: true (default) = merge adjacent segments with the same value in the selected fields. */
  coalesce?: boolean;
  /** Evaluation moment: "today" (for derived values that depend on "today") and reading a state table without a time qualifier both take it. When not passed, the moment of entry is used. */
  at?: Instant;
  include_revoked?: boolean;     // default false
  /** Default concise. detailed: each row also gets a RowDetail (4.1). Only where a Row is returned: query, and as_of of history. */
  detail?: "concise" | "detailed";
}

/**
 * = !=        all types
 * < <= > >=   integer, decimal, quantity (compared after conversion to the same dimension), date, zoned_datetime
 * in          value is an array; the applicable types are the same as for =
 * contains    text only: substring match, case-sensitive
 * is_null     value is a boolean: true = is empty, false = is not empty
 */
type WhereOp = "=" | "!=" | "<" | "<=" | ">" | ">=" | "in" | "contains" | "is_null";

/** One linked table a read used (04-contract "Reading linked tables"). */
interface LinkedRead {
  table: TableName;
  /** The business time range asked of the provider, start included, end not (no to when valid_during's end is null); none on a timeless table. */
  range?: { from: Instant; to?: Instant };
  /** The references with no business time condition read the default window of this many hours (on a table whose time field is a date, the whole days they make: the contract's "Reading linked tables"); when nothing else widened the fetch, range is that window. In sql, when another reference to the table has a range or the table is fetched whole for a derived table, range or whole says what was fetched, and this says what the references with no time condition keep. */
  default_window_hours?: number;
  /** Fetched whole, with no time range, for a derived table computed from it (`sql` reading it through the derived table); range is then absent. */
  whole?: true;
  /** What the provider filtered out for this caller: the stretches, the fields withheld (the table's field names), and why; never the values. */
  filtered?: Array<{ from?: Instant; to?: Instant; fields?: FieldName[]; reason: UntrustedText; reason_truncated?: true }>;
}

interface QueryResult extends CommonResult, PageResult {
  table: TableName; slot: SlotName; sv: Sv;
  rows: Row[];
  linked?: LinkedRead;           // when it reads a linked table
  /** Read at a moment (a later page reads at its first page's), and a row of the table lies then in a stretch an executed deletion erased: such a row is not listed (data-model 03-deletion "Reading as of one moment"). */
  partially_deleted?: true;
}
```

Example:

```json
{ "table": "expenses", "where": [{ "field": "date", "op": "=", "value": "2026-11-10" }] }
```
```json
{
  "table": "ledger.expenses", "slot": "ledger", "sv": 1, "total": 1,
  "rows": [{
    "table": "ledger.expenses", "row": "r_01JC8Z…", "ver": "v25.0",
    "values": { "date": "2026-11-10", "category": "Dining", "amount": { "value": "54", "unit": "CNY" }, "note": null },
    "marks": { "corrected": true }
  }]
}
```

A state table, `valid_during`:

```json
{ "table": "budgets", "where": [{ "field": "category", "op": "=", "value": "Dining" }],
  "valid_during": ["2026-10-01", "2027-01-01"] }
```
```json
{
  "table": "ledger.budgets", "slot": "ledger", "sv": 2, "total": 3,
  "rows": [
    { "table": "ledger.budgets", "entity": "e_01JCB2…", "entity_key": { "category": "Dining" }, "ver": "v55.0",
      "values": { "category": "Dining", "amount": { "value": "5000", "unit": "CNY" } },
      "valid_from": "2026-10-01", "valid_to": "2026-11-02", "valid_to_inclusive": "2026-11-01" },
    { "table": "ledger.budgets", "entity": "e_01JCB2…", "entity_key": { "category": "Dining" }, "ver": "v55.0",
      "values": { "category": "Dining", "amount": { "value": "3000", "unit": "CNY" } },
      "valid_from": "2026-11-02", "valid_to": "2026-11-10", "valid_to_inclusive": "2026-11-09" },
    { "table": "ledger.budgets", "entity": "e_01JCB2…", "entity_key": { "category": "Dining" }, "ver": "v55.0",
      "values": { "category": "Dining", "amount": { "value": "4000", "unit": "CNY" } },
      "valid_from": "2026-11-10", "valid_to": null }
  ]
}
```

### 4.4 `sql`

```ts
interface SqlParams extends CommonParams {
  /** A single SELECT. Tables and fields are given by name, and tables of several slots within the visible range can be referenced; state tables can use FOR VALID_TIME AS OF … / FROM … TO …; NOW() cannot be used.
   *  The allowlist is in "Restricted SQL" in the data model (03-data-model/11-restricted-sql.md). */
  sql: string;
  /** The values of the positional parameters $1, $2…: string, number, boolean, null. A quantity with a unit is passed as a decimal string in the unit declared for that column. */
  params?: Array<string | number | boolean | null>;
  max_rows?: number;             // rows per page. Default 100, maximum 1,000
  at?: Instant;                  // evaluation moment: saveslot_today(), saveslot_now() and reading a state table without a time qualifier all take it. When not passed, the moment of entry is used
  cursor?: Cursor;               // not exposed by MCP
}

interface SqlResult extends CommonResult {
  sv: Record<SlotName, Sv>;      // the schema version of each slot the query involves
  columns: Array<{ name: string; type: FieldType | "unknown"; unit?: string; label?: Record<string, UntrustedText> }>;   // label: a declared field taken as it is, its display name (03-data-model/11 "Output columns and their fields"); none for any other column
  /** One array per row, in the order of columns. The cells of integer, decimal and quantity columns are all decimal strings (consistent with §1; not written as JSON numbers even when the number is small), and the unit is in columns. The whole of rows is untrusted text. */
  rows: Array<Array<string | number | boolean | null>>;
  total?: number;                // given when it can be obtained cheaply
  next_cursor?: Cursor;
  truncated?: { shown: number; total?: number };
  /** A summary of flags computed from the set of row versions this query read. */
  marks_summary?: InputMarks & { possibly_affected?: number; partially_deleted?: true };
  linked?: LinkedRead[];         // when it references linked tables: one each
}
```

The result carries no `ver` and adds no row ID automatically (select `row_id` / `entity_id` in the query when needed). Example:

```json
{ "sql": "SELECT category, sum(amount) AS total FROM expenses WHERE date >= $1 GROUP BY 1 ORDER BY 2 DESC",
  "params": ["2026-11-01"] }
```
```json
{
  "sv": { "ledger": 1 },
  "columns": [{ "name": "category", "type": "text" }, { "name": "total", "type": "quantity", "unit": "CNY" }],
  "rows": [["Dining", "54"], ["Transport", "35"]],
  "total": 2,
  "marks_summary": { "disputed": 1, "awaiting": 0, "flagged": 0, "premise_changed": 0, "items": ["pi_7C2E…"] }
}
```

### 4.5 `history`

```ts
type HistoryParams = TimelineParams | AsOfParams | ChangesParams | CompositionParams;

interface TimelineParams extends CommonParams, PageParams, Target {
  mode?: "timeline";             // default
  expand_sources?: boolean;      // with excerpts of the original text
}

interface AsOfParams extends CommonParams, PageParams, Target {
  mode: "as_of";
  /** Recorded time: an operation number, an instant, or "at the time of a read". */
  as_of: RecordPoint | { read: ReadId } | { task: string };
  /** When not given, a state table entity returns all segments known at that time. */
  valid_at?: BizTime;
  detail?: "concise" | "detailed";   // same as QueryParams.detail
}

interface ChangesParams extends CommonParams, PageParams {
  mode: "changes";
  table: TableName;              // a base table. A derived table reports invalid_argument (derived_table)
  row?: RowId; entity?: EntityId; entity_key?: Record<FieldName, Value>;   // no target = the whole table
  /** Exclusive. Required. "my_last_read" = the latest position this connection has read (with task, only the same task counts), recognized by the range the read covered (a call on the whole table only recognizes reads that covered the table); if there was no read, reports read_first (no_read); if it was read only under another task, reports read_first (task_mismatch). 0 looks from the beginning. */
  since: RecordPoint | "my_last_read";
  /** Inclusive. Default latest. */
  until?: RecordPoint;
}

interface CompositionParams extends CommonParams, Target {   // @later
  mode: "composition";
  as_of?: RecordPoint;
}

interface TimelineResult extends CommonResult, PageResult {
  mode: "timeline";
  /** sv: the current version. All values, units and field names in entries are in this version's shape (except affected): values from before a switch are the converted ones in the new version's tables. */
  target: TargetRef; sv: Sv;
  timezone: string;              // the slot's time zone (same as timezone in catalog): instants in the result are shown in it
  /** The current version. Only it can be used for writes; returning it counts as a per-row read. */
  ver: Ver;
  entries: TimelineEntry[];      // newest first
  /** The reads (of any connection) that read each version; seq is the version read. No query conditions are given. Given on the first page only. */
  reads?: Array<{ read: ReadId; seq: Seq; at: Instant; actor: Actor; task?: string }>;
  /** The target has a stretch of record time an executed deletion erased (data-model 03-deletion "The version table when a deletion is executed"): given on every page. For operations numbered in (o, c] of a stretch [o, c), the row's before is not given; o keeps its own. */
  partially_deleted?: true;
}

interface TimelineEntry {
  seq: Seq;
  recorded_at: Instant;
  actor: Actor;
  intent: VersionIntent;
  /** How this write came about: not given for an ordinary write. */
  via?: { resolve: ItemId; decision: Decision } | { deletion: ItemId; action: "confirm" | "cancel" } | { undo: Seq }
      | { schema: { sv: Sv } };   // a value filled in by a constant backfill at a schema switch: the actor is system, and there is no source data
  valid?: Interval;              // state table: the largest interval this write touches; per-field ones are in fields
  /** On a state table, a field can have several items in one write (the segments differ in value or result); the value is then an array ordered by interval. */
  fields: Record<FieldName | "*", TimelineField | TimelineField[]>;
  /** This write also wrote fields that have since been dropped: those fields are not in the current version and do not appear in fields, with neither name nor value; to see them, read this entry's seq with as_of of history. */
  dropped_fields?: true;
  /** The premises this write declared, in the same shape as the write receipt (5.1), one to one with the request; state is the current state. A restate and a clear are one entry each (fields may be empty); for a clear it is an empty array.
   *  Several ops on the same row in one request are one entry each, and within the same operation number they go by op index from largest to smallest (consistent with newest first for the whole table).
   *  A declaration that no longer counts (superseded by a later declaration on the same target, or cleared) gives state: "ended", without reason and since: it takes part in no flag now.
   *  When the table (or slot) of the premise target is not visible to the reader, that entry takes a third shape: an intentional exception, giving state and since, and not giving what changed and how
   *  (the target, the declared fields, the version seen, the reason and the table name); the count and order stay as they are. The ended and the not-visible shapes appear only in timeline (they are not in a receipt: the writer can see the targets it declared).
   *  Later pages stop at the operation number of the first page, but state and since are current, so since can be greater than the operation number a page stops at. */
  premises?: Array<OpResult["premises"][number] | {
    target: TargetRef; fields?: FieldName[]; ver: Ver;
    state: "ended";                // superseded or cleared
  } | {
    hidden: true;                  // the premise target is not visible to the reader
    state: "current" | "changed" | "ended";
    since?: Seq;                   // only when state is changed
  }>;
  /** Derived values are given by the derived table's definition at the time of that write (derived tables keep no history). When a later switch changed that derived table (its rule version changed or it was rebuilt), sv is given: these derived values are of that version. */
  affected?: { derived: DerivedChange[]; reads: number; sv?: Sv };
}

interface TimelineField {
    result: TimelineResultCode;  // the latest one given prevails: the result at write time, or the result restated later by a privacy deletion
    no_value?: true;             // this item (a revert, taking the previous value) sets the field to no value (state table: over its interval)
    uncovered?: true;            // this item (a revert, taking the previous value) only makes the reverted write stop taking effect in this segment, and gives no value: this segment returns to the gap left by the revoke
    /** Only on an item of "*": false = this item revokes the record (state table: over its interval), true = it brings the record back. It says what the item does; whether it is in effect is in result. The same sense as the after of "*" in ChangesResult, but as the latest one given has it, as for result: a privacy deletion can turn one into the other, and ChangesResult keeps the change as it was. Not given on any other item, nor when the log cannot tell. */
    exists?: boolean;
    before?: Value; after?: Value;
    valid?: Interval;            // state table: the interval this item resolved to (the latest one given prevails: at write time, or re-resolved later by a privacy deletion)
    removed?: true;              // the content has been removed by a deletion; result is then removed
    /** schema_const: this value comes from the constant backfill at the schema switch to version sv (the constant has no source data and no privacy deletion clears it from the schema; on a state table the stretch filled can go with one). */
    sources?: { value: SourceRef[]; operation: SourceRef[]; schema_const?: { sv: Sv } };
}

interface SourceRef {
  id: SourceId; kind: SourceKind;
  correction?: true;             // used as a value source by a correction write
  level?: SourceLevel; literal?: "hit" | "miss" | "na";
  text?: UntrustedText;          // when expand_sources: true; not given for a deleted one
  removed?: true;
}

interface AsOfResult extends CommonResult, PageResult {
  mode: "as_of";
  as_of: { seq: Seq; recorded_at?: Instant };   // earlier than the first operation: seq is 0, with no recorded_at
  sv: Sv;                        // the schema version at that time, by which values are interpreted
  timezone: string;              // the slot's current time zone (same as timezone in catalog): instants in the result are shown in it
  rows: Row[];                   // ver is a HistoricalVer, historical: true; empty if the target did not exist at that time
  /** Something was not given for a deletion: a row carries partially_deleted, or a stretch is not listed (a value withheld and no field with a value to give; or, with valid_at, only the end not given could decide whether it hits), these for a deletion still pending; or a row or entity lies at this moment in a stretch an executed deletion erased, and is not listed.
   *  Given when the result is empty too: that is not the target missing then. */
  partially_deleted?: true;
  other_reads?: Array<{ read: ReadId; seq: Seq; at: Instant }>;   // with as_of: {task}: the other reads of this target by the same task, latest first
}

/** before / after are not given when there is no value, nor when a contribution a deletion removed gave it (the entry then carries partially_deleted). "*": a boolean, true means exists. */
interface ChangedField { before?: Value; after?: Value }

interface ChangesResult extends CommonResult, PageResult {
  mode: "changes";
  target: TargetRef;             // the table, or the row / entity looked at
  /** The current version. All values, units and field names in changes are in this version's shape: values from before a switch are the converted ones in the new version's tables, and the conversion itself is not a change. */
  sv: Sv;
  timezone: string;              // the slot's time zone (same as timezone in catalog): instants in the result are shown in it
  since: Seq; until: Seq;        // the resolved operation numbers: after (exclusive) up to and including this one
  /** Newest first. One entry is the change one operation made to one row / entity. */
  changes: Array<{
    seq: Seq; recorded_at: Instant; actor: Actor;
    intent: VersionIntent;       // includes deletion, deletion_cancelled: versions produced by a deletion confirmation or cancellation; deletion also for the entry at the start o of a stretch an executed deletion erased, whose seq, actor and recorded_at are then operation o's
    target: TargetRef;
    /** Lists only the fields whose value actually changed; dropped fields do not appear. An operation that makes this row / entity go from absent to present always has an entry, and fields can be empty: an addition (it wrote values only to fields dropped later), or, on event and timeless tables, the confirmation or cancellation of a deletion bringing a whole row back (none of the returning row's fields holds a value); an entry with empty fields can only be one of these two. Event tables, timeless tables: one object per field. State tables: each field is an array ordered by interval, each segment with its own interval (the same shape as TimelineField[] in timeline). "*" is whether this row / this segment exists, given when a revoke or the undo of a revoke changes it, and when a row goes to having no record, or from having none to being revoked: on event and timeless tables a single object, without the side that has no record; on state tables an array by segment, each with before.
     *  A stretch an executed deletion erased has one entry at each end (04-contract "`history`"): the one at its start o has only "*", a single object with before only; the one at the confirmation c has "*" as a single object with after only (not per segment on a state table either), plus the after of each field with a value.
     *  On event and timeless tables, when a deletion in its grace period takes a whole row away, the entry at the confirmation (intent deletion, partially_deleted) also has "*" as a single object with before only, and each field that had a value gives its before and no after: {} where it came from the deleted content, the value where it came from kept content. A single "*" with before only always means "this row has no record from this operation on"; whether the deletion that took it away can still be cancelled is in pending (a write to the row also gets not_found with deletions; timeline answers as usual). The deletion_cancelled entry of a cancellation that brings the row back gives no "*". Where a deletion is cancelled while another one still makes the row absent, the "*" of the deletion_cancelled entry also has before only; so has that of a write that ends a revoke on a row whose required field was deleted (before is false). A single "*" with after only: no record before it can be given, and the entry gives the whole row from here on; besides c, it is given where a row goes from absent to revoked (after is false, intent deletion or deletion_cancelled). All six changes are in 04-contract "the three states of a row". */
    fields: Record<FieldName | "*", ChangedField | Array<ChangedField & { valid: ChangeInterval }>>;
    /** A field's before or after came from a contribution a deletion removed (in its grace period or carried out): that side is not given (data-model "Deletion · Version table"); or an end of a stretch's valid is left out (ChangeInterval), judged for deletions still pending only. Also used for the two ends of a stretch an executed deletion erased (the entries at o and c). */
    partially_deleted?: true;
  }>;
  /** A row or entity of the result's target has a stretch of record time [o, c) an executed deletion erased that shares an operation with the window (by the operation numbers of head events), or the window covers only the stretch's c where the deletion took the row away whole (no entry at c): that time is not without changes, it cannot be read. Given also when there is no entry. */
  partially_deleted?: true;
}
```

Example (`timeline`):

```json
{ "table": "expenses", "row": "r_01JC8Z…" }
```
```json
{
  "mode": "timeline", "target": { "table": "ledger.expenses", "row": "r_01JC8Z…" }, "sv": 1, "timezone": "Asia/Shanghai", "ver": "v25.0", "total": 2,
  "entries": [
    { "seq": 25, "recorded_at": "2026-11-10T12:41:07+08:00",
      "actor": { "kind": "connection", "id": "ci_01A…", "name": "MacBook · Claude Code" }, "intent": "correct",
      "fields": { "amount": { "result": "applied",
        "before": { "value": "45", "unit": "CNY" }, "after": { "value": "54", "unit": "CNY" },
        "sources": { "value": [{ "id": "s_2", "kind": "user_message", "correction": true, "level": "user_stated", "literal": "hit" }], "operation": [] } } },
      "affected": { "derived": [{ "table": "ledger.monthly_total", "key": { "month": "2026-11-01" }, "field": "total",
        "before": { "value": "45", "unit": "CNY" }, "after": { "value": "54", "unit": "CNY" } }], "reads": 0 } },
    { "seq": 21, "recorded_at": "2026-11-10T12:31:40+08:00",
      "actor": { "kind": "connection", "id": "ci_01A…", "name": "MacBook · Claude Code" }, "intent": "insert",
      "fields": {
        "date": { "result": "applied", "after": "2026-11-10",
          "sources": { "value": [{ "id": "s_1", "kind": "user_message", "literal": "miss" }], "operation": [] } },
        "category": { "result": "applied", "after": "Dining",
          "sources": { "value": [{ "id": "s_1", "kind": "user_message", "literal": "miss" }], "operation": [] } },
        "amount": { "result": "applied", "after": { "value": "45", "unit": "CNY" },
          "sources": { "value": [{ "id": "s_1", "kind": "user_message", "level": "user_stated", "literal": "hit" }], "operation": [] } } } }
  ]
}
```

### 4.6 `sources`

```ts
interface SourcesParams extends CommonParams, PageParams {
  mode?: "list" | "search" | "get";   // default list
  slot?: SlotName;
  kind?: SourceKind;
  from?: Instant;                     // recorded time, [from, to); without an offset, in the time zone of the slot given, which is then needed (04-contract section 4)
  to?: Instant;
  q?: string;                         // search: required. In the first version, substring match
  id?: SourceId;                      // get: required
}

interface SourcesListResult extends CommonResult, Omit<PageResult, "total"> {
  mode: "list" | "search";
  /** Always for list. For search, only when the source data the filters take can be scanned in full by one call (all the matches); otherwise not given, and next_cursor says more may follow (04-contract sources). */
  total?: number;
  sources: Array<{
    id: SourceId; kind: SourceKind; slot: SlotName;
    recorded_at: Instant; stated_at?: Instant; actor: Actor;
    correction?: true;                // used as a value source by a correction write
    excerpt?: UntrustedText;          // the first 200 characters of the original text; not given for a deleted or pending-deletion one
    file?: { name: UntrustedText; mime: string; size: number };
    deletion?: SourceDeletion;
  }>;
}

interface SourcesGetResult extends CommonResult {
  mode: "get";
  id: SourceId; kind: SourceKind; level: SourceLevel; slot: SlotName;
  recorded_at: Instant; stated_at?: Instant; actor: Actor;
  correction?: true;                  // used as a value source by a correction write
  text?: UntrustedText;
  file?: { name: UntrustedText; mime: string; size: number; sha256: string; origin?: UntrustedText; excerpt?: UntrustedText };
  /** What data it produced. role: value means it is the value source of these items (when it is also the operation source or the interval source of the same item, only this one is listed); operation means it is the operation source of this operation; interval means it is the source of the interval parameters of these items (valid_sources of writes with an interval and of revokes on state tables), listed only when it serves only as an interval source. */
  produced?: Array<{ target: TargetRef; seq: Seq; fields: FieldName[]; role: "value" | "operation" | "interval" }>;   // at most 50 entries (one entry is one merged group), the earliest 50 in this order: by operation number ascending; no paging
  produced_total?: number;            // how many entries produced has in all, counting only the tables the caller can see; given whenever produced is given
  deletion?: SourceDeletion;          // when it is given, text / file / produced are not given
}

/** pending: within the grace period, the content cannot be read and the deletion can be cancelled; with overdue, past its expiry but not yet physically erased, and it can no longer be cancelled (as in DeletionDetail). removed: physically erased. */
type SourceDeletion =
  | ({ state: "pending"; item: ItemId; expires_at: Instant; overdue?: true } & CancelLimit)   // CancelLimit: section 4.8
  | { state: "removed"; at: Instant; reason: TombstoneReason };

/** expiry: the grace period expired. restore_backfill: re-applied from the deletion register after restoring a backup. import_placeholder: a tombstone added at import for an item that was a pending-deletion placeholder in the export. */
type TombstoneReason = "expiry" | "restore_backfill" | "import_placeholder";
```

Example (`get`):

```json
{ "mode": "get", "id": "s_2" }
```
```json
{
  "mode": "get", "id": "s_2", "kind": "user_message", "correction": true, "level": "user_stated", "slot": "ledger",
  "recorded_at": "2026-11-10T12:41:07+08:00",
  "actor": { "kind": "connection", "id": "ci_01A…", "name": "MacBook · Claude Code" },
  "text": "No, lunch was 54 yuan",
  "produced": [{ "target": { "table": "ledger.expenses", "row": "r_01JC8Z…" }, "seq": 25, "fields": ["amount"], "role": "value" }]
}
```
### 4.7 `deletion_preview`

```ts
type DeletionPreviewParams =
  | (CommonParams & PageParams & {
      kind: "privacy" | "evidence" /* @later */;
      /** The source data to delete. Required and non-empty; must all belong to the same slot. */
      sources: SourceId[];
      rows?: Target[];               // @later: remove all contributions to these rows
    })
  | (CommonParams & {
      /** Deleting a whole slot. Takes only slot_id: a name gets invalid_argument (param: "slot_id").
       *  Needs saveslot.delete and the slot in the caller's range; the confirmation (delete) is for user sessions only. */
      kind: "slot";
      slot_id: SlotId;
    })
  | (CommonParams & PageParams & {
      /** Produce the preview again for an existing dc_. Not exposed over MCP. */
      confirm: DeleteConfirm;
    });

interface DeletionPreviewResult extends CommonResult, PageResult {   // paging applies to rows[] only; total is the total number of rows
  confirm: DeleteConfirm;
  confirm_expires_at: Instant;
  /** When the grace period would end if confirmed now (the confirmation instant plus the grace period), as for a whole slot's preview; at confirmation DeleteResult.deletion.expires_at gives the instant it ends.
   *  Worked out at the moment the preview is produced, also when it is produced again by {confirm}; it is not part of the impact summary the dc_ is bound to. */
  grace_until: Instant;
  /** As in CancelLimit (section 4.8), if confirmed now; worked out and left out of what the dc_ is bound to as grace_until is. */
  cancellable_until?: Instant;
  cancellable_until_by?: ItemId;
  slot: SlotName;
  kind: "privacy" | "evidence" /* @later */;
  totals: { sources: number; rows: number; derived: number };
  rows: DeletionRowResult[];
  /** Writes that were not in effect and will take effect because of the deletion. At most 50, with a total given separately. */
  /** valid: the overall range over which this write will take effect (for several segments, the overall range; the per-segment results are in the timeline after execution). */
  now_effective: Array<{ seq: Seq; target: TargetRef; fields: Values; valid?: Interval; item: ItemId; item_becomes: "superseded" | "open" }>;
  now_effective_total: number;
  /** Writes whose conflict will disappear because of the deletion but which are still high-impact: they turn into awaiting confirmation and do not take effect directly. */
  now_awaiting: Array<{ seq: Seq; target: TargetRef; fields: Values; valid?: Interval; from_item: ItemId; impact: AwaitingImpact }>;
  now_awaiting_total: number;
  /** What a connection did under undo_revoke_others = user_confirms that did not remove segments another principal wrote before and will after the deletion (contract §10 deletion_preview):
   *  undos and revokes already in effect (seq is that write), or take_candidate, take_previous, revoke on a flagged item (seq is that resolve, with item and decision).
   *  writers: the writers of the segments removed other than that connection, that is, the other principals the undo_revoke_others check speaks of (the writer in data-model "Undoing a write (`undo`)"); segments that connection wrote itself are not counted. They take effect as recorded; listed only so that the side confirming the deletion sees them first; computed, not in the deletion event. Not given when there are none; at most 50, with the total. */
  now_removes_others?: Array<{ seq: Seq; target: TargetRef; item?: ItemId; decision?: Decision; writers: Actor[] }>;
  now_removes_others_total?: number;
  /** State tables only: values that are not deleted and are read on fewer days after the deletion. The fields of one write on one entity whose before and after are the same make one entry. Exactly one of from_seq and schema_const, with the meaning they have in reverted_to.
   *  after empty: read on no day any more. lost: the stretches where they are no longer read, and why ("What the preview and the receipt must state" in the data model). An entity deleted whole is not listed.
   *  Computed, not in the deletion event. Not given when there are none; at most 50 entries, with the total given separately. */
  now_shorter?: Array<{ from_seq?: Seq; schema_const?: { sv: Sv }; target: TargetRef; fields: Values; before: Interval[]; after: Interval[];
    lost: Array<{ valid: Interval; reason: "end_recomputed" | "no_required_value" | "revoked" | "covered" | "undone" | "undecided" | "closed_with_item" | "constant_deleted" | "judged_again" }> }>;
  now_shorter_total?: number;
  /** Values that stand (before, given by the write seq) and that a choice made in a conflict (by: the resolve) covers only after the deletion: one entry for each stretch of a field, with the value it gets (after; null: no value).
   *  Computed, not in the deletion event. Not given when there are none; no cap, so there is no total. */
  now_overridden?: Array<{ by: Seq; decision: "take_candidate" | "take_previous"; seq: Seq; target: TargetRef; field: FieldName; valid?: Interval; before: Value | null; after: Value | null }>;
  /** The rows and entities that will lose a stretch of their history when the deletion is carried out (data-model "The version table when a deletion is executed"): from `from` (the start o defined there, an operation number: usually the earliest write deleted, or an earlier confirmation or cancellation of a deletion, or a schema switch whose constant goes too) to the confirmation, what they were then can no longer be read, fields not deleted included.
   *  values_unchanged: the row exists and its values now stay as they are; only the history goes. A row that exists neither before nor after (revoked) does not carry it: the values kept on it may change.
   *  Not given when there are none; at most 50, with the total. Rows that are not in the per-row results and rows whose result is sources_changed come first, then the others; each group by table ID, then row ID. history_erased_tables has the number of rows of each table (all of them), with dropped_table for a dropped one. Computed, not in the deletion event; not given for the deletion of a whole slot. */
  history_erased?: Array<{ target: TargetRef; from: Seq; values_unchanged?: true }>;
  history_erased_total?: number;
  history_erased_tables?: Array<{ table: TableName; dropped_table?: TableId; count: number }>;
  /** Items that will be superseded because of the deletion. */
  superseded: Array<{ item: ItemId; type: ItemType; reason: SupersededReason }>;
  superseded_total: number;
  /** Derived tables whose group key comes from a free-text field: when the holder's source is deleted and the group has no rows after the deletion (emptied by it, or already empty), the key value is cleared with it. */
  group_keys_cleared?: Array<{ table: TableName; count: number }>;
  /** Rows that still reference a row / entity that will be deleted as a whole row: they stay unchanged, and later reads carry a dangling_ref flag. At most 50, with a total given separately. */
  dangling_refs: Array<{ target: TargetRef; field: FieldName; to: TargetRef }>;
  dangling_refs_total: number;
  /** What will not be deleted. connection_names: the name of a connection and the label of a member are not derived from source data, so they are outside the cascade.
   *  operation_labels: for operations that have no source data (submitting a schema draft, confirming a deletion, a resolve that carries neither evidence nor a note), the self-reported task and the explicit idempotency key; there is no provenance to follow for deleting them. */
  not_deleted: Array<{ kind: "external_file" | "schema_text" | "retained_metadata" | "connection_names" | "operation_labels"; sources?: SourceId[] }>;
  /** Source data that is kept after the deletion but no longer supports any data: only those that go from "supported data" to "supports nothing" as a result of this deletion.
   *  They are outside the scope of this deletion and are kept as usual; this lets the caller decide whether to delete them as well. At most 50, with a total given separately. */
  orphaned_sources: SourceId[];
  orphaned_sources_total: number;
  /** Advance notice: rows whose premise is the values that will be changed carry premise_changed (reason: deleted) after the deletion; they are not deleted themselves. rows has at most 50 rows, and count is the total. Not given when there are none. */
  premise_affected?: PremiseAffected;
  /** Local mode: if saveslot is not running at expiry, the physical erasure is carried out at the next start. */
  local_deferred?: true;
  /** The Artifacts that reference this slot (worked out by the service layer from application-layer storage, 12-artifacts/04-lifecycle §4). Their Specs are not in the cascade, and old revisions keep the original text;
   *  removing all revisions can only be done by deleting that Artifact (artifact.delete). Absent when there are none. */
  affected_artifacts?: Array<{ id: ArtifactId; title: UntrustedText; shared_with?: number; public?: true }>;   // shared_with: the number of accounts it is shared with now, left out when none (12-artifacts/06-sharing); public: anyone with the link can see it now (12-artifacts/07-public-links)
  reextract?: Array<{ target: TargetRef; fields: FieldName[] }>;   // @later
  cleared?: Array<{ target: TargetRef; fields: FieldName[] }>;     // @later
  collateral_rows?: TargetRef[];                                   // @later
}

interface DeletionRowResult {
  target: TargetRef;
  /** sources_changed: the values did not change; the row is listed because its givers, judgement results or the blocks that gave them are given again (for example: the value given by a deleted write is also given by a corroboration or a later write;
   *  the undo of a write that gave a gap is resolved again because of the deletion and the gap is still in its original place; an item is merely restated unchanged). */
  result: "deleted" | "kept_fields_cleared" | "fields_reverted" | "resegmented" | "sources_changed";
  /** The row or entity does not exist before the deletion and exists after it: for example, the deletion takes the revoke with an interval that removed it out of effect, or an earlier deletion took it and a required field it lacks was made optional since. result is then fields_reverted, and what it looks like is in after. Not given otherwise. Worked out in the preview and the receipt, not in the event: a replayed receipt has it for an entity, whose fields_reverted means only this, and not for a row (omitted: rows). */
  absent_before?: true;
  /** What it looks like after the deletion. Event tables and timeless tables give values; state tables give spans. Not given when deleted; nor for a row of an event or timeless table that does not exist after the deletion and was not deleted by it: it did not exist before either (revoked throughout), its result is sources_changed, and what the deleted sources gave it is removed from its history. A row that exists after with every field empty gives values empty, so whether after is given tells the two apart. */
  after?: { values?: Values; spans?: Span[] };
  /** State tables only: the intervals that go from having a value to having no value after the deletion, with the cause. Not given when there are none; nor when the whole entity is deleted, which result says. An interval is listed once: one inside the part by which a revocation is extended through this deletion takes revocation_extended, otherwise required_field_removed (also where it already lay inside a revocation and only a write filling that hole is deleted).
   *  required_field_removed: a required field has no remaining contribution there.
   *  revocation_extended: a revoke that carries only a start has its end stopped at a stop point given by a deleted write, and after the deletion it extends past it;
   *  a write that falls within the extended part does not carry all required fields and cannot support this segment. */
  gaps_opened?: Array<{ valid: Interval; cause: "required_field_removed" | "revocation_extended" }>;
  cleared?: FieldName[];             // kept_fields_cleared: the fields that become empty
  /** Each field whose value becomes that of another write, one entry for each stretch, in the order of time; valid on state tables only. Not given when there are none, nor when the whole row is deleted.
   *  A stretch is listed where the value after the deletion is different from the one before (or there was none), and the write that gives it was in effect before the deletion too. That write may be earlier than the one deleted, or later: a write given no end stopped at the deleted write, and extends over the stretch after the deletion.
   *  Not listed: a stretch where the value is the same and only its giver changes; one where an optional field becomes empty (see after); a value of a write that takes effect because of the deletion (in now_effective); what a choice made in a conflict covers (in now_overridden). Adjacent stretches with the same value, origin and reason are one entry.
   *  Exactly one of from_seq and schema_const is present: the value of a particular write, or a constant backfill filled in when schema version sv was switched to (there is no write to point to). from_seq is the write that said the value, also where an undo or a resolution wrote it back.
   *  At most 50 entries for each row, the earliest of all its fields; when there are more, reverted_to_total gives the number of all of them.
   *  reason says why the stretch was otherwise before, the first that applies: revert_source_removed, an undo had written back the value (or its absence); revoke_removed, a revoke left the entity without a value there; otherwise later_write_removed, a write that lay over it, or that another write's end stopped at, is deleted. */
  reverted_to?: Record<FieldName, Array<{ value: Value; from_seq?: Seq; schema_const?: { sv: Sv }; valid?: Interval; reason: "later_write_removed" | "revert_source_removed" | "revoke_removed" }>>;
  reverted_to_total?: number;
  /** State tables only: the intervals without a value before the deletion and with one after it, the counterpart of gaps_opened; adjacent ones are one. Not given when there are none, nor for an entity that does not exist before the deletion. The values are in reverted_to or now_effective. Computed, not in the deletion event. At most 50, the earliest; when there are more, gaps_closed_total gives the number of all of them. */
  gaps_closed?: Interval[];
  gaps_closed_total?: number;
  /** For each required field, the contributions of the writes that remain after the deletion (an empty array = none): the row continues to exist because of them. */
  basis?: Record<FieldName, Seq[]>;
  /** This row is kept, but its external key is removed together with the deleted contributions: if a connector later syncs the same record again, it adds a different row. See also the warning external_key_resync. */
  external_key_removed?: true;
  /** The external key of this row will be frozen by this deletion: while frozen it cannot be transferred, and any sync by it is skipped. Given only on rows whose key will be frozen; the key value is not listed.
   *  also_by: other deletions on the same key that have not been executed. When present, the key is still frozen after this item is cancelled, until these are all cancelled or executed. */
  external_key_frozen?: { also_by?: ItemId[] };
  /** Other evidence segments in the same write: they can be corroborated field by field with source_ref + evidence_by_field before deleting. */
  co_evidence?: Array<{ seq: Seq; fields: FieldName[]; sources: SourceId[] }>;
}

/** The values over one stretch of valid time on a state table. values: null = no value over this stretch. */
interface Span extends Interval { values: Values | null }
```

Example:

```json
{ "kind": "privacy", "sources": ["s_2"] }
```
```json
{
  "confirm": "dc_8ZqK1v…", "confirm_expires_at": "2026-11-11T09:20:00+08:00", "slot": "ledger", "kind": "privacy",
  "totals": { "sources": 1, "rows": 1, "derived": 1 }, "total": 1,
  "rows": [{
    "target": { "table": "ledger.expenses", "row": "r_01JC8Z…" }, "result": "fields_reverted",
    "after": { "values": { "date": "2026-11-10", "category": "Dining", "amount": { "value": "45", "unit": "CNY" } } },
    "reverted_to": { "amount": [{ "value": { "value": "45", "unit": "CNY" }, "from_seq": 21, "reason": "later_write_removed" }] },
    "basis": { "date": [21], "category": [21], "amount": [21] }
  }],
  "now_effective": [], "now_effective_total": 0,
  "now_awaiting": [], "now_awaiting_total": 0,
  "superseded": [], "superseded_total": 0,
  "dangling_refs": [], "dangling_refs_total": 0,
  "not_deleted": [{ "kind": "schema_text" }, { "kind": "retained_metadata" }, { "kind": "connection_names" }, { "kind": "operation_labels" }],
  "orphaned_sources": [], "orphaned_sources_total": 0,
  "local_deferred": true
}
```

When it goes back to a backfill value from a schema switch (there is no write to point to), an entry of `reverted_to` is:

```json
{ "currency": [{ "value": "CNY", "schema_const": { "sv": 3 }, "reason": "later_write_removed" }] }
```

The preview result of **a whole-slot deletion** (`kind: "slot"`, data-model "Deleting a whole slot") has a shape of its own:

```ts
interface SlotDeletionPreviewResult extends CommonResult {
  confirm: DeleteConfirm;
  confirm_expires_at: Instant;
  kind: "slot";
  slot: { slot_id: SlotId; name: SlotName; sv: Sv };
  totals: { tables: number; rows: number; sources: number };
  /** The open items that will be closed at confirmation (supersession reason deleted; restored on cancellation). At most 50, with the total. */
  items_closed: Array<{ item: ItemId; type: ItemType }>;
  items_closed_total: number;
  /** The privacy deletions in this slot not yet due: each is still executed at its expiry, not postponed by this deletion. */
  pending_deletions: Array<{ deletion: ItemId; expires_at: Instant }>;
  /** Connection instances limited to this slot only: not revoked, they can do nothing afterwards; the user decides whether to revoke them.
   *  The list is given only to user sessions; a connection instance gets only the count: other principals' IDs and names are not given to connection instances. */
  scoped_connections?: Array<{ id: ConnectionId; name: string }>;
  scoped_connections_total: number;
  /** The Artifacts that read this slot (worked out by the service layer from application-layer storage): kept; their Specs are not in the cascade and old revisions keep the original text;
   *  once the deletion is confirmed (in the grace period and after execution) their health state is source_removed (12-artifacts/04-lifecycle §2, §3). Absent when there are none. */
  affected_artifacts?: Array<{ id: ArtifactId; title: UntrustedText; shared_with?: number; public?: true }>;   // shared_with: the number of accounts it is shared with now, left out when none (12-artifacts/06-sharing); public: anyone with the link can see it now (12-artifacts/07-public-links)
  /** When the grace period would end if confirmed now; at confirmation immediate can be chosen, with no grace period. */
  grace_until: Instant;
  /** What will not be deleted: external files, connection instance names, the metadata kept after deletion (event headers and metadata blocks). The schema text and the self-reported labels of operations are cleared here, so they are not listed. */
  not_deleted: Array<{ kind: "external_file" | "retained_metadata" | "connection_names" }>;
  local_deferred?: true;
}
```

The result of `deletion_preview` is a `DeletionPreviewResult` or a `SlotDeletionPreviewResult` by `kind`; so is the new preview carried by `preview_outdated`, whose `confirm` and `confirm_expires_at` are beside it (section 9).

```json
{ "kind": "slot", "slot_id": "sl_4KTZ8M2Q9VHB3XCD" }
```
```json
{
  "confirm": "dc_3Rt8…", "confirm_expires_at": "2026-12-01T10:10:00+08:00", "kind": "slot",
  "slot": { "slot_id": "sl_4KTZ8M2Q9VHB3XCD", "name": "ledger", "sv": 3 },
  "totals": { "tables": 4, "rows": 1832, "sources": 2210 },
  "items_closed": [{ "item": "pi_7Q2W…", "type": "conflict" }], "items_closed_total": 1,
  "pending_deletions": [],
  "scoped_connections": [{ "id": "ci_01B…", "name": "iPhone · Ledger helper" }], "scoped_connections_total": 1,
  "grace_until": "2026-12-08T10:00:00+08:00",
  "not_deleted": [{ "kind": "external_file" }, { "kind": "retained_metadata" }, { "kind": "connection_names" }],
  "local_deferred": true
}
```

### 4.8 `pending`

```ts
interface PendingParams extends CommonParams, PageParams {
  id?: ItemId | JobId;           // when given, show the details
  slot?: SlotName;
  type?: ItemType;
  status?: ItemStatus | "all";   // default open; ordered by pending duration, longest first
  /** list only: when true, each item also gets summary. Default false; the MCP tool does not expose it. */
  summary?: boolean;
}

type ItemType   = "awaiting_confirmation" | "flagged" | "conflict" | "schema_change" | "deletion" | "migration_diff" /* @later */;
type ItemStatus = "open" | "resolved" | "superseded";

interface PendingListResult extends CommonResult, PageResult {
  items: Array<{
    id: ItemId; type: ItemType; status: ItemStatus; slot: SlotName;
    sv: Sv;                      // as ItemBase.sv: the current version at the last time the item was open
    target?: ItemTarget;
    reason: ItemReason;
    opened_at: Instant; opened_by: Actor;
    overdue?: true;              // deletion: past its expiry but not yet physically erased; until when it can be cancelled is in the details only (CancelLimit)
    blocked?: true;              // the target is affected by a deletion that is still waiting to be executed, so the item cannot be handled now (schema_change: cannot be confirmed now, can still be rejected); the cause and the expiry time are in blocked in the details
    /** Given only with summary: true, also for closed items. A one-line summary without field values: values are only in the details, and only reading the details counts as reading them (ItemBase.item_ver).
     *  fields: by their names in the item's sv, in the order of the table's fields: of awaiting_confirmation, the fields of its proposal; of conflict, the fields of its conflict unit
     *  (for these two an empty array when a whole row is revoked); of flagged, always the fields of the duplicate_keys set that matched; changes: the number of changes of a schema_change, all of them (a receipt's truncation does not change it);
     *  totals: the size of a deletion, as DeletionDetail.totals. */
    summary?: { fields?: FieldName[]; changes?: number; totals?: { sources: number; rows: number; derived: number } };
  }>;
}

type PendingDetailResult = CommonResult & ItemDetail;

type ItemDetail = AwaitingDetail | FlaggedDetail | ConflictDetail | SchemaChangeDetail | DeletionDetail;

interface ItemBase {
  id: ItemId;
  item_ver: ItemVer;             // viewing the details counts as having read it; the current a confirmation_mismatch gives does not (contract section 2)
  /** The schema version that the values, units and field names in the item belong to: the current version at the last time the item was open. For an open item, the current version;
   *  for a closed one, the version before the operation that closed it (for one superseded by a switch, the version before the switch, with dropped fields under their names in that version). Given in both the list and the details. */
  sv: Sv;
  status: ItemStatus;
  slot: SlotName;
  reason: ItemReason;
  opened_at: Instant; opened_by: Actor;
  /** The ways of handling it that the current credential may use. Empty for a closed item. A deletion item whose grace period has passed but whose tombstone is not yet recorded (during deletion_overdue) is still open, and this is empty as well. Also empty when the target is affected by a deletion that is still waiting to be executed (blocked); a schema_change item with blocked keeps only reject. */
  decisions: Decision[];
  /** The target is affected by a deletion that is still waiting to be executed (items other than deletion and schema_change): decisions is empty then, and any way of handling it reports
   *  invalid_argument (pending_deletion_target). schema_change: the switch would leave these deletions with no way to be cancelled; confirm reports the same error, reject goes as usual. deletions is ordered by operation number; expires_at is the latest expiry time among them. */
  blocked?: { reason: "pending_deletion"; deletions: ItemId[]; expires_at: Instant };
  /** Decisions an item of this kind takes and nobody can take now, each with why; decisions has only the others. first_creation: confirm of an undo awaiting confirmation, as what it undoes is the first creation by now, after a deletion. row_left_absent, required_left_empty: that confirm, or the take_previous of a conflict item, would leave the entity with no day it can be read on, or a required field without the value it had; for the latter, fields gives those fields. Each reports invalid_argument (undo_target).
   *  Not given when there are none, nor with blocked. By the state when viewed; resolve judges again. */
  decisions_refused?: Array<{ decision: Decision; reason: "first_creation" | "row_left_absent" | "required_left_empty"; fields?: FieldName[] }>;
  /** Decisions accepted only from a user session: derived from the judgement when the slot policy undo_revoke_others is user_confirms (contract §6), not recorded on their own; and the confirm of a schema_change item that takes something away or changes it, when the slot policy's user_session_only holds it.
   *  confirm of awaiting_confirmation and of schema_change; take_candidate and take_previous of conflict; revoke of flagged. reject, keep_effective and keep are never here.
   *  Listed by the state when viewed and the current policy, for reference only: the judgement can change between viewing and resolve, and the judgement at resolve is what counts. It does not change with the viewer: take_candidate, take_previous and revoke are listed only when no connection instance can do them (contract §6). The decisions a connection sees do not list them, nor decisions only another connection instance can do. Not given when there are none. */
  user_session_only?: Decision[];
  /** Server mode, when user_session_only is not empty: the address of a one-time confirmation page (surfaces section 15, "Confirmation page for the user in person"), handed to the user to confirm in a browser as themselves.
   *  While a token for the item at its current item_ver is live, showing the item again (or a receipt carrying it) gives the same address; a new one is issued only when item_ver changed or the live one expired or was used, and then the ones the same connection issued earlier for this item are void; valid for 10 minutes and once, bound to the account, the item and its item_ver at that moment; not given in local mode (where it is the command). */
  confirm_url?: string;
  resolution?: ItemResolution;                                        // status: resolved
  superseded?: { reason: SupersededReason; by?: Seq; at: Instant };   // status: superseded
}

/** How the item was settled, in two branches:
 *  Settled by a decision (resolve): when decision is take_candidate, candidate is the index of the chosen candidate in the item's candidates[] (once the item is resolved candidates[] no longer changes, so the index points to that one in this set);
 *  A deletion item executed at expiry (physical erasure): seq is the seq of the tombstone event (the head event of a system operation), and actor is always system, so it is not given. "Execute" is not a way of handling that the caller can choose, and it is not part of Decision. */
type ItemResolution =
  | { decision: Decision; candidate?: number; seq: Seq; at: Instant; actor: Actor; note?: UntrustedText }
  | { executed: true; seq: Seq; at: Instant; reason: TombstoneReason };

/** The target of an item. unit = the fields in the conflict unit; ["*"] = whether this row / this stretch exists. */
interface ItemTarget extends TargetRef { unit?: Array<FieldName | "*">; spans?: Interval[] }   // spans: the segments of the item's interval on a state table, in ascending order of start and not touching one another; only the first segment may have an open start (valid_from is null), and the whole of time is the single segment {valid_from: null, valid_to: null}

type ItemReason =
  | "overwrites_change_point"       // awaiting_confirmation: erases a recorded change point (including filling a value across a gap)
  | "referenced_row"                // awaiting_confirmation: revokes a row that is still referenced
  | "undo_includes_later"           // awaiting_confirmation: the undo reverts later writes together with it
  | "undo_hides_later"              // awaiting_confirmation: the revoke that the undo writes back would hide later writes (when this and the previous one both hold, the previous one is recorded)
  | "other_writer"                  // awaiting_confirmation: the slot policy undo_revoke_others is user_confirms, and a connection's undo or revoke would remove values another principal wrote that are still in effect; recorded instead of any other cause that also holds
  | "conflict_cleared_by_deletion"  // awaiting_confirmation: the deletion makes the conflict disappear, and the write is still high-impact
  | "policy_high_impact"            // awaiting_confirmation: tables / fields named by the slot policy @later
  | "duplicate_keys"                // flagged
  | "stale_write"                   // conflict
  | "restored_candidate"            // @later. conflict: a candidate put back after a deletion was cancelled; the original item was already resolved within the grace period, and this is the item opened separately for it
  | "schema_change"                 // schema_change
  | "request"                       // deletion: confirmed by the caller
  | "restored_unconfirmed"          // deletion: regenerated by system after a backup restore, with a new grace period given
  | "restored_pending"              // deletion: regenerated by system after a backup restore, keeping the original expiry time
  | "restored_executed";            // deletion: made up by system after a backup restore, and physically erased immediately

type SupersededReason =
  | "overwritten"              // a write that read the item's current version changed its target (by = that write)
  | "schema_switched"          // the schema has been switched, and the item involves a changed field
  | "draft_replaced"           // schema_change: a new draft was submitted for the same slot
  | "deleted"                  // all value sources or causes of the target and candidates were privacy-deleted
  | "deletion_cancelled"       // an awaiting-confirmation item generated because of a deletion no longer holds once the deletion is cancelled
  | "matched_changed"          // flagged: the matched row was revoked or changed (whether the writer had read the item is not considered)
  | "nothing_to_revert"        // awaiting_confirmation (the proposal is an undo): after judging again against the current state, there is nothing left to write back, hide or revert
  | "evidence_deleted"         // @later
  | "migration_failed";        // @later

type Decision =
  | "confirm" | "reject"                                   // awaiting_confirmation, schema_change
  | "keep" | "revoke"                                      // flagged
  | "keep_effective" | "take_candidate" | "take_previous"  // conflict
  | "cancel"                                               // deletion
  | "accept_all" | "rows" | "keep_rest_and_switch" | "abandon";   // migration_diff @later

interface AwaitingDetail extends ItemBase {
  type: "awaiting_confirmation";
  target: ItemTarget;
  /** The proposed content, one of three: set is field values; set: null is a revoke; when the proposal is a revert, set is not given and revert is given (cause undo_includes_later, undo_hides_later or other_writer).
   *  What a revert will write back is not listed here: the writes that will be reverted are in impact.reverted, and the values gone back to are in the receipt after execution.
   *  actor is the proposer: under undo_revoke_others, whether confirm is only for a user session compares the writers of the segments removed with it, not with the caller confirming (contract §6). */
  proposal: { seq: Seq; actor: Actor; intent: Intent; set?: Values | null; revert?: { undo: Seq; include_later?: boolean; dropped_fields?: FieldName[] /* as undo.dropped_fields of WriteResult */ }; valid?: Interval };
  current: { values?: Values; spans?: Span[]; partially_deleted?: true };   // this row read at the operation number of the item version, with the same range as ConflictDetail.effective; partially_deleted as on ConflictDetail.effective
  impact: AwaitingImpact;
}

/** What will be changed after execution. Within the range the item version is bound to. */
interface AwaitingImpact {
  /** valid on these two is given on state tables only: rows of event tables and timeless tables have no interval.
   *  On an undo or revoke item whose write had undo_revoke_others = user_confirms in its policy and was proposed by a connection, whatever the cause, the segments the confirmation would remove are given:
   *  undo of n: overwritten lists the segments of n still in effect now (when n is an undo, the entries with a value it wrote back that are still in effect); when n is a revoke, what it holds revoked now and would have a value again after the confirmation is in filled_gaps,
   *  with revoked_by n: one per segment on state tables, one for the whole row without valid on event tables and timeless tables. Revoke: overwritten lists the segments in effect now within the revoke's range, on state tables only those within the revoked interval.
   *  On other undo items overwritten does not list n's own segments; reverted alone lists the later writes. */
  overwritten?: Array<{ field: FieldName; valid?: Interval; value: Value; seq: Seq; actor: Actor }>;  // the segments that will be overwritten
  filled_gaps?: Array<{ field?: FieldName; valid?: Interval; revoked_by?: Seq }>;                      // the intervals without a value that will be filled (listed here only); on state tables by field, one per stretch, adjacent ones merged
  reverted?: Array<{ seq: Seq; actor: Actor; fields: Array<FieldName | "*"> }>;                        // later writes whose result as read will change after confirmation, whether or not they are in the revert record (write-and-read, "Undoing a write"); fields: the fields whose result will change, "*" is a revoke; one entry means at least part of it will change
  referrers?: Array<TargetRef & { field: FieldName }>;                                                 // rows that still reference this row, one entry per reference field; listed by the item's version's definition, without a referrer whose table or ref field that version no longer has
}

interface FlaggedDetail extends ItemBase {
  type: "flagged";
  target: ItemTarget;
  /** Rows suspected of duplicating it: at most 10, ordered by most recent write. */
  related: TargetRef[];
  /** The set of duplicate_keys that matched, and the key values. */
  keys: FieldName[];
  matched_values?: Values;
  /** A value of matched_values came from a contribution a deletion still pending removed: those fields are not there, and are not written as null (a closed item is read at its own version, which a later deletion does not refresh). */
  partially_deleted?: true;
}

interface ConflictDetail extends ItemBase {
  type: "conflict";
  target: ItemTarget;
  /** The side currently in effect: the state of this row at that time, read at the operation number of the item version, limited to the item's segments and the fields of the conflict unit (when the unit is "exists", the values of the whole row are given).
   *  On a state table the value in effect within the conflict interval may be given by several writes in segments: each segment of spans carries the write that gave it;
   *  values of null is used only when the entity has no value over this segment: for a segment that was never written, seq and actor are not given; for a segment that an operation left without a value (a gap left by a revoke, an undo's write-back, a clearing write or
   *  a take_previous write-back leaving a required field without a value; on a table with no required fields, no field has a write in effect over this segment, where clearing also counts as a write, and a segment that has only been cleared has a value whose fields are empty), the operation that left this cell without a value is given (when both a revoke and an undo's no-value write-back are present on the same segment, the one with the larger operation number is taken: this segment had a value before it), as the cell of the version table says,
   *  and a revert that comes after the segment already has no value does not change it. Where the entity has a value but the unit's field was never written over this segment, the field is empty and there is no gap: this field is null in values,
   *  and seq is not given for this field.
   *  The top-level seq / actor is the one with the largest operation number among these segments (event tables and timeless tables have only one); not given when no operation gave any segment.
   *  After a revoke is undone, "who gave it" differs between the two kinds of table: on event tables and timeless tables it is that undo (it makes the row exist again);
   *  on state tables it is the write that originally gave the value for this segment (the undo only makes those values take effect again). The asymmetry comes from the version table: undoing a revoke records a cell for "exists" on event tables and timeless tables and records none on state tables; this follows the cells and does not seek consistency. */
  /** partially_deleted: a value on this side came from a contribution a deletion still pending removed; those fields are not there, and are not written as null. A closed item is read at its own version, which a later deletion does not refresh. */
  effective: { seq?: Seq; actor?: Actor; values?: Values; spans?: Array<Span & { seq?: Seq; actor?: Actor }>; exists: boolean; partially_deleted?: true };
  candidates: Candidate[];
  /** When the cause is restored_candidate: the item the candidate was originally in. @later */
  related_item?: ItemId;
  /** What take_previous would go back to: the values at the merge base (the earliest of the ver values the candidates carry), this row read at the operation number of the merge base, with the same range as effective.
   *  partially_deleted: a value at the merge base came from a contribution a deletion still pending removed; those fields are not in values (or in each span's values), and are not written as null.
   *  This is the merge base as recorded then less the deleted content, not the state after the replay; take_previous writes back the state at that place in the replay, and the two may differ (data-model "Deletion", "Version table").
   *  A value an earlier version left other than what the log gives (contract section 17) is given as the log gives it, put right since or not, which is what take_previous goes back to, in the unit and precision of the item's sv (for a closed item, the version it was last open in); history as_of still gives what was read then. */
  previous: { seq: Seq; exists: boolean; values?: Values; spans?: Span[]; partially_deleted?: true };
  /** The writes that take_previous would revert: all writes that took effect on this conflict unit after the merge base; and the writes outside the unit that gave a value within the item's interval after the merge base
   *  and would lose their value when take_previous returns this segment to having no value (when this segment has no value at the merge base, see cause three of ④ in "Time · High-impact writes"). */
  reverted_by_previous: Array<{ seq: Seq; actor: Actor; fields: Array<FieldName | "*"> }>;   // writes later than the merge base whose result as read would change if the row went back to the merge base now; the same basis as AwaitingImpact.reverted (write-and-read, "Undoing a write" judges that one by the result that can be read), and the same shape
  dropped_fields?: FieldName[];   // fields that writes after the merge base gave within the item's interval and that a schema switch dropped since: take_previous does not write them back. Not given when there are none
  /** When a candidate would be high-impact if it took effect: the content that would be overwritten. take_candidate is the confirmation of it. */
  candidate_impact?: Record<string /* index of the candidate */, AwaitingImpact>;
}

interface Candidate {
  /** The index of the candidate in the item; used to identify it for take_candidate. Not reused during the item's lifetime.
   *  One candidate = all the parts that one write became a candidate for on this conflict unit (several fields in a field group and several segments on a state table all count as the same candidate),
   *  and it is adopted as a whole. The k in candidates/<k> in the event format is this one. */
  index: number;
  seq: Seq;                      // the write number of the write the candidate is in
  actor: Actor;
  intent: Intent;                // a revoke candidate has no values
  ver: Ver;                      // the version it carries
  values?: Values;
  valid?: Interval;              // state tables: the candidate's interval (resolved against the version it saw). When several segments are not connected, it is their overall range; the per-segment results are in candidate_impact and the timeline
  cause: "stale_write" | "displaced_by_rule" /* @later */;   // why it is a candidate
  level?: SourceLevel;
  literal?: "hit" | "miss" | "na";
}

interface SchemaChangeDetail extends ItemBase {
  type: "schema_change";
  draft: DraftId;
  target_sv: Sv;
  changes: SchemaChange[];       // 5.3
  impact: SchemaImpact;          // the estimate when the draft was submitted, not within the range the item version is bound to
  migration?: MigrationStatus;   // after confirmation, while the migration is in progress or when it fails. A resolved item can always be looked up by ID
}

/** What limits cancelling a deletion besides its own grace period, as things stand when it is given (data-model 03-deletion "Cancelling a deletion and the grace period"). Empty for one not pending, or past its own grace period and not carried out yet. */
interface CancelLimit {
  /** Given only when sooner than its own expiry: another deletion of one of its rows (cancellable_until_by) is carried out then, and this one can no longer be cancelled after it. */
  cancellable_until?: Instant;
  cancellable_until_by?: ItemId;
  /** It can no longer be cancelled though still pending: decisions is empty and cancellable_until is not given. Later versions may add reasons; a client reads one it does not know as "it can no longer be cancelled". */
  uncancellable?:
    | { reason: "row_erased"; deletion: ItemId }   // this deletion was carried out on one of its rows
    | { reason: "row_written"; op: Seq };          // the first operation that wrote to one of its rows, or to an item on it, after its confirmation
}

interface DeletionDetail extends ItemBase, CancelLimit {
  type: "deletion";
  kind: "privacy" | "evidence" /* @later */;
  expires_at: Instant;
  overdue?: true;                // past its expiry but not yet physically erased (still open, decisions empty)
  /** derived is the number of derived writes of the confirmation (one for each derived partition), as in the receipt of a resent confirmation; not the number of
   *  derived values changed that the first receipt gives, and the two are not directly comparable (the log does not record derived values before and after; data-model "Deletion · What the preview and the receipt must state", the totals). */
  totals: { sources: number; rows: number; derived: number };
  /** What is deleted: the sources and the affected rows, at most 50 of each, the total in totals. Only IDs, without the deleted content. Given in the details only, also once the deletion is executed or cancelled.
   *  sources: in the order of the confirmation event's target; rows: in the order of results/<k> in the confirmation event, k ascending as a number, sources_changed rows included (the same rows as totals.rows). */
  sources: SourceId[];
  rows: TargetRef[];
  /** The deletions to cancel before this one, the last confirmed first: given while this one can be cancelled, where a row it affects has three or more deletions that can still be cancelled (itself included), being those of them confirmed after it, and those to cancel before these by the same rule.
   *  Cancelling this one first may go through and leave the others impossible to cancel (data-model 03-deletion "Cancelling a deletion and the grace period"). Each with its own CancelLimit, worked out as this one's: a deletion of a row this one does not affect can be what limits it. Given in the details only; not given when there are none. */
  cancel_first?: Array<{ deletion: ItemId; expires_at: Instant } & CancelLimit>;
  states: DeletionState[];
}

interface DeletionState {
  place: "store" | "backups" | "residue";
  /** store: logically_deleted → physically_deleted. backups: retained → expired.
   *  residue (copies left in the database's files after the physical erasure, architecture §7 "How residue is cleaned up"): listed only while there are some, or they cannot be cleaned up; state is retained.
   *  On a deployment that cleans up in place: listed after this deletion was executed (its tombstone written) and before the residue cleanup is done, since being the execution; with the cleanup not done and being retried, overdue, due being the next try;
   *  refused for want of a grant at a cleanup after the execution, no due, and missing. On a deployment that cannot clean up in place: listed from the confirmation, since being the confirmation, no due, and missing, so the confirmation receipt shows it, staying until it is supplied.
   *  With left (beside missing, or beside due and overdue), the table files, indexes and statistics of the tenant's own database are cleaned up and the places in left are not yet; it does not say that there is no copy elsewhere (log archives, standbys, backups).
   *  On a deployment that cleans up in place, a deletion not executed does not list it; once cleaned up, none does: no residue place in states means there is no residue left.
   *  The local backend (PGlite) is a deployment that cleans up in place: it does the same steps without the two waits, and nothing it needs can be missing.
   *  "The cleanup not done and being retried" is known only to the process that ran it: it is kept in that process's memory, not in the tenant's storage. After a restart, until the next try, and in a process other than the one that runs the cleanup (several processes serving one tenant in server mode), an executed deletion whose residue is not cleaned up is listed retained since the execution, with no due and no overdue.
   *  backups: saveslot does not know the retention period of backups, so only retained and managed: false are given, with no due (no expiry date); the copies in backups disappear only once the deployer's or the host's retention period has passed.
   *  A cancelled deletion deleted nothing and lists no place (states is empty). */
  state: "logically_deleted" | "physically_deleted" | "retained" | "expired";
  since: Instant;
  due?: Instant;                       // the expected time of the next state; not given for backups; residue: the next try of a cleanup not done
  overdue?: true;                      // past its expiry but not yet physically erased; residue: the residue cleanup not done, being retried
  deferred_to_next_start?: true;       // local mode: postponed to the next start when the service was not running
  managed?: boolean;                   // backups: false = not managed by saveslot (for example system-level backups)
  missing?: Array<"pg_maintain" | "pg_checkpoint" | "pg_switch_wal" | "wal_recycle">;  // residue: what the deployment lacks for the in-place cleanup (architecture §7 "Privileges residue cleanup needs on PostgreSQL")
  left?: Array<"write_ahead_log">;     // residue: the tenant's own database is cleaned up, these places are not yet; absent: not known how far it got
}
```

Example (details of a conflict item):

```json
{ "id": "pi_7C2E…" }
```
```json
{
  "id": "pi_7C2E…", "item_ver": "iv_4f81…", "sv": 1, "type": "conflict", "status": "open", "slot": "ledger", "reason": "stale_write",
  "opened_at": "2026-11-10T15:02:11+08:00",
  "opened_by": { "kind": "connection", "id": "ci_01A…", "name": "MacBook · Claude Code" },
  "decisions": ["keep_effective", "take_candidate", "take_previous"],
  "target": { "table": "ledger.expenses", "row": "r_01JD3K…", "unit": ["amount"] },
  "effective": { "seq": 33, "actor": { "kind": "connection", "id": "ci_01B…", "name": "MacBook · Codex" },
    "values": { "amount": { "value": "35", "unit": "CNY" } }, "exists": true },
  "candidates": [{ "index": 0, "seq": 37, "actor": { "kind": "connection", "id": "ci_01A…", "name": "MacBook · Claude Code" },
    "intent": "correct", "ver": "v29.0", "values": { "amount": { "value": "32", "unit": "CNY" } },
    "cause": "stale_write", "level": "user_stated", "literal": "hit" }],
  "previous": { "seq": 29, "exists": true, "values": { "amount": { "value": "30", "unit": "CNY" } } },
  "reverted_by_previous": [{ "seq": 33, "actor": { "kind": "connection", "id": "ci_01B…", "name": "MacBook · Codex" }, "fields": ["amount"] }]
}
```

### 4.9 `skills`

```ts
interface SkillsParams extends CommonParams {
  id?: string;                    // a skill's id, as the list gives it; without it, the list
  file?: string;                  // with id: a path in that skill's package; default "SKILL.md"
}

interface SkillsListResult extends CommonResult {
  skills: Array<{ id: string; description: string }>;   // by id; description says when to use it
}

interface SkillsFileResult extends CommonResult {
  id: string;
  file: string;
  text: string;                   // the file as the package has it
  files: string[];                // the paths of the package's files, by path
}
```

Example:

```json
{ "id": "fitness-log" }
```
```json
{ "id": "fitness-log", "file": "SKILL.md", "text": "---\nname: fitness-log\n…", "files": ["SKILL.md", "console.json", "recommended-sources.json", "references/table-schemas/agent-designed.json", "references/table-schemas/meals-nutrients.json", "references/table-schemas/memory.json", "references/table-schemas/rule-derived.json"] }
```

### 4.10 `lookup`

```ts
interface LookupParams extends CommonParams {
  /** What is wanted, in the user's words, a few words: "food spending", "sleep", "睡眠". It can also be "slot.table", and then no words are matched.
   *  1–200 characters after NFC, otherwise invalid_argument (malformed). */
  about: string;
  /** The period, one of a closed set of forms (04-contract §10 `lookup`). Not given means all of it. A form not in the set reports invalid_argument (malformed), with allowed_values and example. */
  period?: string;
  group_by?: "day" | "week" | "month" | "year";
  rows?: number;                 // the most recent rows. Default 5, 0–50; 0 means no rows
}

type LookupResult = LookupAnswered | LookupAmbiguous | LookupNoMatch;

/** What one word matched. term is that word in about (for text_value, the stretch the value covers), as written there, not normalized (untrusted text, written by the caller). */
interface LookupMatched {
  term: UntrustedText;
  kind: "slot" | "table" | "table_alias" | "field" | "field_alias" | "enum_value" | "text_value";
  table: TableName;              // the qualified name "slot.table"
  field?: FieldName;             // given for field, field_alias, enum_value and text_value
  value?: UntrustedText;         // for enum_value and text_value: the value matched
}

/** A statement that can be handed to sql as it is. */
interface LookupQuery { sql: string; params: Array<string | number | boolean | null> }

interface LookupFieldSummary {
  field: FieldName;
  unit?: string;
  /** Decimal strings; none of them given when the field has no value at all in the period. avg is rounded to two places more than the field's scale (at most 12). */
  sum?: string; avg?: string; min?: string; max?: string;
}

interface LookupAnswered extends CommonResult {
  status: "answered";
  table: TableName;                              // the qualified name "slot.table"
  time: { type: "none" } | { type: "event"; field: FieldName } | { type: "state"; granularity: "date" | "instant" } | { type: "derived" };
  fields: FieldName[];                           // the fields asked about: the matched fields; when none matched, the numeric fields summarized (at most 6), empty on tables summarized without fields (state, timeless, derived)
  filters: Array<{ field: FieldName; values: UntrustedText[] }>;   // the conditions added for matched values of an enum field or a counted text field; several values of one field are an IN
  matched: LookupMatched[];                      // an empty array when about is written as "slot.table"
  /** Given when period was given; applied false means this table has no occurrence-time field or interval (a timeless table, a derived table), the period was not applied, and warnings has period_not_applied. */
  period?: { from: DateStr; to: DateStr; timezone: string; applied: boolean };
  summary: { count: number; fields?: LookupFieldSummary[] };   // for a state table count is the number of segments, and fields is not given
  /** More groups follow the ones given. The summary still covers the entire query range. */
  groups_truncated?: true;
  groups?: Array<{ from: DateStr; count: number; fields?: LookupFieldSummary[] }>;   // when group_by was given and groups came out
  /** The most recent rows, shaped as sql's columns and rows; the whole rows is untrusted text. Not given when the rows parameter is 0. */
  rows?: { columns: SqlResult["columns"]; rows: SqlResult["rows"] };
  latest?: DateStr | Instant;                    // when period is given, summary.count is 0 and the table has other records: the occurrence time of the most recent one, without its values; not given for linked tables
  sv: Record<SlotName, Sv>;
  marks_summary?: SqlResult["marks_summary"];
  /** When the answer is from a linked table: as sql's linked, saying which stretch was asked of the provider, whether it was the default window, and what the provider filtered out. */
  linked?: LinkedRead[];
  /** The statements run this time; handed to sql as they are, they give the same summary, groups, rows and latest. Those not run are not given. */
  queries: { summary: LookupQuery; groups?: LookupQuery; rows?: LookupQuery; latest?: LookupQuery };
}

interface LookupCandidate {
  table: TableName;
  description: UntrustedText;
  matched: LookupMatched[];                      // a "closest" table in no_match may have matched only a field name
}

interface LookupAmbiguous extends CommonResult {
  status: "ambiguous";
  candidates: LookupCandidate[];                 // the tables tied on score, at most 5; to call again, write the table of one of them in about
}

interface LookupNoMatch extends CommonResult {
  status: "no_match";
  /** The tables that matched only a slot name or a field name, at most 3; empty when there are none, and then see slots. */
  closest: LookupCandidate[];
  /** Given when closest is empty: the visible slots, at most 10, by name ascending; the count of the rest in slots_omitted. */
  slots?: Array<{ slot: SlotName; description?: UntrustedText; tables: TableName[] }>;
  slots_omitted?: number;
}
```

`ambiguous` and `no_match` are successful reads, not errors. Example:

```json
{ "about": "food spending", "period": "this month" }
```
```json
{
  "status": "answered",
  "table": "ledger.expenses",
  "time": { "type": "event", "field": "date" },
  "fields": ["amount"],
  "filters": [{ "field": "category", "values": ["food"] }],
  "matched": [
    { "term": "food", "kind": "enum_value", "table": "ledger.expenses", "field": "category", "value": "food" },
    { "term": "spending", "kind": "table_alias", "table": "ledger.expenses" }
  ],
  "period": { "from": "2026-12-01", "to": "2026-12-31", "timezone": "Asia/Shanghai", "applied": true },
  "summary": { "count": 14, "fields": [{ "field": "amount", "unit": "CNY", "sum": "1234.50", "avg": "88.1786", "min": "12.00", "max": "320.00" }] },
  "rows": { "columns": [{ "name": "date", "type": "date" }, { "name": "category", "type": "enum" }, { "name": "amount", "type": "quantity", "unit": "CNY" }],
            "rows": [["2026-12-03", "food", "45.00"]] },
  "sv": { "ledger": 3 },
  "queries": {
    "summary": { "sql": "SELECT count(*) AS count, sum(amount) AS amount_sum, round(avg(amount), 4) AS amount_avg, min(amount) AS amount_min, max(amount) AS amount_max FROM ledger.expenses WHERE category IN ($1) AND date >= $2 AND date <= $3",
                 "params": ["food", "2026-12-01", "2026-12-31"] },
    "rows": { "sql": "SELECT date, category, amount FROM ledger.expenses WHERE category IN ($1) AND date >= $2 AND date <= $3 ORDER BY date DESC, row_id LIMIT 5",
              "params": ["food", "2026-12-01", "2026-12-31"] }
  }
}
```

---

### 4.11 `activity`

```ts
/** A position of activity: operation number and restore count. Unsigned, never expires; a restore count that differs from the current one reports handle_expired (restored). */
interface ActivityPosition {
  seq: Seq;
  restore_count: number;
}

interface ActivityFeedParams extends CommonParams {
  mode?: "feed";                       // the default
  slot?: SlotName;                     // only this slot; visible, or frozen by a whole-slot deletion in the caller's range (only that deletion's entries); otherwise not_found (slot)
  order?: "asc" | "desc";              // default "asc"
  after?: ActivityPosition | "end";    // asc only; not given = from the start of the log; "end" = from the end at the call's first read
  before?: ActivityPosition;           // desc only; not given, or beyond the end = older from the end
  exclude_actor?: PrincipalId | "self"; // leaves out this principal's operations; "self" = the caller; an unknown ID is not an error; a value of neither form is invalid_argument (malformed)
  include_principals?: boolean;        // user sessions only: whether to list the principal and tenant kinds; default false
  limit?: number;                      // 1–200, default 50; otherwise invalid_argument (malformed)
  wait_ms?: number;                    // asc only: 0–30000, default 0; above 0, waits when the read gives no entry and has_more is false (04-contract section 10 activity; surfaces section 14)
}

type ActivityKind = "write" | "resolve" | "schema_change" | "slot" | "deletion" | "principal" | "tenant";

interface ActivityEntry {
  seq: Seq;                            // operation number (the head event's seq)
  at: Instant;                         // the head event's recorded instant
  slot_id: SlotId | null;              // null for the principal and tenant kinds
  slot?: SlotName;                     // given while the slot still exists and is not frozen
  actor: {
    id: PrincipalId;
    kind: "user" | "connection" | "member" | "system";
    name?: UntrustedText;              // a connection's current name, or a member's label; not given for a user or system
  };
  kind: ActivityKind;
  event_type: string;                  // the head event's type (09 §4.1)
  tables: Array<{ table_id: TableId; name?: TableName }>;   // name: given while the table still exists and its slot is not frozen (as `slot`)
  item_count?: number;                 // given only for the kinds the table below gives a count for
  item_kinds?: ItemType[];          // the types (from each item's item.created) of the items the operation created, merged a candidate into, or closed (item.created, item.merged, item.resolved, item.superseded), deduplicated; item.refreshed does not count
}

interface ActivityFeedResult extends CommonResult {
  mode: "feed";
  restore_count: number;
  /** The end of the read that answers (after a wait, of the read after the wake-up; after: "end" is taken once, at the first read). A user session: the seq of the log's last event, as log.end gives it; a connection: its visible end (04-contract section 10 activity), 0 when there is none. */
  head_seq: Seq;
  entries: ActivityEntry[];
  /** The last head event scanned, the position to pass next time (asc as after, desc as before). With nothing scanned: the position read from; asc without after, the end; desc without before, {seq: 0}. A connection that passed an after beyond its visible end gets it back. */
  next_position: ActivityPosition;
  /** The scan stopped before the end (desc: before the start of the log), at limit or at the bound of 1,000 head events scanned; a page can be empty with has_more true. */
  has_more: boolean;
}

interface ActivityTablesParams extends CommonParams {
  mode: "tables";
  slot: SlotName;                      // required; not visible, frozen or deleted reports not_found (slot)
  after?: ActivityPosition;            // not given = every table some operation has affected; the restore count, and an after beyond the end, as in feed
}

interface ActivityTablesResult extends CommonResult {
  mode: "tables";
  slot: SlotName;
  slot_id: SlotId;
  restore_count: number;
  head_seq: Seq;                       // as in ActivityFeedResult
  sv: Sv;                              // the slot's current schema version: a change says its structure changed
  tables: Array<{                      // tables whose last_op is after `after`, in descending order of last_op; linked tables are not listed
    table_id: TableId;
    table: TableName;
    kind: "base" | "derived";
    last_op: Seq;                      // the latest operation that affected its content or structure, or resolved an item on it
    last_at: Instant;
    last_actor: PrincipalId;
  }>;
}
```

How a head event becomes an entry (every head event of 09 §4.1; an event that is not a head event is never an entry on its own). "Readers of the slot" are the credentials that can read the slot (04-contract section 10 `activity`, "Visible range and the end").

| Head event | `kind` | Who sees it | `tables` | `item_count` |
|---|---|---|---|---|
| `write.head` | `write` | readers of the slot | the target tables of the `write.base` and `write.derived` events of the operation (none when every field written was unchanged) | the number of ops that went into the event |
| `values.resettled` | `write` | readers of the slot | the tables of the rows it lists and of the derived writes in the same operation | the number of rows it lists; 0 when only derived partitions are settled again |
| `item.resolved` | `resolve` | readers of the slot | the resolved item's table (from its `item.created`; none for an item kind with no table), and those of the base writes, derived writes and switch in the same operation | 1 |
| `schema.draft_submitted`, `schema.switched` | `schema_change` | readers of the slot | the tables of the switch in the same operation (none while the draft awaits confirmation) and of its derived writes | not given |
| `schema.migration_failed` | `schema_change` | readers of the slot | empty | not given |
| `slot.policy_set` (`v` ≥ 2), `slot.removed` | `slot` | readers of the slot | empty | not given |
| `deletion.confirmed`, `deletion.cancelled` of a privacy deletion | `deletion` | readers of the slot | the target tables of its results and the tables of derived writes in the same operation | the number of targets in its results |
| `deletion.executed` of a privacy deletion | `deletion` | readers of the slot | empty | not given |
| `deletion.confirmed` of the deletion of a whole slot | `deletion` | readers of the slot, frozen or not, until a deletion of the slot is carried out; after that, user sessions only (04-contract section 10 `activity`, "Deletion") | empty | not given |
| `deletion.cancelled` of the deletion of a whole slot | `deletion` | the same: readers of the slot until a deletion of it is carried out; after that, user sessions only | the tables whose row in `table_activity` it set: every table of the slot that is not linked | not given |
| `deletion.executed` of the deletion of a whole slot | `deletion` | user sessions only | empty | not given |
| `principal.scope_changed` of the connection itself | `principal` | that connection (its latest only); user sessions with `include_principals` | empty | not given |
| other `principal.*` | `principal` | user sessions only, with `include_principals` | empty | not given |
| `tenant.genesis`, `tenant.restored`, `tenant.imported` | `tenant` | as above | empty | not given |

Tables are listed once each. Apart from `slot.removed` and the tombstone of a whole slot, which remove a slot's rows, the `tables` of an entry are exactly the tables whose row in `table_activity` the operation sets or removes (architecture §8), so `tables` and `feed` agree on which operation last touched a table. Once the deletion of a whole slot is confirmed, the slot's other entries are returned to no one; they are visible again after it is cancelled (04-contract section 10 `activity`). A head event this table does not list is an entry for no one, and positions move past it as usual.

Example: a connection reads on from where it stopped, leaving out its own operations, and waits up to 25 seconds.

```json
{ "mode": "feed", "after": { "seq": 120, "restore_count": 0 }, "exclude_actor": "self", "wait_ms": 25000 }
```
```json
{
  "mode": "feed",
  "restore_count": 0,
  "head_seq": 131,
  "entries": [
    {
      "seq": 131,
      "at": "2026-12-18T09:12:04.512Z",
      "slot_id": "sl_4KTZ…",
      "slot": "health",
      "actor": { "id": "ci_7HQ2…", "kind": "connection", "name": "Agent A" },
      "kind": "write",
      "event_type": "write.head",
      "tables": [{ "table_id": "t1", "name": "runs" }],
      "item_count": 1
    }
  ],
  "next_position": { "seq": 131, "restore_count": 0 },
  "has_more": false
}
```

## 5. Write operations

### 5.1 `write`

```ts
type Intent = "insert" | "update" | "correct" | "revoke" | "applied_by_rule" /* appears only in results; @later */;

/** The intent of one version in the history: the intent of a write, or one of three other version intents: the versions produced by a deletion confirmation, by canceling a deletion, and by a schema switch (same names as event format 6.2). */
type VersionIntent = Intent | "deletion" | "deletion_cancelled" | "schema_switch" | "values_repair";   // schema_switch: a version added by a constant backfill when the schema switches; values_repair: a version of values settled again (09 §5.14)

interface WriteParams extends WriteCommonParams {
  /** The schema version obtained when reading or querying the catalog. Should be passed back; when not passed, the fallback applies. */
  sv?: Sv;
  /** Request-level evidence segments, shared by several ops. */
  evidence?: EvidenceSegment[];
  /** Operations within the same slot, executed in order, as one transaction in total. At least one. */
  ops: WriteOp[];
  mode?: "job";                  // @later
}

interface WriteOp extends EvidenceOnOp {
  /** insert: a new row; update: the situation changed, or something is added; correct: the original value was wrong to begin with; revoke: this row should not exist. May be omitted when revert is given. */
  intent?: "insert" | "update" | "correct" | "revoke";
  table: TableName;
  row?: RowId;
  entity?: EntityId;
  /** State tables are written by natural key: if the entity exists it is written, otherwise it is created. The intent is update. */
  entity_key?: Record<FieldName, Value>;
  /** Write by external key (event tables and timeless tables, when external_key is declared): give the values of all key fields; if the row exists it is updated by three-way comparison, otherwise it is added.
   *  The intent is update or correct; no ver, no row, no premises.
   *  Exception: when adding a key to a row that has no external key, give it together with row and ver (an ordinary update). */
  external_key?: Record<FieldName, Value>;
  /** Gives a newly inserted row a temporary name ("p1"); later refs and premises in the same request write "@p1". An op by external key may also carry it: when a row is added it binds the new row, on a hit it binds the row that was hit, when skipped it binds nothing.
   *  1 to 64 letters, digits, _, -; only for insert and for ops by external key; any other op that carries it reports invalid_argument / mutually_exclusive (param points to ops/<i>/as); a duplicate name in the same request reports invalid_argument / duplicate_name. */
  as?: string;
  /** The version obtained when this row / entity was read. update / correct / revoke should pass it back; when not passed, the fallback applies; not needed for a row / entity created in this request. May be omitted with revert: {undo}: undo does no version conflict judgement.
   *  An op by external key does not carry it (carrying it reports invalid_argument / mutually_exclusive). */
  ver?: Ver;
  /** Field name → value. Writing null as a value clears an optional field. Mutually exclusive with revert; revoke does not carry it. May be omitted when update carries premises (restate, clear). */
  set?: Values;
  /** Replaces set. */
  revert?: { undo: Seq; include_later?: boolean } | { to: Seq; fields: FieldName[] } /* @later */;
  /** State tables only. The starting point, inclusive. Not passed = now (for correct with neither end passed, see section 5 of 04-contract). */
  valid_from?: BizTime;
  /** State tables only. The end point, exclusive. A date / instant; "next_change" (default: reaches to the next recorded change); "open" (continues indefinitely). */
  valid_to?: BizTime | "next_change" | "open";
  /** ["overwrite"]: a high-impact overwrite that has been confirmed with the user takes effect directly. Valid only when this op explicitly carries the current ver. Not exposed through MCP.
   *  ["discard_unseen"]: the op replaces a text value the surface showed only in part, and the rest is to be dropped (5.1). Valid only when this op explicitly carries the current ver; an op by external key carries no ver, and for it the flag is valid without one. Exposed through MCP. */
  acknowledge?: Array<"overwrite" | "discard_unseen">;
  /** Other rows, already read, that this write used (the premises of the write). At most 16. An op that carries revert, revoke, and an op by external key cannot carry it.
   *  An update may carry only premises and no set: the values stay unchanged, and it restates that this row still holds on the basis of these.
   *  premises: [] means clearing the premise declarations of this row. */
  premises?: PremiseRef[];
}

/** One premise. The target is written like Target: exactly one besides table; there is no way to locate it by external key. */
interface PremiseRef {
  table: TableName;                        // a base table of the same slot
  row?: RowId | string;                    // event tables, timeless tables; may also be the temporary name of a row created in this request, "@p1"
  entity?: EntityId;                       // state tables
  entity_key?: Record<FieldName, Value>;   // state tables, by natural key
  fields?: FieldName[];                    // which fields were used. Not given = the whole row (any field, and whether the row exists)
  ver?: Ver;                               // the version obtained when it was read. When not passed, the fallback applies (premise_ver_fallback)
  /** State tables only: what was used is the value at this point / over this stretch of valid time; the two are mutually exclusive. When neither is given, if the row declaring the premise has a valid time of its own, that is taken; if not, it is "from now on". */
  valid_at?: BizTime;
  valid_during?: [BizTime, BizTime | null];
}

/** What a first receipt and a replayed one both have. */
interface WriteResultBase extends CommonResult {
  /** saved: all fields have taken effect (also when flagged items were generated). pending: some field became a candidate or went to awaiting confirmation, and its item is still open when the request ends (one a later op of the request superseded does not count). A skipped op by external key does not affect it. */
  status: "saved" | "pending" | "job" /* @later */;
  /** The receipt's table names and field names are given by the version of the request's sv, consistent with this sv (as in the rule of 03-data-model/07 for how a write resolves names);
   *  values are given in the version in effect at the write (as recorded: a quantity carries its unit, a decimal its digits), and the first receipt's unit_converted and rounded say how they were converted and rounded.
   *  A replay (replayed) does the same, not converted to the version current at the replay: the parts both receipts give are the same byte for byte as the first receipt, except link. */
  sv: Sv;
  /** The write number of this write. Not given when all ops in the request are by external key and unchanged / skipped, since no event is produced. */
  seq?: Seq;
  derived: DerivedChange[];      // at most 20
  /** First receipt: the total number of affected derived field entries. Idempotent replay: derived is empty, and this is the number of derived writes of this operation (one per partition), and omitted contains derived_values. */
  derived_total: number;
  pending: PendingRef[];
  superseded: Array<{ item: ItemId; type: ItemType; reason: SupersededReason }>;   // why the write superseded the item: overwritten, matched_changed or nothing_to_revert; an item this request opened itself is here when a later op of it left nothing to revert
  affected_reads?: AffectedReads;
  /** Changes, on the rows this operation changed, to premises declared by other rows. Not given when there are none. */
  premise_affected?: PremiseAffected;
  /** Counts only ops by external key; not given when the request has none. On an idempotent replay, if the request has an op by external key that did not enter an event (an empty number in the log), the two entries unchanged and skipped are not given (omitted contains "unrecorded_ops"); those that exist are given as usual (both are 0). */
  external_key_summary?: { created: number; updated: number; unchanged?: number; pending: number; skipped?: number };
  /** The parts omitted from the receipt. It appears in two cases:
   *  replayed: what cannot be rebuilt from the log: affected_reads; derived_values (the values of derived fields before and after); before_values (the contribution the before value came from has been deleted);
   *    skipped_spans (the intervals of the parts an undo skipped);
   *    deleted_content (content a deletion has taken, of this write or of another one its receipt refers to; original_deleted tells whether this write itself is deleted); unrecorded_ops (ops by external key that did not enter an event: unchanged, skipped);
   *    existing_keys (existing_keys and similar_keys: computed from the state at the moment of the write, not entered into events).
   *  The receipt exceeds the result budget of the surface: the write has taken effect, no error is reported, the receipt is truncated and the truncation is listed: field_results, derived_values, affected_reads, lists (the last entries of each list, including premise_affected.rows).
   *  link is never truncated.
   *  The caller reads them itself when needed (history / query). */
  omitted?: Array<"affected_reads" | "derived_values" | "before_values" | "skipped_spans" | "deleted_content"
                  | "unrecorded_ops" | "existing_keys" | "field_results" | "lists">;
  /** The viewer's page of what this write touched (13-web-viewer/01-origins §2; the addresses are 13-web-viewer/05-browsing §8): the record when the write touched one row or entity; otherwise the table when it touched one table; otherwise the slot.
   *  A URL, built from the configuration and IDs only, never from a name or any stored text. Absent when no address is configured, in local mode, when nothing was recorded (no seq), and with original_deleted. A replay builds it from the configuration at the replay. */
  link?: string;
  /** Local mode only: the same page's address alone (/slots/…), in place of link (the loopback port changes at each start, and a visit needs a one-time code); MCP and the CLI write it as `saveslot open <path>`. Absent as link is otherwise. */
  path?: string;
  job?: JobId;                   // @later
}

/** The receipt of a write as it was made. */
interface FirstWriteResult extends WriteResultBase {
  replayed?: never;
  /** One-to-one with the ops of the request. */
  ops: OpResult[];
  original_deleted?: never;
}

/** The same request sent again: the receipt rebuilt from the log. What a deletion took since is not given, and deleted_content is listed (04-contract section 14). */
interface ReplayedWriteResult extends WriteResultBase {
  /** A resend that hits the request key: nothing new is written, and the receipt is rebuilt from the log. Here pending[] gives the current state of the item and carries no item_ver; neither the ver nor the items in the receipt count as read.
   *  The premise parts (premises, premise_covered, premise_affected) are recorded in the metadata and rebuilt completely from the log; the flag state is the one at that time. */
  replayed: true;
  /** One-to-one with the ops of the request. In the receipt of an idempotent replay, an op by external key that did not enter an event gets only its index (omitted contains "unrecorded_ops"). */
  ops: Array<ReplayedOpResult | { op_index: number }>;
  original_deleted?: { deletion: ItemId };   // the original write hit by the replay has been deleted (its request key is listed by a pending deletion): nothing is written again, and the content is not echoed: ops is empty, omitted has deleted_content, only the original operation number and sv are given; when several deletions list it, the one confirmed first. A write whose slot is in the grace period of a whole-slot deletion does not come here: it gets `unknown_table` (04-contract section 5.4)
}

/** Told apart by replayed. Look at it before reading what only a first receipt always gives: in fields, a candidate's or an awaiting part's item, effective, current_ver, previous and impact, and a part's valid. */
type WriteResult = FirstWriteResult | ReplayedWriteResult;

/** How a similar key and an existing key are written: a single-field key is one UntrustedText; a multi-field key is "field name → text of the value". */
type EntityKeyText = UntrustedText | Record<FieldName, UntrustedText>;

/** What an op's result has in both receipts. */
interface OpResultBase {
  target: TargetRef;
  as?: string;                   // the temporary name
  intent: Intent;
  /** When some field took effect, the new ver; when none took effect or the value is the same, the original ver. Not given when an op by external key is skipped and hits no row. */
  ver?: Ver;
  /** Carried only by an op by external key: the outcome of this op (04-contract 5.4). */
  outcome?: "created" | "updated" | "unchanged" | "pending" | "skipped";
  /** When outcome is skipped: revoked = hit a revoked row (with revoked_by); pending_deletion = the key is held by a deletion within its grace period (with deletion);
   *  ref_skipped = used the temporary name of a skipped op (with ref_op). These are taken from the current state at write time and do not enter events. */
  skip_reason?: "revoked" | "pending_deletion" | "ref_skipped";
  revoked_by?: Seq;
  deletion?: ItemId;             // pending_deletion: the deletion that freezes this key; when several items freeze it at once, the earliest confirmed one is given
  ref_op?: number;               // ref_skipped: the index of the op that the temporary name belongs to
  created_entity?: true;
  /** When created_entity: the entity keys that already exist in the table, at most 10. Similar keys first, the rest by most recent write (the entity's latest version, the newest first; "Similar keys" in the data model). */
  existing_keys?: EntityKeyText[];
  /** When created_entity: existing keys written similarly to the new key, at most 5, ordered by level (fold, affix, edit), edit distance, most recent write (the entity's latest version), entity ID; not given when there are none.
   *  Criterion keymatch@1 ("Similar keys" in the data model). revoked: at the moment of the write this entity has no value at any point in time (revoked as a whole, or interval revokes cover all periods that had values). All of them appear at the start of existing_keys. */
  similar_keys?: Array<{ key: EntityKeyText; match: "fold" | "affix" | "edit"; revoked?: true }>;
  /** State tables: the interval resolved for each field. When a field has several entries, this is their overall extent; the interval of each entry is in the array in fields. */
  resolved?: Record<FieldName | "*", ResolvedInterval>;
  undo?: {
    of: Seq;
    skipped_superseded: Array<{ field: FieldName; valid?: Interval; by: Seq; actor: Actor }>;   // the receipt of an idempotent replay has no valid (the log does not record the skipped intervals), and omitted contains "skipped_spans"
    reverted_later?: Array<{ seq: Seq; actor: Actor; fields: FieldName[] }>;   // entries marked later in the revert record; not counted the same way as the item's impact.reverted, see contract 5.3
    dropped_fields?: FieldName[];   // the fields the undone write gave that a schema switch dropped since, by the names they had last, sorted: not written back. Not given when there are none
  };
  /** One-to-one with the premises of the request. An empty array when clearing (premises: []). */
  premises?: Array<{
    target: TargetRef; fields?: FieldName[];
    ver: Ver;                        // the version seen that was actually adopted (when the fallback applied, the one it fell back to)
    state: "current" | "changed";    // changed: the premise had already changed at declaration time, so this row carries the flag as soon as it is written
    reason?: PremiseReason; since?: Seq;
  }>;
  /** How many other existing fields of this row the declaration of this op additionally covers; 0 when nothing is covered because the op did not take full effect. When clearing, the number of fields whose declaration was cleared. */
  premise_covered?: number;
}

/** An op's result in a first receipt. */
interface OpResult extends OpResultBase {
  /** Results per field. For revoke, and when the target is "existence", the key is "*". The parts skipped by an undo are not here; they are in undo.skipped_superseded.
   *  Event tables, timeless tables: one result per field.
   *  State tables: each field is an array sorted by interval, each segment with its own result and interval (except the noop segment: it only says that this field did not change this time, and the log records only the field, not the interval)
   *  (usually only one segment; cases with several segments: undo / take_previous writes back several different old values,
   *  or in the interval of a corroboration, part still has the same value and part has been changed by someone else).
   *  Not given for an op by external key when outcome is unchanged or skipped; may be empty for an op that restates or clears premises. */
  fields?: Record<
    FieldName | "*",
    FieldResult | Array<Extract<FieldResult, { result: "noop" }> | (Exclude<FieldResult, { result: "noop" }> & { valid: Interval })>
  >;
}

/** An op's result in a replayed receipt: as OpResult, but each part of a field as ReplayedFieldResult, and a part whose interval a deletion took has no valid. */
interface ReplayedOpResult extends OpResultBase {
  fields?: Record<FieldName | "*", ReplayedFieldResult | Array<ReplayedFieldResult & { valid?: Interval }>>;
}

/** The effect status of a field. The first five have the same names and meanings as the status of the event format. */
type FieldResultCode = "applied" | "candidate" | "awaiting" | "corroborated" | "noop" | "applied_by_rule" /* @later */;

/** The result code of one contribution in the timeline. One more than the write receipt, dropped: after the replay of a privacy deletion this item is no longer a contribution
 *  (it has the same value as the one before it and originally did not point to evidence; the write it reverted is gone; or its interval was merged into another item of the same field). Appears only in the timeline.
 *  Does not include noop: a no-op produces no version, and the timeline does not list fields with a no-op.
 *  removed: the content of this item has been removed by a deletion (in the grace period or carried out), and the entry carries removed: true as well; the two are either both there or both absent.
 *  It differs from dropped: dropped is one of the three cases above, no longer a contribution after the replay, with its content still there; removed is an item whose source data was deleted, its content unreadable,
 *  whether a contribution in effect that was taken away or a candidate or awaiting item whose evidence was deleted. After the deletion is cancelled, the original result code is back. */
type TimelineResultCode = Exclude<FieldResultCode, "noop"> | "dropped" | "removed";

/** A field's result in a first receipt. */
type FieldResult =
  | { result: "applied";
      before?: Value;            // not given when added, or when there was no value here before
      after?: Value;             // not given when a revert writes back "no value" (no_value) or only makes the reverted write stop taking effect (uncovered)
      no_value?: true; uncovered?: true;
      merged?: true;             // the ver passed back is not the current version, but nobody touched this field after it: merged automatically
      overwritten?: Array<{ valid: Interval; value: Value | null; seq: Seq }> }   // state tables: the segments that were overwritten or cut apart
  | { result: "corroborated" }   // the same value with evidence explicitly pointed to: a source is appended, no new version
  | { result: "noop" }           // the same value, no evidence pointed to: not a change made by this write. The log does not keep its value
  | { result: "candidate";
      item: ItemId;
      valid?: Interval;          // the interval of the candidate
      effective: Value | null;   // the value currently in effect
      current_ver: Ver;          // the version currently in effect. Does not count as read, and does not take part in the fallback
      by?: { seq: Seq; actor: Actor };           // whose write, and which one, changed it, as things stand at the end of this request (the same moment as effective and current_ver): among the operations that gave a state in each segment of the candidate interval (a cell with an origin: the source of a value, or of being cleared; where there is no value, the operation that left that cell without a value: a revoke, the write-back of an undo, a clearing write or the write-back of take_previous, judged per cell; where a revoke and a no-value write-back are both present on the same segment, the one with the larger operation number; segments that were never written do not count; not given when no segment counts), the one with the largest operation number (same as ConflictDetail.effective); effective is the current value of this field on the segment where by lies (when by gives several segments, the earliest one in time): when the conflict unit has only this field, it is the value that write by gave; when the unit has several fields (such as "existence"), by is the latest giver in the unit while effective is still the value of this field, and the two may come from different writes; when that segment has no value, by is a revoke, or the unit is "existence" itself, effective is null; for the full picture of the segments see ConflictDetail.effective.spans
      previous: ConflictDetail["previous"];
      impact?: AwaitingImpact }                  // when the candidate would be high-impact if it took effect
  | { result: "awaiting"; item: ItemId; impact: AwaitingImpact }
  | { result: "applied_by_rule"; item: ItemId; before: Value; after: Value };   // @later

/** A field's result in a replayed receipt. Any key but result may be absent, the required ones too: a deletion took what it was read from (04-contract section 14). */
type ReplayedFieldResult =
  | Exclude<FieldResult, { result: "candidate" | "awaiting" }>
  | { result: "candidate"; item?: ItemId; valid?: Interval; effective?: Value | null; current_ver?: Ver;
      by?: { seq: Seq; actor: Actor }; previous?: ConflictDetail["previous"]; impact?: AwaitingImpact }
  | { result: "awaiting"; item?: ItemId; impact?: AwaitingImpact };

/** The resolution result of one field in the receipt's resolved; the first receipt and a replay give the same content from the log (the original parameters of the write header and the interval of each item in the base write).
 *  Cases where it is not given: a field with a no-op (the log keeps only the field name, with no interval); an undo op (the interval is obtained from the write-back, not resolved from the parameters, and the whole op has no resolved);
 *  an op whose original parameters have been privacy-deleted (the whole op has none, listed under deleted_content).
 *  In a replay, an entry is also not given when its interval can no longer be read because of a deletion, and next_change or filled alone when it can no longer be told to be that of then; deleted_content is listed (04-contract section 14).
 *  "*" (the "existence" of a revoke) gives from_as, to_as and the interval, and does not give next_change: Value is not defined for "existence". */
interface ResolvedInterval extends Interval {
  /** How the caller gave the start and the end (same names as mode in the event format). corrected_span = correct with neither end passed: the span that contains "now" and is bounded by stop points. */
  from_as: "given" | "now" | "corrected_span";
  to_as: "given" | "next_change" | "open" | "corrected_span";
  /** The step that starts at the end point and that this write did not change (value is null when there is no value): given when to_as is next_change and the end point is not "continues indefinitely",
   *  or when to_as is given and a recorded step (with or without a value) still starts at the end point; not given when nothing is recorded after the end point. As of the state when this operation completed. */
  next_change?: { at: BizTime; value: Value | null };
  /** The intervals without a value that this write filled: within the part that took effect, the segments where the entity had no value before this op, however it came to have none (before the first segment of the entity, after an explicit end point, a hole left by a revoke,
   *  "Time · Intervals without a value" in the data model), with adjacent ones joined into one segment. "Before this op" includes the ops ahead of it in the same request: the parts of them that have already taken effect count as usual:
   *  where an earlier op gave a value it does not count as filled, and a hole an earlier op revoked out does count. Not given for an entity this op creates (it did not exist before); given as usual for one an earlier op creates.
   *  Lists only the segments that have taken effect and have been filled: the parts awaiting confirmation and the candidate parts are not yet filled, so they are not given; what they would fill once confirmed is in impact.filled_gaps. */
  filled?: Interval[];
}

interface DerivedChange {
  table: TableName; key: Record<FieldName, Value>; field: FieldName;
  before: Value | null; after: Value | null;
}

interface PendingRef {
  id: ItemId; type: ItemType; reason: ItemReason;
  item_ver?: ItemVer;            // carried only by an item newly generated in this write whose content the receipt gives in full (counts as read)
  merged?: true;                 // merged into an existing item: carries no item_ver, so the details must be looked at first
  refreshed?: true;              // this write changed the target of an open item that had not been read, or did not change it but the recomputed content changed: the item is refreshed and stays open
  /** Given only in a replayed receipt: the state of the item now; for a resolved one, with how it was handled. */
  state?: "open" | "resolved" | "superseded";
  decision?: Decision;
  /** Server mode: for an item this write opened that only the user may confirm (cause other_writer, carrying item_ver), the address of the confirmation page (surfaces section 15); for other items the detail gives it. */
  confirm_url?: string;
}

interface AffectedReads {
  count: number;                 // does not include the read that the ver carried by this write came from
  /** A read is counted once under every reason it got in this write, so the sum can exceed count. */
  by_reason: Partial<Record<AffectedReason, number>>;
  covered_since: Instant;        // the moment up to which read records are kept: earlier reads are not counted
  /** The number of reads in count that can only be counted as "possibly affected": matched by a table-level record or by a version set ("Querying the reads a correction affects" in the data model). Not given when there are none. */
  possible?: number;
  not_covered?: Array<"derived_reads">;
}

/** Changes, on the rows an operation changed, to premises declared by other rows. Appears in the write receipt, in the write of resolve, in the result of delete, and in the cancelled of a deletion cancellation; in deletion_preview it is a forecast. */
interface PremiseAffected {
  count: number;                     // the number of dependent rows newly flagged because of this operation (a revoked dependent row is counted and listed all the same)
  matched: number;                   // the number of dependent rows whose flag was removed because of this operation
  /** The number of dependent rows by reason; when a row counts under several reasons at once, it is counted once for each, so the sum of the entries can exceed count. */
  by_reason: Partial<Record<PremiseReason, number>>;
  /** The newly added flags, per entry: one entry for each flagged declaration on each dependent row (the same row can appear several times), at most 20 (at most 50 in deletion_preview and delete);
   *  count is still the number of rows. When the receipt exceeds the result budget this is a list that may be truncated. */
  rows: Array<{ target: TargetRef; fields: FieldName[]; declared: { seq: Seq; actor: Actor } }>;
}
```

Example 1, adding a row (request and receipt):

```json
{
  "sv": 1,
  "evidence": [{ "kind": "user_message", "text": "Lunch today cost 45 CNY" }],
  "ops": [{ "intent": "insert", "table": "expenses",
    "set": { "date": "2026-11-10", "category": "Dining", "amount": { "value": "45", "unit": "CNY" } } }]
}
```
```json
{
  "status": "saved", "sv": 1, "seq": 21,
  "ops": [{
    "target": { "table": "ledger.expenses", "row": "r_01JC8Z…" }, "intent": "insert", "ver": "v21.0",
    "fields": {
      "date": { "result": "applied", "after": "2026-11-10" },
      "category": { "result": "applied", "after": "Dining" },
      "amount": { "result": "applied", "after": { "value": "45", "unit": "CNY" } }
    }
  }],
  "derived": [{ "table": "ledger.monthly_total", "key": { "month": "2026-11-01" }, "field": "total",
    "before": null, "after": { "value": "45", "unit": "CNY" } }],
  "derived_total": 1, "pending": [], "superseded": []
}
```

Example 2, the version does not match and the write becomes a candidate:

```json
{
  "sv": 1,
  "evidence": [{ "kind": "user_message", "text": "The taxi was 32 CNY" }],
  "ops": [{ "intent": "correct", "table": "expenses", "row": "r_01JD3K…", "ver": "v29.0",
    "set": { "amount": { "value": "32", "unit": "CNY" } } }]
}
```
```json
{
  "status": "pending", "sv": 1, "seq": 37,
  "ops": [{
    "target": { "table": "ledger.expenses", "row": "r_01JD3K…" }, "intent": "correct", "ver": "v33.0",
    "fields": { "amount": {
      "result": "candidate", "item": "pi_7C2E…",
      "effective": { "value": "35", "unit": "CNY" }, "current_ver": "v33.0",
      "by": { "seq": 33, "actor": { "kind": "connection", "id": "ci_01B…", "name": "MacBook · Codex" } },
      "previous": { "seq": 29, "exists": true, "values": { "amount": { "value": "30", "unit": "CNY" } } }
    } }
  }],
  "derived": [], "derived_total": 0,
  "pending": [{ "id": "pi_7C2E…", "type": "conflict", "reason": "stale_write", "item_ver": "iv_4f81…" }],
  "superseded": []
}
```

Example 3, a state table, default end point:

```json
{
  "sv": 2,
  "evidence": [{ "kind": "user_message", "text": "Actually the dining budget dropped to 3000 starting November 2" }],
  "ops": [{ "intent": "update", "table": "budgets", "entity_key": { "category": "Dining" }, "ver": "v52.0",
    "valid_from": "2026-11-02", "set": { "amount": { "value": "3000", "unit": "CNY" } } }]
}
```
```json
{
  "status": "saved", "sv": 2, "seq": 55,
  "ops": [{
    "target": { "table": "ledger.budgets", "entity": "e_01JCB2…", "entity_key": { "category": "Dining" } },
    "intent": "update", "ver": "v55.0",
    "fields": { "amount": [{ "result": "applied",
      "valid": { "valid_from": "2026-11-02", "valid_to": "2026-11-10", "valid_to_inclusive": "2026-11-09" },
      "before": { "value": "5000", "unit": "CNY" }, "after": { "value": "3000", "unit": "CNY" },
      "overwritten": [{ "valid": { "valid_from": "2026-11-02", "valid_to": "2026-11-10", "valid_to_inclusive": "2026-11-09" },
        "value": { "value": "5000", "unit": "CNY" }, "seq": 49 }] }] },
    "resolved": { "amount": {
      "valid_from": "2026-11-02", "valid_to": "2026-11-10", "valid_to_inclusive": "2026-11-09",
      "from_as": "given", "to_as": "next_change",
      "next_change": { "at": "2026-11-10", "value": { "value": "4000", "unit": "CNY" } } } }
  }],
  "derived": [], "derived_total": 0, "pending": [], "superseded": [],
  "affected_reads": { "count": 1, "by_reason": { "retroactive": 1 }, "covered_since": "2026-05-14T00:00:00+08:00",
    "not_covered": ["derived_reads"] }
}
```

### 5.2 `resolve`

```ts
/** The only evidence is evidence and evidence_by_field: resolve has no request-level evidence and does not accept evidence_refs.
 *  The indexes of evidence_by_field count into the evidence array of this request; when handling a triggered write, it points out, per field, the evidence of that write. */
interface ResolveParams extends WriteCommonParams, Omit<EvidenceOnOp, "evidence_refs"> {
  id: ItemId;
  decision: Decision;
  /** The item version that was read. When not passed, the fallback applies; the cancel of a deletion does not need to pass it. */
  item_ver?: ItemVer;
  /** Only for the take_candidate of a conflict: which candidate is adopted (its index). May be omitted when there is only one candidate. */
  candidate?: number;
  /** A note. When note is passed, the resolve request itself is stored as an api_call source (whether or not it triggers a write, and whether or not it also carries evidence),
   *  the resolution event references it as its operation source; resolution.note in the item details and in the details of the item_closed error is echoed from it. It is cleared by an ordinary privacy deletion (deleting this source), and after the clearing resolution no longer carries note. */
  note?: UntrustedText;
  diff_upto?: number;            // @later: accept_all of migration_diff
  rows?: { accept?: RowId[]; reject?: RowId[]; set?: Record<RowId, Values> };   // @later: row-by-row handling of migration_diff
}

/** What the result of a decision has the first time and when sent again. */
interface ResolveResultBase extends CommonResult {
  id: ItemId;
  type: ItemType;
  decision: Decision;
  item_ver: ItemVer;             // the new version after resolution
  status: "resolved";
  /** take_previous: the writes it reverted, as listed in ConflictDetail.reverted_by_previous in the item version that this decision confirmed (a replayed receipt reads the same copy, not recomputed from the current state). */
  reverted_by_previous?: Array<{ seq: Seq; actor: Actor; fields: Array<FieldName | "*"> }>;
  dropped_fields?: FieldName[];   // take_previous, and confirm of an undo: the fields dropped by a schema switch since, which were not written back. Not given when there are none
  /** schema_change: on confirm, switched and the new sv (or the migration status); on reject, switched: false.
   *  slot: when this switch carries rename_slot, the name of the slot in the version switched to (taken from the compiled definition of that version, not from the current slot name: if it is renamed later, resending the same request gets the same receipt); not given when there is no rename. */
  schema?: { switched: boolean; sv?: Sv; slot?: SlotName; source_deletion_lost?: TableName[]; migration?: MigrationStatus };   // source_deletion_lost: @deprecated, not given, as in SchemaImpact
  /** The cancel of a deletion. */
  cancelled?: {
    /** came_back: the row or entity is not there before the cancellation and is after it, and another deletion took it (a required field it lacks was made optional since); fields: those with a value again. Not given otherwise, nor on a replay (omitted: lists). */
    /** ver_unknown: only in a receipt sent again, the version of then, or whether it was there, is not known any more (omitted: deleted_content). */
    rows: Array<{ target: TargetRef; ver?: Ver; ver_unknown?: true; came_back?: { fields: FieldName[] } }>;   // the new ver of the affected rows / entities; neither ver nor ver_unknown for one that does not exist after the cancellation
    reverted: Array<{ seq: Seq; target: TargetRef }>;                   // the writes returned to their original state
    restored: ItemId[];                                                 // the items that were restored
    kept_superseded: Array<{ item: ItemId; by: Seq }>;                  // the items that stay "superseded", and the writes that changed them
    kept_effective: Array<{ seq: Seq; target: TargetRef; by: Seq }>;    // writes that took effect because of the deletion and were taken as the baseline by other writes within the grace period: not returned
    /** The entity keys that two or more entities with a value hold after the cancellation, the key having been written again in the grace period; entities by ID, ascending. Not given when there are none, nor on a replay (omitted: lists). */
    same_key?: Array<{ table: TableName; key: EntityKeyText; entities: EntityId[] }>;
    /** @later: always an empty array in the first version (an item cannot be resolved on an affected row within the grace period; a candidate that was removed goes back to the original item that is still open, or closes together with the original item that has been closed).
     *  Candidates put back after cancelling a deletion, whose original item was resolved within the grace period: the result of judging again by the current state at the time of the cancellation, one entry per candidate.
     *  reopened: part of it still differs from the current value, so another conflict item was opened; corroborated: all of it is the same as the current value, and some of it pointed to evidence, so it becomes a corroboration;
     *  dropped: all of it is the same as the current value and none pointed to evidence, so it is no longer a change. */
    rejudged: Array<{ seq: Seq; target: TargetRef; from_item: ItemId;
                      result: "dropped" | "corroborated" | "reopened"; item?: { id: ItemId; item_ver: ItemVer } }>;
    derived: DerivedChange[];
    /** The deletions left on the rows of the one cancelled, the last confirmed first: given where one confirmed after it is among them and a row has two or more left that can still be cancelled; with those that can still be cancelled on the rows these affect, followed on until none is added. They may now refuse each other: cancel the last confirmed first; one that cannot be cancelled is carried out at expires_at.
     *  As they stand when the receipt is given, on a replay too. Not given when there are none. */
    still_pending?: Array<{ deletion: ItemId; expires_at: Instant }>;
    premise_affected?: PremiseAffected;   // the undo changed or restored the value of a premise: the dependent rows newly flagged and whose flag was removed
  };
  /** The parts omitted from the receipt, with values from the same set as WriteResult.omitted: it refers to the receipt of the triggered write (write); a deletion's cancel triggers no write, and it refers to cancelled (on a replay, lists is reverted and same_key, derived_values is derived, and deleted_content is the ver of rows[]).
   *  What cannot be rebuilt from the log on a replay, or the parts truncated when the receipt exceeds the result budget of the surface. The operation number, the target, the new ver and the generated item IDs are not truncated. */
  omitted?: WriteResult["omitted"];
}

/** The parts of a write's receipt a decision's result gives. */
type TriggeredWrite<W extends WriteResult> = Pick<W, "seq" | "sv" | "ops" | "derived" | "derived_total" | "pending" | "superseded" | "affected_reads" | "premise_affected" | "omitted">;

/** The result of a decision as it was made. */
interface FirstResolveResult extends ResolveResultBase {
  replayed?: never;
  /** When the handling triggered a write: same shape as the corresponding part of the write receipt. */
  write?: TriggeredWrite<FirstWriteResult>;
}

/** The same decision sent again: write is as a replayed write receipt gives it. */
interface ReplayedResolveResult extends ResolveResultBase {
  replayed: true;
  write?: TriggeredWrite<ReplayedWriteResult>;
}

/** Told apart by replayed, as WriteResult. */
type ResolveResult = FirstResolveResult | ReplayedResolveResult;
```

Example:

```json
{ "id": "pi_7C2E…", "decision": "keep_effective", "item_ver": "iv_4f81…" }
```
```json
{ "id": "pi_7C2E…", "type": "conflict", "decision": "keep_effective", "item_ver": "iv_9b02…", "status": "resolved" }
```

Adopting a candidate (triggers a write):

```json
{ "id": "pi_7C2E…", "decision": "take_candidate", "item_ver": "iv_4f81…" }
```
```json
{
  "id": "pi_7C2E…", "type": "conflict", "decision": "take_candidate", "item_ver": "iv_9b02…", "status": "resolved",
  "write": {
    "seq": 41, "sv": 1,
    "ops": [{ "target": { "table": "ledger.expenses", "row": "r_01JD3K…" }, "intent": "correct", "ver": "v41.0",
      "fields": { "amount": { "result": "applied", "before": { "value": "35", "unit": "CNY" }, "after": { "value": "32", "unit": "CNY" } } } }],
    "derived": [{ "table": "ledger.monthly_total", "key": { "month": "2026-11-01" }, "field": "total",
      "before": { "value": "89", "unit": "CNY" }, "after": { "value": "86", "unit": "CNY" } }],
    "derived_total": 1, "pending": [], "superseded": [],
    "affected_reads": { "count": 0, "by_reason": {}, "covered_since": "2026-05-14T00:00:00+08:00", "not_covered": ["derived_reads"] }
  }
}
```
### 5.3 `schema_draft`

```ts
interface SchemaDraftParams extends WriteCommonParams {
  /** The schema document (data-model "Schema document format"). When creating a slot, base_version: null. */
  document: SchemaDocument;
}

interface SchemaDraftResult extends CommonResult {
  draft: DraftId;
  slot: SlotName; slot_id: SlotId;
  target_sv: Sv;
  /** The document with IDs and inferred results filled in (types, units and dependencies of derived fields, the recompute scope). */
  document: SchemaDocument;
  changes: SchemaChange[];
  impact: SchemaImpact;
  /** applied: already in effect (a new slot, or a change that takes effect automatically under the slot policy). pending: a schema_change item was generated. */
  outcome: "applied" | "pending";
  sv?: Sv;                                   // outcome: applied and already switched: the new version (changes that only touch the catalog, and a new slot, switch on the spot)
  migration?: MigrationStatus;               // @later: in the first version a draft that rebuilds the physical table of a table that has been written to is never applied (those changes have auto false); after a confirmation, the migration's state is in ResolveReceipt.schema and the item's detail
  item?: { id: ItemId; item_ver: ItemVer; user_session_only?: ["confirm"]; confirm_url?: string };  // outcome: pending. This receipt already gives the whole content of the item, so it counts as read. user_session_only and confirm_url as the item's details give them (a draft that takes something away or changes it, in a slot whose policy leaves those to a user session, contract §6)
  superseded_draft?: DraftId;                // the older draft superseded by this submission
  /** The viewer's page of the slot (13-web-viewer/05-browsing §8, /slots/{slot_id}), by the rule of WriteResult.link. */
  link?: string;
  /** Local mode only: the slot's page address alone, by the rule of WriteResult.path. */
  path?: string;
  /** When this draft drops a table or a field, or renames: the Artifacts whose queries in the current revision refer to those tables or fields (computed by the service layer, 12-artifacts/04-lifecycle §5). */
  affected_artifacts?: Array<{ id: ArtifactId; title: UntrustedText }>;
  /** How many affected Artifacts past the first that fit the surface's result budget are left out (05-surfaces §3 «Result budget»); only on a receipt the surface cut that far. */
  artifacts_omitted?: number;
  replayed?: true;
  /** The receipt exceeds the surface's result budget: the draft is submitted, no error is raised, and the receipt is shortened in this order with what was cut listed (05-surfaces §3 «Result budget»): changes (the change-by-change list, left out whole); document (the full document is cut; the text hint says to read it with slot_definition, with draft while pending); affected_artifacts (the titles first, keeping the IDs, then the IDs past the first that fit, counted).
   *  warnings and impact.derived_changed are not cut (bounded by the table limit per slot, held by a test). The draft ID, the target sv, the new sv, the generated item ID and link are not truncated. */
  omitted?: Array<"changes" | "document" | "affected_artifacts">;
}

interface SchemaChange {
  /** The name after the change: a renamed slot, table or field gives the new name (the name of rename_slot is the slot name after the change, the same convention as rename_table / rename_field). */
  target: { slot: true; name: SlotName } | { table: TableName; field?: FieldName; rule?: true };
  /** rename_slot, rename_table, rename_field only: the name before the change (for a field, its name only). Filled by the service from the schema before the switch (the version the draft was written on); not recorded in the event.
   *  Not given when that version does not have the name; never an ID. */
  from?: string;
  /** Which kind of change this is (see the table below). */
  change: SchemaChangeCode;
  /** Class: create creates a slot / table; metadata changes metadata only; deterministic is a deterministic conversion; reextract is re-extraction @later.
   *  A change that takes effect through restructure_unused (a table never written) is always metadata: there are no existing values and no conversion.
   *  The changes of the event format's schema.compiled have exactly the same keys as this type (except from), except that target uses IDs instead of names. The class does not decide whether a new physical table is needed: that depends on whether the physical shape changes (the migration field). */
  class: "create" | "metadata" | "deterministic" | "reextract";
  /** Whether a write that carries the old sv and writes to this field is still accepted. Always false for an entry with as_never_written: after the switch, writes to this table that carry the old sv are rejected for the whole table. */
  compatible_with_old_writes: boolean;
  destructive: boolean;          // loses data (dropping a table or field, nulling out after a constraint is tightened, and so on). false on a table never written, where there are no values to lose
  auto: boolean;                 // this change can take effect without confirmation: its class is in the slot policy's auto_apply, and it rebuilds no physical table of a table that has been written to
  /** This entry is compiled as "never written" (appears only on such entries, the value is always true, the class is always metadata): it holds only while the table has never been written.
   *  If the table has been written by the time of confirmation, the whole draft reports draft_outdated (table_written); after the switch, writes to this table that carry the old sv are always rejected (changed_fields gives "*"). */
  as_never_written?: true;
}

type SchemaChangeCode =
  // slot
  | "create_slot" | "rename_slot" | "change_timezone"
  // table
  | "add_table" | "add_derived_table" | "drop_table" | "rename_table"
  | "change_duplicate_keys" | "change_together" | "change_time_field"
  | "add_external_key" | "drop_external_key"
  | "change_link_target"
  // table: made only on a table never written; on a table that has been written, the whole draft reports not_in_this_version (reason: table_written)
  | "change_time_type" | "change_entity_key" | "change_granularity"
  | "change_table_kind"             // only one direction, base to derived; derived to base is not supported
  | "change_external_key"
  // fields of a base table
  | "add_optional_field" | "add_required_field" | "drop_field" | "rename_field"
  | "loosen_constraint" | "tighten_constraint" | "change_precision"
  | "change_unit" | "change_dimension" | "change_type"
  | "change_ref"                    // converting between a field and a ref, or changing the target of a ref: made only when the table holding this field has never been written
  | "declare_extends"               // declares conformance to an official schema (class metadata)  @later
  // derived table
  | "change_rule"
  // descriptions (of the slot, tables, fields and derived fields), aliases and display names (of tables, fields and derived fields)
  | "change_description" | "change_aliases" | "change_labels"
  // @later: when it appears in a draft, the whole draft reports not_in_this_version; it does not appear in results of the first version
  | "reextract";

interface SchemaImpact {
  rows_affected: number;
  /** How many rows each newly added derived table or derived table with a changed rule gets filled with at the switch. Computed only in the schema_draft receipt (on the data as of submission; for a draft awaiting confirmation, confirming fills again on the data then, so the count may differ);
   *  in the details of a schema_change item it is an empty list, which does not mean there is no change to derived values (contract "schema_draft"). */
  derived_changed: Array<{ table: TableName; rows: number }>;
  /** Callers that most recently read or wrote a renamed / dropped field under its old name (inferred from the read and write records). */
  consumers?: Array<{ actor: Actor; field: string; last_used: Instant; used_for: "read" | "write" }>;  // This version does not compute consumers when changing an existing slot and does not give it (a new slot gives an empty list: nobody has used a slot that was just created)
  /** A trial run of migrate / backfill. */
  trial?: { rows: number; failed: number; samples: Array<{ target: TargetRef; error: ValidationDetailCode }> };
  /** Derivation rules whose group key comes from a free-text field. */
  free_text_group_keys?: Array<{ table: TableName; field: FieldName }>;
  estimated_seconds?: number;   // when a written table is rebuilt: about how many seconds the tenant pauses during the migration, estimated on the data as of the draft's submission (by the confirmation there may be more)
  source_deletion_lost?: TableName[];   // @deprecated: not given, as a source can be deleted also from a table this draft gives a constant backfill for. An earlier server may give it: the tables a source that wrote there can then no longer be deleted from; a client that receives it says so
  sources_to_reextract?: number; // @later
}
```

The correspondence between change codes, classes and the automatic-effect categories (`auto_apply`) in the slot policy (the complete rules for each kind of change are in data-model "Kinds of change and means of migration"):

| `change` | `class` | Which `auto_apply` category it belongs to |
|---|---|---|
| `create_slot` | `create` | Always takes effect directly |
| `rename_slot` | `metadata` | — |
| `change_timezone` | `deterministic` | — |
| `add_table` (base tables and linked tables) | `create` | `add_table` |
| `change_link_target` (re-pointing a linked table, or resolving it again with `link.refresh`) | `metadata` | when every existing field stays with the same type and unit, and the time type and time field stay too: `add_table`; otherwise — (needs confirmation, whatever the policy) |
| `add_derived_table` | `create` | `add_derived_table` |
| `drop_table` | `metadata` | — |
| `rename_table`, `rename_field` | `metadata` | `rename_unused` (when no connection other than the submitter has used it in the last 30 days) |
| `change_description` (descriptions of the slot, a table, a field), `change_aliases`, `change_labels` | `metadata` | `description` |
| `change_duplicate_keys` | `metadata` | `duplicate_keys` |
| `change_together` | `metadata` | — |
| `change_time_field` | `metadata` | On a table never written: `restructure_unused`; otherwise — |
| `add_external_key` (on a table that has been written, the key field must be a field added by the same draft), `drop_external_key` | `metadata` | On a table never written: `restructure_unused`; otherwise — |
| `change_external_key` | `metadata` | Made only on a table never written: `restructure_unused` |
| `change_time_type`, `change_entity_key`, `change_granularity`, `change_table_kind` (`base` to `derived`) | `metadata` | Made only on a table never written: `restructure_unused` |
| `add_optional_field` | `metadata` | `add_optional_field` |
| `add_required_field` | `deterministic` | On a table never written: `restructure_unused` (a `backfill` in constant form is still required); otherwise — |
| `drop_field` | `metadata` | On a table never written: `restructure_unused`; otherwise — |
| `loosen_constraint` (required to optional, relaxing `min` / `max`, adding an enum value, increasing `scale`) | `metadata` | `loosen_constraint` |
| `tighten_constraint` (optional to required, tightening `min` / `max`, removing an enum value) | `deterministic` | On a table never written: `restructure_unused`; otherwise — |
| `change_precision` (decreasing `scale`, changing `rounding`) | `deterministic` | On a table never written: `restructure_unused`; otherwise — |
| `change_unit` (same dimension) | `deterministic` | On a table never written: `restructure_unused`; otherwise — |
| `change_dimension`, `change_type` | `deterministic` | On a table never written: `restructure_unused`; otherwise — |
| `change_ref` (converting between a field and a `ref`, changing the target of a `ref`) | `metadata` | Made only when the table holding this field has never been written: `restructure_unused` |
| `change_rule` (including `time_dependency`) | `deterministic` | — |

"—" means confirmation is always required. The `outcome` of a draft is `applied` if and only if every change in it has `auto: true` (a new slot always does): whether the same change code is automatic depends on the table it is on.

- **"Never written"**: the log has no base write that targets this table (by table ID). A table that was written but whose rows have all been revoked, or whose content has all been privacy-deleted, does not count as never written; candidate and awaiting-confirmation writes also count as written.
- **`restructure_unused`** additionally requires that no connection other than the submitter has read or written this table by name in the last 30 days (the same "nobody is using it" as `rename_unused`); when someone has used it, these changes need confirmation. When a change is filed under it, there are no values to lose and no values to convert: `class` is always `metadata` (the `class` column in the table gives the class on a table that has been written; `class` records what this switch actually does), `destructive` is `false`, and `migrate` need not be given. Adding a required field and changing optional to required still need a `backfill` in constant form.
- After any change that takes effect through `restructure_unused`, writes to this table that carry the old `sv` are always reported as `schema_incompatible`, with `changed_fields` giving `{field: "*", change: <change code>}`. After a table is dropped, writes to it that carry an `sv` from before the drop are treated the same way, with `change` being `drop_table`.
- `change_type` and `tighten_constraint` on an external key field are not supported on a table that has been written (`not_in_this_version`): the converted values might collide.

Example (adding an optional field to `expenses`; under the default policy `add_optional_field` takes effect automatically):

```json
{ "document": { "slot": "ledger", "base_version": 1, "tables": [{
    "name": "expenses", "id": "t1", "kind": "base", "description": "One row per expense",
    "time": { "type": "event", "field": "date" },
    "fields": [
      { "id": "f1", "name": "date", "type": "date", "required": true, "description": "The day of the expense (a calendar day in the slot's time zone)" },
      { "id": "f2", "name": "category", "type": "text", "required": true, "description": "Category" },
      { "id": "f3", "name": "amount", "type": "quantity", "unit": "CNY", "required": true, "min": 0, "description": "Amount" },
      { "id": "f4", "name": "note", "type": "text", "description": "Note" },
      { "name": "payee", "type": "text", "description": "Payee" }
    ] }] } }
```
```json
{
  "draft": "d_2A7C…", "slot": "ledger", "slot_id": "sl_4KTZ…", "target_sv": 2,
  "document": { "slot": "ledger", "base_version": 1, "tables": [{ "name": "expenses", "id": "t1", "…": "…",
    "fields": [{ "id": "f1", "name": "date", "…": "…" }, { "id": "f5", "name": "payee", "type": "text", "description": "Payee" }] }] },
  "changes": [{ "target": { "table": "ledger.expenses", "field": "payee" }, "change": "add_optional_field", "class": "metadata",
    "compatible_with_old_writes": true, "destructive": false, "auto": true }],
  "impact": { "rows_affected": 0, "derived_changed": [] },
  "outcome": "applied",
  "migration": { "target_sv": 2, "state": "building" }
}
```

### 5.4 `delete`

```ts
interface DeleteParams extends WriteCommonParams {
  /** The dc_… returned by deletion_preview. Executes only; does not preview. */
  confirm: DeleteConfirm;
  /** Only for a whole-slot deletion: no grace period, due execution follows the confirmation at once. With a dc_ bound to a privacy deletion: invalid_argument (param: "immediate"). */
  immediate?: true;
}

interface DeleteResult extends CommonResult {
  /** The deletion ID and the deletion item during the grace period are the same object. */
  deletion: CancelLimit & {   // a receipt sent again gives CancelLimit as things stand then
    id: ItemId; item_ver: ItemVer; expires_at: Instant;
    cancel_with: { op: "resolve"; id: ItemId; decision: "cancel" };
  };
  seq: Seq;
  kind: "privacy" | "evidence" /* @later */;
  /** From totals to local_deferred: the preview content, recomputed from the state at confirmation. Every list the preview has is also in the receipt, with the same limits and _total as the preview (except rows, see below);
   *  rows additionally carries the new ver, and now_awaiting additionally carries the generated item. The rest is given by the receipt alone. */
  totals: { sources: number; rows: number; derived: number };
  /** ver_unknown: only in a receipt sent again, the version of then, or whether it was there, is not known any more (omitted: deleted_content). With neither ver nor this, it does not exist after the deletion. */
  rows: Array<DeletionRowResult & { ver?: Ver; ver_unknown?: true }>;    // a row / entity that still exists carries the new ver. At most 200 entries, with rows_total given separately
  rows_total: number;
  now_effective: DeletionPreviewResult["now_effective"];
  /** A receipt sent again may be without this, and without the impact of a now_awaiting[] entry (omitted: deleted_content): it is not given, which is neither 0 nor none. */
  now_effective_total: number;
  now_awaiting: Array<{ seq: Seq; target: TargetRef; item: { id: ItemId; item_ver: ItemVer }; impact: AwaitingImpact }>;
  now_awaiting_total: number;
  now_removes_others?: DeletionPreviewResult["now_removes_others"];
  now_removes_others_total?: number;
  now_shorter?: DeletionPreviewResult["now_shorter"];
  now_shorter_total?: number;
  now_overridden?: DeletionPreviewResult["now_overridden"];
  /** As in the preview, with the end of each stretch too: to is the confirmation, the seq of this receipt. Read as of an operation from `from` up to, not including, `to`, the row is not listed once the deletion is carried out. */
  history_erased?: Array<{ target: TargetRef; from: Seq; to: Seq; values_unchanged?: true }>;
  history_erased_total?: number;
  history_erased_tables?: DeletionPreviewResult["history_erased_tables"];
  superseded: DeletionPreviewResult["superseded"];
  superseded_total: number;
  group_keys_cleared?: DeletionPreviewResult["group_keys_cleared"];
  dangling_refs: DeletionPreviewResult["dangling_refs"];
  dangling_refs_total: number;
  not_deleted: DeletionPreviewResult["not_deleted"];
  orphaned_sources: DeletionPreviewResult["orphaned_sources"];
  orphaned_sources_total: number;
  premise_affected?: PremiseAffected;   // dependent rows whose premise value the deletion changed: premise_changed (reason: deleted) is already attached
  local_deferred?: true;
  affected_artifacts?: DeletionPreviewResult["affected_artifacts"];
  derived: DerivedChange[];
  /** First receipt: the number of derived values affected. A resent confirmation (replayed): derived is empty, and this and totals.derived are both the number of derived writes
   *  of the confirmation (one for each partition), with derived_values in omitted when there are any; counted differently from the first receipt, as in a WriteResult replay. */
  derived_total: number;
  states: DeletionState[];
  /** Metadata retained after the deletion. */
  retained_metadata: Array<"event_headers" | "row_existence" | "actors_and_intents">;
  replayed?: true;
  /** The receipt exceeds the surface's result budget: the deletion has taken effect, no error is raised, and the receipt is truncated with the truncation listed: rows (the per-row result details), derived (the last entries of the derived values),
   *  lists (the last entries of the other lists), premise_affected (premise_affected.rows). When rows is truncated, each row keeps only its target, its result, absent_before and its new ver (a replayed receipt has absent_before for entities only): the deletion ID, the operation number, the target, the new ver and the generated item ID are not truncated.
   *  replayed: what cannot be rebuilt from the log, derived_values (the derived values before and after; see derived_total); reverted_to and gaps_closed of the per-row results (as rows); now_effective (only its total is given), now_removes_others, now_shorter with its total, now_overridden, group_keys_cleared, and history_erased with its total and tables (as lists);
   *    what a deletion has taken since (deleted_content: the impact of now_awaiting[], now_effective_total, the ver of rows[]; 04-contract section 14). */
  omitted?: Array<"rows" | "derived" | "derived_values" | "lists" | "premise_affected" | "deleted_content">;
  reextract?: Array<{ target: TargetRef; fields: FieldName[]; job: JobId }>;   // @later
  cleared?: Array<{ target: TargetRef; fields: FieldName[] }>;                 // @later
}
```

Example:

```json
{ "confirm": "dc_8ZqK1v…" }
```
```json
{
  "deletion": { "id": "pi_4K9M…", "item_ver": "iv_02d3…", "expires_at": "2026-11-12T09:12:30+08:00",
    "cancel_with": { "op": "resolve", "id": "pi_4K9M…", "decision": "cancel" } },
  "seq": 42, "kind": "privacy",
  "totals": { "sources": 1, "rows": 1, "derived": 1 },
  "rows": [{ "target": { "table": "ledger.expenses", "row": "r_01JC8Z…" }, "result": "fields_reverted",
    "after": { "values": { "date": "2026-11-10", "category": "Dining", "amount": { "value": "45", "unit": "CNY" } } },
    "reverted_to": { "amount": [{ "value": { "value": "45", "unit": "CNY" }, "from_seq": 21, "reason": "later_write_removed" }] },
    "basis": { "date": [21], "category": [21], "amount": [21] },
    "ver": "v42.0" }],
  "rows_total": 1,
  "now_effective": [], "now_effective_total": 0,
  "now_awaiting": [], "now_awaiting_total": 0,
  "superseded": [], "superseded_total": 0,
  "dangling_refs": [], "dangling_refs_total": 0,
  "not_deleted": [{ "kind": "schema_text" }, { "kind": "retained_metadata" }, { "kind": "connection_names" }, { "kind": "operation_labels" }],
  "orphaned_sources": [], "orphaned_sources_total": 0,
  "local_deferred": true,
  "derived": [{ "table": "ledger.monthly_total", "key": { "month": "2026-11-01" }, "field": "total",
    "before": { "value": "89", "unit": "CNY" }, "after": { "value": "80", "unit": "CNY" } }],
  "derived_total": 1,
  "states": [
    { "place": "store", "state": "logically_deleted", "since": "2026-11-11T09:12:30+08:00",
      "due": "2026-11-12T09:12:30+08:00", "deferred_to_next_start": true },
    { "place": "backups", "state": "retained", "since": "2026-11-11T09:12:30+08:00", "managed": false }
  ],
  "retained_metadata": ["event_headers", "row_existence", "actors_and_intents"]
}
```

A whole-slot deletion (the `dc_` is bound to a `kind: "slot"` preview) is for user sessions only, and its receipt has a shape of its own:

```ts
interface SlotDeleteResult extends CommonResult {
  /** The deletion ID is not the ID of any item: a whole-slot deletion has no deletion item. With immediate there is no cancellation, and no cancel_with. A replayed receipt is immediate when its confirmation's own due_at is not later than its own ctx.now. */
  deletion: {
    id: ItemId; expires_at: Instant;
    cancel_with?: { op: "slots.cancel_deletion"; deletion: ItemId };
  };
  seq: Seq;
  kind: "slot";
  /** name is not given once the slot has been executed (it was cleared with the deletion): the immediate receipt whose execution has completed, and a receipt replayed by the same dc_ after execution. An immediate receipt with execution deferred gives it. */
  slot: { slot_id: SlotId; name?: SlotName };
  /** Only with immediate: executed = the execution has completed; deferred = confirmed, due execution completes it later (for example dropping the tables could not get its lock). A replayed receipt gives the execution state now. */
  execution?: "executed" | "deferred";
  /** From totals to local_deferred: the preview content recomputed on the state at confirmation, with the same limits; items_closed are the items closed.
   *  A replayed receipt gives items_closed, items_closed_total and local_deferred only: the others are not in the log (omitted). */
  totals?: SlotDeletionPreviewResult["totals"];
  items_closed: SlotDeletionPreviewResult["items_closed"];
  items_closed_total: number;
  pending_deletions?: SlotDeletionPreviewResult["pending_deletions"];
  scoped_connections?: SlotDeletionPreviewResult["scoped_connections"];
  scoped_connections_total?: number;
  affected_artifacts?: SlotDeletionPreviewResult["affected_artifacts"];
  not_deleted?: SlotDeletionPreviewResult["not_deleted"];
  local_deferred?: true;
  /** The deletion's state at each place: in a replayed receipt, its current one (none once it is cancelled). */
  states: DeletionState[];
  retained_metadata: Array<"event_headers" | "row_existence" | "actors_and_intents">;
  replayed?: true;
  /** A replayed receipt's only: what the log does not record (04-contract section 14 "What a replay returns"); scoped_connections stands for it and scoped_connections_total. */
  omitted?: Array<"totals" | "pending_deletions" | "scoped_connections" | "affected_artifacts" | "not_deleted">;
}
```

The result of `delete` is a `DeleteResult` or a `SlotDeleteResult` by `kind`.

---

## 6. Extraction jobs (`@later`)

`extract_claim` and `extract_submit` are not part of the first version. The shapes of the requests and results are in the JSON in section 10 of [`04-contract.md`](04-contract.md); the types are added to this document when they enter implementation.

---

## 7. Warnings and hints

```ts
/** A structured warning about some part of this call. op = the index into ops. */
/** Where the ver / sv obtained by fallback came from, exactly one of the two: a read, or a write receipt of this connection (the operation number of that write). */
type FallbackOrigin = { read: ReadId; from_write?: never } | { from_write: Seq; read?: never };

type Warning =
  | { code: "unit_converted"; op: number; field: FieldName; from: Quantity; to: Quantity }
  | { code: "rounded"; op: number; field: FieldName; from: string; to: string; scale: number }          // more decimal places than the field's scale; rounded according to rounding
  | { code: "timezone_assumed"; op?: number; field?: FieldName; param?: string; timezone: string; to?: Instant }   // the instant carried no time zone; the slot's time zone was used;
                                                                                                     // a moment of record time (history, sources) gives the instant taken as to; a written value is read back from the receipt
  | { code: "time_truncated"; op?: number; param: string; from: Instant; to: DateStr }               // a table with day granularity received an instant; the day it falls on was taken
  | { code: "local_time_shifted" | "local_time_ambiguous"; op?: number; field?: FieldName; param?: string; from: string; to: string }   // a local time without an offset that the clock skips (taken later by the gap) or shows twice (the earlier taken);
                                                                                                     // from is the text as the caller wrote it, to the value taken: a field's value as it reads back, a time point's instant, or its day on a table with day granularity
  | ({ code: "ver_fallback"; op: number; ver: Ver } & FallbackOrigin)
  | ({ code: "sv_fallback"; sv: Sv } & FallbackOrigin)
  | { code: "item_ver_fallback"; item_ver: ItemVer; read?: ReadId }
  | { code: "renamed"; op?: number; table?: TableName; from: string; to: string }                    // an old name was used
  | { code: "multi_segment_unmapped"; op: number; fields: FieldName[] }                              // multi-segment evidence came without a field mapping
  | { code: "evidence_unreferenced"; evidence: number[] }                                             // a request-level evidence segment is not referenced by any op: when the request produced events, the new segment is still stored as source data (a source_ref segment adds nothing), but it is not the provenance of any value
  | { code: "overwrote_corroborated"; op: number; field: FieldName; valid: Interval; sources: SourceId[] }
  | { code: "pending_deletion_on_target"; op?: number; item: ItemId; expires_at?: Instant }          // the op wrote to a row a deletion still pending affects: that deletion can no longer be cancelled; one for each deletion, expires_at when it is due
  | { code: "clock_behind_log"; behind_seconds: number }                                             // the entry instant is earlier than the recorded time at the end of the log
  | ({ code: "premise_ver_fallback"; op: number; premise: number; ver: Ver } & FallbackOrigin)   // the premise carried no ver; the one read most recently was used; premise = the index into premises
  | { code: "premise_already_changed"; op: number; premise: number; since: Seq }                     // the premise had already changed at the time of the declaration: this row carries premise_changed as soon as it is written
  | { code: "evidence_not_stored"; evidence: number[]; op_evidence?: Array<{ op: number; evidence: number[] }> }   // write: evidence segments were not stored. When the request produced no events (all ops are unchanged / skipped by external key): the request-level segments (evidence) and the segments inlined in each op (op_evidence, by op index and its evidence indexes). When events were produced: the segments inlined in ops by external key that did not enter an event (evidence is empty)
  | { code: "external_key_skipped"; ops: number[] }                                                  // write: some ops by external key were skipped (outcome: skipped)
  | { code: "external_key_resync"; rows: TargetRef[]; rows_total: number }                           // deletion_preview, delete, and the detail of a deletion item closed on expiry: the affected rows have external keys,
                                                                                                     // and after physical erasure saveslot does not remember the key, so when a connector syncs the same record again it reappears as a new row. rows has at most 50 rows
  | { code: "single_field_external_key"; table: TableName }                                          // schema_draft: the external key has only one field, so IDs may collide when several source systems write this table
  | { code: "sql_rewritten"; from: string; to: string; line?: number }                               // sql: an expression the caller wrote was read as another form (11-restricted-sql "Time"), one each.
                                                                                                     // from is that expression in the caller's original text (not the whole statement), to the form it was read as (with the instants computed and the time zone used), line its line number in the original text
  | { code: "period_not_applied"; table: TableName }                                                // lookup: this table has no occurrence-time field or interval (a timeless table, a derived table), so period was not applied
  | { code: "group_by_unavailable"; table: TableName; field?: FieldName }                             // lookup: this table cannot be grouped by period (not an event table, or its occurrence-time field is a zoned_datetime and this version has no saveslot_date), so only the summary is given
  | { code: "group_key_free_text"; table: TableName }                                                // schema_draft: the group key of a derived table comes from a free-text field and is cleared along with the group on deletion
  | { code: "job_items_appended"; op: number; job: JobId }                                           // @later
  // saving an Artifact (section 10; path is a JSON pointer into the Spec)
  | { code: "query_empty"; path: string }                                                            // a query returns 0 rows in the trial run
  | { code: "scalar_missing"; path: string }                                                         // the value of a scalar binding is null in the trial run
  | { code: "query_unused"; path: string }                                                           // a query is not referred to by any block
  | { code: "derived_candidate"; path: string; table?: TableName }                                   // an aggregate in a query has the same rule as an existing derived table, or recurs in other Artifacts that reference the same slot
  | { code: "insight_literal_number"; path: string };                                                // a number appears in the body of an insight outside {{…}}

/** Hints about this call, at most 3. Each kind is computed only within the caller's visible range: a slot outside the visible range does not appear in any hint. */
type Notice =
  | { code: "pending_items"; slot: SlotName; count: number; oldest_opened_at: Instant }       // open items in the slots this call involves: the count and the instant the earliest one arose. One per slot; a slot whose count is 0 is not given;
                                                                                                     // ordered by oldest_opened_at from earliest to latest, ties by slot name, the first 3. The result of pending does not carry it (it is itself listing items)
  | { code: "schema_updated"; slot: SlotName; from: Sv; to: Sv; changed: string[] }                  // the sv this connection last read is behind. changed: the targets of every switch between from and to,
                                                                                                     // compatible ones included, written as "table" or "table.field", using current names (a dropped one uses its name before the drop); changes to the slot itself
                                                                                                     // (rename, time zone change) are written as the slot's current name. Deduplicated and sorted by name
  | { code: "migration_progress"; slot: SlotName; target_sv: Sv; done: number; total: number; item?: ItemId }  // @later: not given in the first version; a caller learns a migration is open from draft_outdated (migrating) and the migration in catalog and the item's detail
  | { code: "deletion_overdue"; slot: SlotName; item: ItemId }                                       // a per-source deletion that is due has not yet been physically erased (a whole-slot deletion: overdue of slots.deletion_status)
  | { code: "job_failed"; slot: SlotName; job: JobId };                                              // @later
```

---

## 8. Administrative operations

Except for `policy.get`, only given to user sessions; not exposed through MCP.

### 8.1 `connections.*`

```ts
type Scope = "saveslot.read" | "saveslot.write" | "saveslot.schema" | "saveslot.delete" | "saveslot.artifact";

interface ConnectionsIssueParams {
  /** Recommended form: "device · agent". Unique within a tenant, connections and members compared together; a duplicate reports invalid_argument (duplicate_name, param: "name"); compared code point by code point on the stored string, without case folding; the name of one that is revoked or disabled is still occupied (in the history one name refers to only one principal). */
  name: string;
  /** Must include saveslot.read. Default ["saveslot.read", "saveslot.write", "saveslot.schema"]: can read and write and can create slots, cannot delete; `saveslot.delete` and `saveslot.artifact` must always be given explicitly.
   *  When an OAuth authorization request has no requested scope, all five are offered, all preselected (04-contract section 12). */
  scopes?: Scope[];
  /** Slot scope: an array of slot names or slot_ids. Not given = all (including ones created later). When given: each must exist (otherwise not_found / slot), and it must not be an empty array (invalid_argument / empty_slots).
   *  It can be changed after issuing by connections.update. */
  slots?: SlotName[];
}

interface Connection {
  id: ConnectionId; name: string; scopes: Scope[];
  slots?: Array<{ slot: SlotName; slot_id: SlotId }>;   // slot scope; not given = all. Given but an empty array = the slots in the scope have all been removed, or a range put back by a restore is empty (09 §5.3), and no slot is visible (not all slots)
  via: "token" | "oauth";        // a local token / static token, or one OAuth authorization
  client?: string;               // the client identifier when via: oauth
  member?: { id: string; label: UntrustedText };   // the member that issued it; not given for one the tenant's own user issued. Only for a person with management permission
  issued_via?: "recent_login";   // issued by a console session soon after the person signed in, without a confirmation (13-web-viewer/08-reverification §2.1); given by connections.list, server mode only
  created_at: Instant;
  /** The most recent use: the later of the recorded instant of the last operation it appended to the log and the instant of its last read record; worked out at query time, nothing is written on the authentication path.
   *  Only writes and reads count, not failed requests or calls that read no data, such as MCP's tools/list. Every operation it appended counts, whatever its events' types, except its own revocation; the reads made for an Artifact (its evaluation and the trial run at save time, 12-artifacts/03-evaluation) are read records and count. The self-check of saveslot connect (06-cli) does not count: it is made before any host uses the connection.
   *  activity does not count; see last_activity_at. In local mode only the read records already flushed count: it can lag the last read by up to one flush interval (02-architecture "Durability of read_log").
   *  Only read records still kept count: executing a whole slot's deletion removes the slot's read records, and an import starts with none, so the value can go back or no longer be given. Not given when there is no such operation and no such read record, which does not mean that the connection was never used. Given by connections.list, to revoked and disabled ones too (their last use before that). */
  last_used_at?: Instant;
  last_activity_at?: Instant;    // the moment it last called activity; not given when it never has (data model "Read records")
  /** Consistent with Actor.state: given when revoked (revoked) or disabled because of an import (disabled); not given when valid. */
  state?: "revoked" | "disabled";
  revoked_at?: Instant;
}

interface ConnectionsIssueResult extends Connection {
  /** Returned only this once; saveslot stores only its hash. */
  token: string;
}

interface ConnectionsListParams { include_revoked?: boolean; limit?: number; cursor?: Cursor }   // include_revoked: true lists both revoked and disabled ones; by default neither is listed
interface ConnectionsListResult extends PageResult { connections: Connection[] }

/** One item per call: name or slots. Giving both reports invalid_argument / mutually_exclusive; giving neither reports invalid_argument / missing. */
type ConnectionsUpdateParams =
  | { id: ConnectionId; name: string }   // rename. A revoked or disabled connection can also be renamed (the uniqueness check still applies); renaming to the current name records no event and returns the current result
  | { id: ConnectionId; slots: SlotName[] | "all" };
    // change the slot range: "all" = all (including ones created later); an array is validated as in ConnectionsIssueParams.slots (exists and visible, deduplicated, not empty).
    // The scope does not change.
    // Order of judgement: the connection does not exist → not_found; revoked or disabled → invalid_argument / connection_inactive (param: "id");
    //   an empty array → invalid_argument / empty_slots; a slot in the list that does not exist or is not visible → not_found / slot;
    //   the same as the current range → no event is recorded and the current result is returned.
    // "The same": first remove the removed slots from the stored range, then compare with the new list after sorting by ID ascending and deduplicating; both being all also counts as the same.
    //   A slot in the grace period of its deletion is still in the stored range, though connections.list does not list it: a list without it takes it out, and it does not come back with a cancellation.
    // Takes effect from this connection's next request (04-contract section 12).
interface ConnectionsRevokeParams { id: ConnectionId }
type ConnectionsUpdateResult = Connection;
type ConnectionsRevokeResult = Connection;                             // state is revoked and revoked_at is filled in; revoking again returns the same result
```

Example:

```json
{ "name": "MacBook · Claude Code" }
```
```json
{ "id": "ci_01A…", "name": "MacBook · Claude Code", "scopes": ["saveslot.read", "saveslot.write"], "via": "token",
  "created_at": "2026-11-10T12:20:00+08:00", "token": "slt_…" }
```

```ts
// tenants.list (04-contract section 17)
interface TenantsListResult {
  tenants: Array<{ tenant: string; own: boolean; name?: UntrustedText; user_name?: UntrustedText }>;   // own: whether it is the caller's own tenant; user_name: the name the caller filled in for themselves (§1.6), on their own one only
}
// tenants.rename
interface TenantsRenameParams { name?: string | null; user_name?: string | null }   // at least one; null clears it; one not given is left alone
interface TenantsRenameResult { tenant: string; name?: UntrustedText; user_name?: UntrustedText }

// Invitations (architecture §9 "Inviting and confirming"): what listing, sending and confirming have in common for every kind; what is given is added by the kind
type InvitationId = string;   // in_ and 16 random characters
interface InvitationBase {
  id: InvitationId;
  status: "waiting" | "accepted" | "stalled" | "expired" | "used" | "withdrawn";   // stalled: the confirmation stopped half way. Listing leaves out used and withdrawn
  created_at: Instant; expires_at: Instant;
  account?: UntrustedText;      // the account name of the person who accepted, at that time: given when accepted or stalled
  acceptance?: string;          // the same; carried back unchanged by the confirmation. Not given for one that cannot be confirmed now (such as when the Artifact cannot be shared now)
  code?: string;                // the same; the short code to tell the person by, 6 characters, the one the page for accepting shows
}
```

### 8.2 `policy.get` / `policy.set`

```ts
interface PolicyGetParams { slot: SlotName }

interface SlotPolicy {
  slot: SlotName;
  policy_version: number;        // the policy version: increased by 1 on each change (the same name as in the event format)
  /** The rule for the value in effect during a conflict. The first version has only keep_current. */
  effective_value_rule: "keep_current" | "by_rank" /* @later */;
  /** The rank table of source levels. The first version only records it and does not use it. */
  rank: { user_stated: number; agent_inferred: number; miss: number };
  /** Which schema changes take effect directly without confirmation, in the order 09 §5.4 lists them, none twice. The default policy has all eight on; a slot's policy is the full text of its current one in the log (written when the slot is created, changed by a user session with policy.set), and for a slot whose policy has no restructure_unused, this kind of change needs confirmation. */
  auto_apply: Array<"add_table" | "add_derived_table" | "add_optional_field" | "description"
                    | "rename_unused" | "loosen_constraint" | "duplicate_keys" | "restructure_unused">;
  /** Whether a connection undoing or revoking values another principal wrote needs a user session to let it through (contract §6). Default apply: the same as without the key, anyone with the scope can confirm.
   *  user_confirms: a connection's undo or revoke, and take_candidate, take_previous and revoke on a flagged item with the same effect, that would remove values another principal wrote and still in effect
   *  are let through only by a user session. An ordinary update / correct changing another's value is not covered; neither is a connection's own privacy deletion (to prevent that, do not give it saveslot.delete). */
  undo_revoke_others: "apply" | "user_confirms";
  /** Tables / fields additionally counted as high-impact. @later */
  high_impact?: Array<{ table: TableName; fields?: FieldName[] }>;
  /** Decisions accepted only from a user session, by item type and decision: this version takes only a schema_change item's confirm, which governs those that take something away or change it (contract §6), set with policy.set. Not given when empty. */
  user_session_only?: [{ type: "schema_change"; decision: "confirm" }];
  set_by: Actor; set_at: Instant; seq: Seq;
}

/** Changes auto_apply and undo_revoke_others (contract §17 policy.set): both keys optional, at least one given (neither reports invalid_argument (missing));
 *  a key given is that key's whole new value, not a delta; a key not given stays as in the current policy. Another policy key reports not_in_this_version. */
interface PolicySetParams {
  slot: SlotName;               // by name only
  auto_apply?: SlotPolicy["auto_apply"];
  undo_revoke_others?: SlotPolicy["undo_revoke_others"];
  user_session_only?: [] | [{ type: "schema_change"; decision: "confirm" }];
}
// Result: SlotPolicy (the current policy after the change; the current one when the set is the same)
```

### 8.3 `reads.list`

```ts
interface ReadsListParams extends PageParams {
  connection?: ConnectionId | string;   // ID or name
  /** slot: the reads of anything in it, those of several slots included; not a pending or sources list confined to no slot made before 0.7.0, which did not record its slots.
   *  table: the reads of its data, by any name it has or had, dropped since included (contract section 17). */
  slot?: SlotName; table?: TableName;
  of_task?: string;                     // filter: list only reads that carry this task identifier. On HTTP it is a query parameter of the same name; it is not CommonParams.task
  since?: Instant; until?: Instant;    // [since, until)
  origin_artifact?: ArtifactId;         // filter: only reads whose read origin is this Artifact (section 10)
  /** The latest reads of each reader, in one call: of the reads the other filters keep, each connection's latest per_connection,
   *  and the user session's own latest per_connection as one more reader; all of them newest first, as without it. An integer from 1 to 50;
   *  outside that reports invalid_argument (malformed, param: "per_connection"). Not paged: given with cursor or limit it reports
   *  invalid_argument (mutually_exclusive, param: "cursor" or "limit"); the result has no next_cursor, and total is the number of reads it gives.
   *  The readers are the tenant's registered principals: each connection (a disabled one included), the user session, and system as one more
   *  should it have reads; a read whose actor is no principal is not among them. One call gives at most per_connection × the number of readers
   *  reads, each with at most 50 rows listed. An integer from 1 to 50 is never malformed on a service that has this parameter: such an integer
   *  refused with invalid_argument (malformed, param: "per_connection") means the service predates it. */
  per_connection?: number;
}

interface ReadsListResult extends PageResult {
  /** The instant up to which read records are kept. */
  covered_since: Instant;
  reads: Array<{
    read: ReadId; at: Instant; actor: Actor; task?: string;
    operation: "query" | "sql" | "history" | "sources" | "catalog" | "pending" | "deletion_preview";
    selfcheck?: true;            // the self-check when a connection is issued
    /** Given only when this read falls on one slot. */
    slot?: SlotName; sv?: Sv; table?: TableName;
    /** Here and in rows and coarse: the table beside it was dropped since, and is given by the last name it had; this is its ID, as another table may have that name. */
    dropped_table?: TableId;
    /** The rows and versions read. Only versions are given, not values. At most 50 entries, with the total given separately. */
    rows?: Array<{ target: TargetRef; seq: Seq; dropped_table?: TableId }>;
    rows_total?: number;
    /** Tables where too many rows were read and the record was changed to a table-level record (data-model "Read records"): only the table and the position of the state seen by this read, with no per-row versions. */
    coarse?: Array<{ table: TableName; pos: Seq; dropped_table?: TableId }>;
    valid?: { at?: BizTime; during?: [BizTime, BizTime | null] };   // the valid time asked about
    source?: SourceId;           // what was read is the original text of source data
    /** A linked table read: the rows fetched from its provider (the table in coarse, the range in valid; no row versions, no target). */
    fetched_rows?: number;
    origin?: ReadOrigin;         // read origin: filled in by the server, cannot be filled in by the caller (10.4)
  }>;
}
```

### 8.4 `log.verify` / `log.reconcile` / `export` / `import`

```ts
interface LogVerifyParams {
  covered?: boolean;             // true: `covered` lists the periods, with their values
}

interface LogVerifyResult {
  events: number;
  chain: { intact: true } | { intact: false; broken_at: number /* the seq of the event */ };
  checksum_mismatch: Array<{ seq: number; path: string }>;   // the position of the content block; no content
  /** Events whose extracted index columns do not match the event header and the target block; not counted as a broken chain, and can be repaired by recomputing from the event header and the target block. Only positions are given. */
  index_mismatch: Array<{ seq: number }>;
  removed: number;                                            // the number of content blocks already removed by deletion
  /** Gaps in seq left by a restore; not counted as a break. */
  gaps: Array<{ after: number; before: number; restore: number /* the seq of the restore event */ }>;
  /** Blocks in item entries that deletions carried out before 0.5.0 left behind (decision record residue-in-item-entries-from-carried-out-deletions.md), not problems:
   *  owed: the original they copy was cleared, deletion being the one whose execution cleared it; this version cannot tell those that cannot be cleared, so it reports them here too, an upper bound on what a later clearing clears;
   *  inconsistent: the log cannot tell, reported only, never cleared. Positions only, never content. In server mode, per tenant. */
  left_in_entries?:     // given from 0.5.1; earlier services do not have it
    | { failed: true }    // could not be worked out; the rest of the result stands
    | {
        owed: Array<{ seq: number; path: string; item: ItemId; deletion?: ItemId }>;
        inconsistent: Array<{ seq: number; path: string; item: ItemId }>;
      };
  /** Copies of a value that deletions carried out left behind: a block that has a value of a field of a row a write gave, where a write of that field on that row
   *  was cleared by a deletion carried out and no write still there on the row states that value. Not problems, but the content is still in the log and goes into exports and backups.
   *  copy: carried, a write that took the value over from another; results and restated, those blocks of an earlier deletion or cancellation, and the restated of a values.resettled that copied one (09-event-format §5.14); entries, an item's entry one of those gave.
   *  left: those the log shows to be so; untold: the same, but the field's type, dimension, unit or precision changed between the copy and a write still there, whose value cannot be compared with it.
   *  Not counted: what a pending deletion lists. A proposed/<k> entry may be in left_in_entries too. Positions only, never content. In server mode, per tenant. */
  left_values?:         // given from 0.7.0; earlier services do not have it
    | { failed: true }    // could not be worked out; the rest of the result stands
    | {
        left: Array<{ seq: number; path: string; copy: "carried" | "results" | "restated" | "entries" }>;
        untold: Array<{ seq: number; path: string; copy: "carried" | "results" | "restated" | "entries" }>;
      };
  /** Blocks that deletions carried out by earlier versions had to clear and did not (03-deletion "Clearing what earlier versions left"). Not problems of the log, but the content is still in it and goes into exports and backups; values.repair (8.12) clears them.
   *  kind: group_key, the group key of a derived table, the text itself; decision, the confirmation of a decided item, and summary, that of a cancelled deletion, are hashes, from which something short can be found by trying. deletion: the one that left it; of a summary, the first one carried out after it. Positions only, never content. In server mode, per tenant.
   *  kept: the summaries not cleared, not given when there are none. why: row_deletable, once it is cleared nothing could be deleted any more from a row it opened an item on; values.repair clears it once a deletion was carried out on that row; untold, it cannot be told whether it covers deleted content; if it does, something short can be found from it by trying, and it still goes into exports and backups; it is never cleared, as clearing a wrong one cannot be undone. */
  left_blocks?:         // given from 0.7.4; earlier services do not have it
    | { failed: true }    // could not be worked out; the rest of the result stands
    | {
        left: Array<{ seq: number; path: string; kind: "group_key" | "decision" | "summary"; deletion: ItemId }>;
        kept?: Array<{ seq: number; path: string; why: "row_deletable" | "untold"; deletion: ItemId }>;
      };
  /** Values that read as something other than what the log gives, left by an older version; not a problem of the log. IDs and names only, never a value. values.repair (8.12) shows the values and puts them right.
   *  Base rows: those a cancelled deletion touched whose table a schema switch rebuilt while that deletion was pending. Derived groups: those of every stored derived table, against its rule on the current base data; a group worked out from a wrong base row agrees with it and is not listed. */
  values?:              // given from 0.7.0; earlier services do not have it
    | { failed: true }    // could not be worked out; the rest of the result stands
    | {
        wrong: Array<{    // at most 100
          slot: SlotName; table: TableName;
          row?: RowId; entity?: EntityId; partition?: string;   // one of the three; none for a derived group never registered
          fields?: FieldName[];   // not given when a whole derived row is there too many or missing
          blocked?: "pending_deletion" | "not_convertible";     // values.repair leaves it as it is (contract section 17)
        }>;
        wrong_total: number;
        unchecked?: Array<{ slot: SlotName; table: TableName }>;   // the stored derived tables whose rule fails on the data as it is; given when there are any
      };
  /** State tables only: periods where a deletion let a choice made in a conflict (take_candidate, take_previous) stand over another write, as they read now. The deletion listed them in its preview (now_overridden).
   *  None is wrong by itself: a person says which value is right. A deletion that was cancelled gives none, nor does a period written again since.
   *  The write covered was made before the choice, is still there and in effect, and says another value. Days something was said about since the choice are left out. A revoke the choice covers is not listed: the preview has it.
   *  The days given are ones a write that is still there states, never one that only what was deleted stated: a period may be longer for that than the days covered, and is then not certain. */
  covered?:             // given from 0.7.3; earlier services do not have it
    | { failed: true }    // could not be worked out; the rest of the result stands
    | {
        certain: number;            // how many are certain (below)
        total?: number;             // those that are not counted too; only with covered: true
        periods?: Array<{ // only with covered: true, at most 100, those certain first
          slot: SlotName; table: TableName; entity: EntityId; field: FieldName;
          sv: number; ver: string;        // the slot's schema version and the entity's ver now, for writing the value again
          valid: Interval;
          deletion: ItemId;
          now: Value | null;              // what reads there now
          covered: { seq: number; at: Instant; value: Value | null };   // the write covered: its operation, its time and its value
          /** true: on the whole period the write covered read before the deletion, and the choice right after it. false: that cannot be shown, as once the deletion is carried out, where the store has not the content of what it deletes (after an import), or for a part of the period only. The choice may have given some of these days, or all of them, before the deletion. */
          certain: boolean;
          converted_since?: true;         // the field's type, dimension, unit or precision changed after the write: its value is given as written
        }>;
      };
}

interface LogReconcileResult {
  compared_to: number;           // the event seq compared up to
  /** Logical tables: all tables marked "replay comparison: yes" in architecture §8. mismatched is the number of rows with at least one inconsistency: state tables count by entity; a table that gives no row also counts by rows. */
  tables: Array<{ name: string; rows: number; mismatched: number }>;
  /**
   * The positions of inconsistencies: IDs only, values are not echoed. Each entry is a deduplicated (table, row, field, kind), one entry per place; at most 100 entries.
   * row is a row identifier without content, made only of primary key columns and never assembled from non-key columns: event tables and timeless tables give the row ID; state tables give the entity ID,
   * not the start of the valid interval; tables keyed by table ID (counts) give the table ID; tables whose primary key contains content (external_keys, request_keys and the like)
   * do not give row, only table and kind.
   */
  mismatches: Array<{ table: string; row?: string; field?: string; kind: "missing" | "extra" | "different" }>;
  /** The number of entries after deduplication, counted before truncating to 100. It counts by position while mismatched counts by row; the two differ in basis on purpose. */
  mismatches_total: number;
  /** The users and connections that wrote events and are still not registered at the end of the log (09-event-format §5.3 "The actor was registered"), by number of events, the most first, at most 100; not given when there are none. */
  unregistered_actors?: Array<{ principal: string; events: number }>;
  unregistered_actors_total?: number;   // how many there are; not given when there are none
  /** The groups of derived tables the replay went past (09-event-format §5.7 "`apply`"), in the order of the log, each once, at most 100; IDs only; not given when there are none. switch: the seq of the schema change that may have left the derived table behind; seq: that of the deletion's confirmation at which the group was gone past; reason: always cannot_tell, the log does not tell whether the schema change left this group behind. The replayed data has no row for the group; the data the log is of may still have one. values.repair puts the table right. */
  derived_groups_passed?: Array<{ table: string; partition: string; switch: number; seq: number; reason: "cannot_tell" }>;
  derived_groups_passed_total?: number;   // how many there are; not given when there are none
}

/** Import into an empty tenant. Given only to user sessions. The input is the byte stream of the export file (one file, or several segments cut by resuming with after, joined in order); there are no other parameters. */
interface ImportResult {
  tenant_id: string; previous_tenant_id: string;
  events: number;                 // the number of events imported
  seq: number;                    // the seq of tenant.imported
  restore_count: number;
  principals_disabled: number;
  slots: number;                  // the slots there are for callers: one frozen by a pending whole-slot deletion is not counted
  removed: number;                // the number of content blocks that were already "removed" at import
  pending_deletions: { executed: number; carried: number };   // those for which a tombstone was added; those still waiting to be executed, whole-slot deletions included
  exported_at: string;
  not_imported: Array<"read_log" | "credentials" | "external_files" | "artifacts">;   // artifacts: Artifacts are in application-layer storage, not in the export (04-contract section 17)
  /** The users and connections that wrote events and are still not registered at the end of the log (09-event-format §5.3 "The actor was registered"), by number of events, the most first, at most 100; not given when there are none. */
  unregistered_actors?: Array<{ principal: string; events: number }>;
  unregistered_actors_total?: number;   // how many there are; not given when there are none
  /** The groups of derived tables the replay went past (09-event-format §5.7 "`apply`"), in the order of the log, each once, at most 100; IDs only; not given when there are none. switch: the seq of the schema change that may have left the derived table behind; seq: that of the deletion's confirmation at which the group was gone past; reason: always cannot_tell, the log does not tell whether the schema change left this group behind. The replayed data has no row for the group; the data the log is of may still have one. values.repair puts the table right. */
  derived_groups_passed?: Array<{ table: string; partition: string; switch: number; seq: number; reason: "cannot_tell" }>;
  derived_groups_passed_total?: number;   // how many there are; not given when there are none
}

interface ExportParams {
  after_seq?: number;                  // resume after a given event
  include_pending_deletion?: boolean;  // default false: content awaiting deletion during the grace period is replaced by a placeholder
}

/** NDJSON. The first line is the manifest, then one event per line. The shapes of the manifest and the event lines follow the event format specification (09-event-format.md section 8). */
interface ExportHeader {
  saveslot_export: 1 | 2;              // the version of the export file format: 2 for a file with slot_deletions
  tenant_id: string;
  event_format: number;                // the lowest event format version covering every event in this file, at least 4 with an event of a whole-slot deletion (09-event-format §1.7, §8)
  restore_count: number;
  after?: number;                      // resuming: this file contains only events whose seq is greater than it
  upto: number;                        // the seq of the last event in this file
  upto_hash: string;                   // the hash of the header of event number upto, written the same way as prev_hash
  events: number;                      // the number of events in this file
  exported_at: string;                 // UTC, millisecond precision (the instant notation of the event format)
  pending_deletions: "placeholder" | "included";
  slot_deletions?: ExportSlotDeletion[]; // only when there are slots deleted whole, ascending by confirmed
}

interface ExportSlotDeletion {
  deletion: string;
  slot_id: string;
  state: "executed" | "pending";       // pending: written as placeholders in this file
  confirmed: number;                   // the seq of its confirmation event
  executed?: number;                   // the seq of its tombstone; only when state is executed
  covers_upto: number;                 // the confirmation's target.upto
}
```

---

### 8.5 `log.end`

Given only to user sessions; no parameters. The end of the log: the `seq` and recorded time of the latest event; `recorded_at` has the same format as the other recorded times in the contract. `saveslot status` uses it to compare against the local clock (architecture §8: warn when the local clock is more than 5 minutes behind the end of the log).

```ts
/** null when the log has no event at all. */
type LogEndResult = { seq: Seq; recorded_at: Instant } | null;
```

### 8.6 `slots.remove`

Given only to user sessions. Removes an empty slot ([`04-contract.md`](04-contract.md) section 17).

```ts
interface SlotsRemoveParams {
  /** Accepts only slot_id: a name can be reused, and resending a removal by name would delete a newly created slot of the same name. A name given reports invalid_argument (param: "slot_id"). */
  slot_id: SlotId;
}

/** The state at the time of removal; removing an already removed slot again returns the same result (no event is recorded). */
interface SlotsRemoveResult {
  slot_id: SlotId;
  name: SlotName;     // the name at the time of removal
  sv: Sv;             // the current version at the time of removal
  removed_at: Instant;
  /** The Artifacts that reference this slot: they are kept, and their health state becomes source_removed (12-artifacts/04-lifecycle §3). Absent when there are none. */
  affected_artifacts?: Array<{ id: ArtifactId; title: UntrustedText }>;
}
```

Example:

```json
{ "slot_id": "sl_4KTZ8M2Q9VHB3XCD" }
```
```json
{ "slot_id": "sl_4KTZ8M2Q9VHB3XCD", "name": "spare", "sv": 1, "removed_at": "2026-11-19T10:00:00Z" }
```

### 8.7 `channels.list` / `channels.tables`

Callable by a credential with `saveslot.read` whose range is all slots ([`04-contract.md`](04-contract.md) section 17). The channels of linked tables, both asked of the provider (02-architecture "The provider of linked tables"); they manage and read no data. Every text the provider gives is `UntrustedText`.

```ts
/** channels.list takes no parameters. */
interface ChannelsListParams {}

interface ChannelsListResult {
  channels: Array<{
    channel: string;               // the channel's ID, for channels.tables
    name: UntrustedText;
    connected: boolean;
    last_sync?: Instant;           // connected: the last sync
    failing?: boolean;             // connected: the last sync failed
    connect_at?: UntrustedText;    // not connected: where to connect it (the user opens it in a browser)
    tables: TableName[];           // the tables it can give
  }>;
}

interface ChannelsTablesParams {
  channel: string;                 // one that does not exist reports not_found (channel)
}

interface ChannelsTablesResult {
  channel: string;
  tables: Array<{
    table: TableName;
    target: string;                // link.target when adding it as a linked table
    /** The link ready made: a draft's table copies it as its link ({name, kind: "linked", description, link}). */
    link: { provider: string; target: string };
    fields: Array<{ name: FieldName; type: FieldType; description: UntrustedText; aliases?: UntrustedText[]; unit?: string; scale?: number; values?: string[] }>;
    time: { type: "event"; field: FieldName } | { type: "none" };
    structure_version: string;
    default_window_hours?: number;
    /** The linked tables of this tenant that already point to it, in the slots the credential sees; an empty array when none. */
    registered: Array<{
      slot: SlotName;
      table: TableName;
      structure_version: string;   // the structure version registered
      newer?: true;                // the provider's structure is newer than the one registered: write "refresh": true in its link in a draft to take it
    }>;
  }>;
}
```

Example:

```json
{ "channels": [{ "channel": "ch_watch", "name": "Watch", "connected": true, "last_sync": "2026-12-07T04:00:00Z", "tables": ["sleep"] }] }
```

### 8.8 `slots.cancel_deletion`

Given only to user sessions. Cancels a whole-slot deletion within its grace period ([`04-contract.md`](04-contract.md) section 17; data-model "Deleting a whole slot").

```ts
interface SlotsCancelDeletionParams {
  /** The deletion ID: deletion.id of the delete receipt, or the deletion carried by name_pending_deletion when creating a slot of the same name.
   *  By deletion ID, not by slot: after a cancellation the same slot may be confirmed for deletion again, and a cancellation by slot sent again would cancel the later one. */
  deletion: ItemId;
}

/** How it is after the cancellation; cancelling one already cancelled returns the same result (no event recorded), or item_closed (cancelled) when the log does not have the cancellation. */
interface SlotsCancelDeletionResult {
  deletion: ItemId;
  seq: Seq;                     // the operation number of the cancellation event
  /** The slot's current name: a repeated cancellation returns the first result, with the slot's current name. Not given once the slot has later been executed (confirmed again and executed after the cancellation); a resent request gets the same. */
  slot: { slot_id: SlotId; name?: SlotName };
  /** The items restored to open (those closed at confirmation). At most 50, with the total. */
  items_restored: Array<{ item: ItemId; type: ItemType }>;
  items_restored_total: number;
  cancelled_at: Instant;
}
```

Example:

```json
{ "deletion": "pi_8VQ3…" }
```
```json
{ "deletion": "pi_8VQ3…", "seq": 1290, "slot": { "slot_id": "sl_4KTZ8M2Q9VHB3XCD", "name": "ledger" },
  "items_restored": [{ "item": "pi_7Q2W…", "type": "conflict" }], "items_restored_total": 1,
  "cancelled_at": "2026-12-02T08:00:00+08:00" }
```

### 8.9 `slots.deletion_status`

Given only to user sessions; not in MCP. A connection instance gets the same `not_found` (`item`) as for an ID that does not exist, whatever the ID; over HTTP the kind is looked up first and the credential is then checked by kind. Queries a whole-slot deletion by deletion ID ([`04-contract.md`](04-contract.md) section 17); it can still be queried after execution and after cancellation. Over HTTP it shares `GET /v1/deletions/{id}` with the status of a privacy deletion, dispatched by kind, so the result carries `kind: "slot"`.

```ts
interface SlotsDeletionStatusParams {
  deletion: ItemId;             // as in SlotsCancelDeletionParams
}

interface SlotsDeletionStatusResult {
  kind: "slot";
  deletion: ItemId;
  slot_id: SlotId;
  /** Given only before execution: after execution the slot's name has been cleared with the deletion. */
  name?: SlotName;
  state: "pending" | "cancelled" | "executed";
  /** Not given when the log does not have the confirmation: only for a cancelled deletion, after an older backup was restored (04-contract section 17). */
  confirmed_at?: Instant;
  expires_at: Instant;          // for an immediate deletion, the instant of confirmation
  cancelled_at?: Instant;       // when cancelled, and the log has the cancellation
  executed_at?: Instant;        // when executed: the recording instant of the tombstone
  /** Past its expiry and not yet executed (for example dropping the tables keeps failing to get its lock). */
  overdue?: true;
  /** The status and time at each place, the same shape as in the delete receipt. */
  states: DeletionState[];
}
```

Example:

```json
{ "deletion": "pi_8VQ3…" }
```
```json
{ "kind": "slot", "deletion": "pi_8VQ3…", "slot_id": "sl_4KTZ8M2Q9VHB3XCD", "state": "executed",
  "confirmed_at": "2026-12-01T10:00:00+08:00", "expires_at": "2026-12-08T10:00:00+08:00",
  "executed_at": "2026-12-08T10:00:04+08:00",
  "states": [
    { "place": "store", "state": "physically_deleted", "since": "2026-12-08T10:00:04+08:00" },
    { "place": "backups", "state": "retained", "since": "2026-12-01T10:00:00+08:00", "managed": false }
  ] }
```

### 8.10 `slots.list_deletions`

Given only to user sessions; not in MCP; a connection instance gets `insufficient_scope`. Lists the tenant's whole-slot deletions ([`04-contract.md`](04-contract.md) section 17), including those the user holds no receipt for.

```ts
interface SlotsListDeletionsParams {
  kind: "slot";   // required; this version takes only slot (privacy deletions are items, listed by pending), HTTP GET /v1/deletions?kind=slot
  state?: "pending" | "cancelled" | "executed";   // not given = all
  limit?: number;
  cursor?: Cursor;
}

interface SlotsListDeletionsResult extends PageResult {
  /** Newest confirmation first; those without confirmed_at last, by deletion ID. */
  deletions: Array<{
    deletion: ItemId;
    slot_id: SlotId;
    /** Given while the slot still exists (pending, or cancelled and not executed since); not after execution. */
    name?: SlotName;
    state: "pending" | "cancelled" | "executed";
    confirmed_at?: Instant;     // as in SlotsDeletionStatusResult, and so is cancelled_at
    expires_at: Instant;
    cancelled_at?: Instant;
    executed_at?: Instant;
    overdue?: true;
  }>;
}
```

Example:

```json
{ "kind": "slot", "state": "pending" }
```
```json
{ "total": 1, "deletions": [{ "deletion": "pi_8VQ3…", "slot_id": "sl_4KTZ8M2Q9VHB3XCD", "name": "ledger", "state": "pending",
  "confirmed_at": "2026-12-01T10:00:00+08:00", "expires_at": "2026-12-08T10:00:00+08:00" }] }
```

### 8.11 `deletions.overdue`

Given only to user sessions; not in MCP; a connection instance gets `insufficient_scope`. The deletions overdue for physical erasure, of either kind ([`04-contract.md`](04-contract.md) section 17). Takes no parameters, HTTP `GET /v1/deletions/overdue`; records no read.

```ts
interface DeletionsOverdueResult {
  /** Pending past their due time, the earliest due first; none: an empty array. No slot name. */
  deletions: Array<{
    kind: "privacy" | "slot";
    deletion: ItemId;
    /** When it was due: a privacy deletion's grace period end, a whole slot's `expires_at`. */
    due_at: Instant;
  }>;
}
```

Example:

```json
{ "deletions": [{ "kind": "slot", "deletion": "pi_5M2K…", "due_at": "2026-12-08T10:00:00+08:00" }] }
```

### 8.12 `values.repair`

Given only to user sessions; not in MCP; a connection instance gets `insufficient_scope`. Shows the values that read as something other than what the log gives, and the blocks deletions of earlier versions left; once confirmed, puts the former right and clears the latter ([`04-contract.md`](04-contract.md) section 17). HTTP `POST /v1/values/repair`; records no read.

```ts
interface ValuesRepairParams {
  left?: boolean;               // the blocks deletions of earlier versions left are listed and cleared too; taken from 0.7.4
  confirm?: string;             // as the list came with it; not given: the list, nothing written
}
interface ValuesRepairResult {
  wrong: Array<{                // all of them; with confirm, as they were before being put right
    slot: SlotName; table: TableName;
    row?: RowId; entity?: EntityId;
    partition?: string;         // a derived group registered
    group?: Values;             // a derived group: its key; empty for a whole aggregate
    whole?: "extra" | "missing";   // the derived row should not be there, or is not there
    fields?: FieldName[];       // a row or entity: the fields put right; one not in values reads right now and wrong as of earlier; one in values and not here was not wrong: a required field was made optional, and it shows once the row is put right
    values: Array<{
      field: FieldName;
      valid?: { from: string | null; to: string | null };   // state tables: the stretch, open where null
      before: unknown; after: unknown;                       // null: no value
    }>;                         // empty when blocked
    blocked?: "pending_deletion" | "not_convertible" | "rule_failed";   // listed, not put right (contract section 17)
    rule_of?: TableName;        // rule_failed: the derived table whose rule fails on the data with this put right
  }>;
  unchecked?: Array<{ slot: SlotName; table: TableName; reason?: "took_too_long" }>;   // the stored derived tables whose own values could not be checked, their rule failing on the data, and not because of a row put right here; took_too_long: what they come to with the rows right took too long to work out, and is worked out when they are put right
  left?: Array<{ slot: SlotName; seq: Seq; path: string; kind: "group_key" | "decision" | "summary"; deletion: ItemId }>;   // the blocks deletions of earlier versions left, as left_blocks of log.verify; given only when asked for with left, and when there are any
  confirm?: string;             // without confirm, when there is something to put right or to clear
  repaired?: Array<{ slot: SlotName; op: Seq }>;            // with confirm: the operation of each slot
  cleared?: Array<{ slot: SlotName; deletion: ItemId; op: Seq }>;   // with confirm, when blocks left were cleared: for which deletion, and the operation that carried it out
}
```

Example:

```json
{ "wrong": [{ "slot": "pantry", "table": "stock", "row": "r_01JC8Z…", "fields": ["amount"], "values": [{ "field": "amount", "before": { "value": "5", "unit": "g" }, "after": { "value": "5000", "unit": "g" } }] }], "confirm": "vr_5f0c…" }
```

## 9. Errors

```ts
interface ErrorEnvelope { error: ErrorObject }

interface ErrorObject {
  code: ErrorCode;
  /** One sentence for humans. It is untrusted text (05-surfaces section 5): it may carry content passed in by the caller; programs decide by code and reason and do not parse it. */
  message?: string;
  /** The finer cause. The values are in the table below. */
  reason?: string;
  /** The parameter that went wrong: a JSON-pointer-style path, such as "ops/0/valid_to". */
  param?: string;
  /** Per-entry details of validation errors. For one found only at judgement (`required_in_gap`), only the first rejected op is listed: later ops are no longer judged;
   *  within this op, one entry for each field and each segment. */
  details?: ValidationDetail[];
  /** After how long a retry is possible, in seconds. */
  retry_after?: number;
  /** The other accompanying fields are in the table below. */
  [extra: string]: unknown;
}

interface ValidationDetail {
  op?: number;                   // the index into ops
  table?: TableName; field?: FieldName;
  path?: string;                 // the position in the schema document: "tables/0/fields/2", "tables/1/rule/sql"; in a write, when the value is not the op's own, its position in the request (the key of a premise: "ops/0/premises/1/entity_key/category", where table is that premise's table)
  code: ValidationDetailCode;
  line?: number;                 // the line of the rule SQL
  valid?: Interval;              // required_in_gap: the interval in which the field is missing
  revoked_by?: Seq;              // required_in_gap of a decision: the revoke in effect that left this interval without a value, its number only; not given where no revoke did, nor where an undo of it by this caller would not take effect as it is written (it is refused, or waits for a confirmation: under undo_revoke_others, another principal's revoke waits for the user). Intervals left by different revokes are listed one by one
  // table: write details always give it (this op's table), written the same way as the receipt's slot.table
  allowed_units?: string[]; allowed_values?: string[]; min?: string; max?: string;
  example?: Value;               // type_mismatch: a valid value for this field's type, written as in the set of ops. Unrelated to the value given this time; the correction computed for this value is suggestion, and the two may appear together
  rows?: number; samples?: TargetRef[];   // backfill_required: the number of violating rows and samples (at most 5, positions only, no values; state tables count by entity)
  referenced_by?: string[];      // still_referenced: the dependents. When the draft lists it, its position in the document (written like path); when it does not, the name (table.field, the table name for a derived table)
  reason?: "not_required"        // used only for key_not_applicable on the time.field of an event table: the field it points to is not required
    | "count" | "length" | "empty" | "control"
    | "surrounding_space" | "repeat" | "name"    // alias_invalid: which rule is violated. count: more than 8; length: more than 64 characters (both carry max); empty: empty after normalization; control: contains a line break (including U+2028, U+2029) or a control character; surrounding_space: starts or ends with whitespace; repeat: duplicates an earlier alias of the same object; name: equals a name that is still resolvable in the same scope; when one item violates several, the first in this order is taken
    | "tag" | "tag_repeat";        // for label_invalid as well (07 "Display names"), the first in this order: count (more than 4 languages, with max), tag (not of the form), tag_repeat (the same tag once its case is booked), then of the value length (more than 40 code points, with max), empty (also an object with no entry), control, surrounding_space; repeat: the same as another's in the scope for a reader's language
  /** rule_sql_rejected, nondeterministic_function, unit_inference_failed, migrate_failed, rule_eval_failed: the finer cause, with the same set of values as the reason of sql_rejected. */
  sql_reason?: "syntax" | "not_select" | "function" | "node" | "system_time" | "unknown_name" | "type" | "limit" | "runtime"
    | "timeout";                   // only for an Artifact's query_failed: this query timed out in the trial run
  sql_message?: UntrustedText;     // query_failed of an Artifact only, not given for a timeout or an internal error: what `sql` says of the same SQL when it refuses it; it can quote names of the SQL, shown as untrusted content
  columns?: Array<{ name: string; type: FieldType | "unknown"; unit?: string }>;   // binding_* of an Artifact: the columns the query actually has
  provider_reason?: UntrustedText; // link_refused only: the reason the provider gave, outside text shown as untrusted content; at most 512 code points
  provider_reason_truncated?: true; // link_refused: the provider's reason was longer and is cut
  providers?: string[];          // link_provider_unknown only: the names of the providers the deployment configures, in code point order; its configuration, not outside text
  suggestion?: string;           // a machine-usable correction: such as the replaced SQL fragment; in a write, for a type_mismatch where a zoned_datetime was written as an object {instant, zone?}, the string that should be written (2026-11-12T09:30:00+08:00[Asia/Shanghai]; when no zone is written, the slot's time zone is used)
}

type ErrorCode =
  // domain errors (contract-core)
  | "invalid_argument" | "unknown_table" | "unknown_field" | "not_found" | "revoked"
  | "derived_readonly" | "validation_failed" | "read_first" | "schema_incompatible"
  | "too_large" | "sql_rejected" | "sql_timeout" | "draft_outdated" | "field_unmatched"
  | "confirmation_mismatch" | "item_closed" | "preview_outdated" | "partially_shown"
  | "referenced" | "lease_expired"                         // @later
  // outer errors (contract)
  | "unauthenticated" | "insufficient_scope" | "rate_limited" | "handle_expired"
  | "not_in_this_version" | "unavailable" | "internal"
  | "import_rejected"                                      // the administrative operation import
  | "action_refused"                                      // action blocks (12-artifacts/05-actions §3), on /web only
  | "artifact_outdated"                                   // Artifact operations (section 10): base_rev is not the current revision
  | "reverification_required";                            // a web or console session asks for an operation that needs confirmation (13-web-viewer/08-reverification)

type ValidationDetailCode =
  // write
  | "type_mismatch" | "unit_missing" | "unit_unknown" | "unit_dimension" | "out_of_range"
  | "enum_value" | "required_missing" | "required_in_gap" | "ref_not_found" | "ref_wrong_table"
  | "malformed"                     // the decimal original text does not conform to JSON number syntax (04-contract section 1 "The encoding of values")
  | "binary_payload"                // a text field's value or an evidence segment (path at it) is a file encoded as base64 (04-contract sections 1 and 3)
  | "empty_row"                     // an insert on an event table or a timeless table gave no field a non-empty value: a clearing cannot hold up a row by itself, and this row will not exist (carries op and table)
  // schema compilation
  | "reserved_name" | "duplicate_name" | "description_missing" | "unknown_type"
  | "entity_key_not_required" | "cross_slot_ref"
  | "rule_sql_rejected" | "nondeterministic_function" | "unit_inference_failed"
  | "backfill_required" | "untrusted_marker"
  | "migrate_failed"                // schema compilation: the trial run of migrate failed; write: during a migration, a write carrying the old sv failed to evaluate the conversion expression against the new version (path points to ops/<i>/set/<field>); re-read under the new version and write again
  | "backfill_const_required"       // adding a required field, or changing optional to required: a backfill in constant form must always be given (whether the table has rows is not considered)
  | "backfill_both_forms"           // both the constant form and the expression form of backfill were given
  | "still_referenced"              // the table or field to be dropped is still depended on (ref, rule, entity_key, external_key, time.field, duplicate_keys, together)
  | "name_renamed_away"             // a newly added table or field uses an old name that another item in the same draft renames away: whether it means the old one or the new one is not guessed
  | "external_key_table_kind"       // external_key is declared on a state table or a derived table
  | "external_key_field_type"       // the type of an external key field is not text, enum or integer
  | "external_key_existing_field"   // an external key is added on a table that has been written, and the key field is not a field added by the same draft
  | "external_key_in_together"      // an external key field appears in together
  | "rule_eval_failed"              // the derived refresh triggered by a write failed to evaluate (such as 64-bit integer overflow): the whole write is rejected and produces no event
  | "label_invalid"                 // a display name that breaks the rules of 07 "Display names"; reason says which
  | "alias_invalid"                 // more than 8 aliases or more than 64 characters, empty after normalization, contains a line break or a control character, starts or ends with whitespace, duplicated within the same object, or equal to a name still resolvable in the same scope; reason says which
  | "unknown_reference"             // a field or table pointed to by name in the document does not exist (time.field, entity_key, external_key, together, duplicate_keys, ref.table)
  | "key_not_applicable"            // a key or its value is used on an inapplicable type or table (such as min on a text field, entity_key on a table that is not a state table, a ref.target that does not match the time type of the target table)
  | "out_of_bounds"                 // a value is out of bounds: min greater than max, beyond the range of the type, scale not within 0–12, too many items or too long
  | "duplicate_entry"               // a repeated item in the same list: a repeated enum value, the same field twice in a key list, one field in two together groups
  | "timezone_unknown"              // the slot's time zone is unknown: timezone left out, or not a recognized name
  // linked tables (02-architecture "The provider of linked tables"; data model "Changes to linked tables")
  | "link_target_not_found"         // link.target does not exist, or is not this tenant's (path at tables/<i>/link/target); gone at a read is invalid_argument linked_target_not_found
  | "link_refused"                  // a rule of the provider's own about the submitter refused the target; provider_reason is the reason it gave
  | "link_provider_unknown"         // link.provider names no provider the deployment configures, while it configures one (path at tables/<i>/link/provider); providers lists the names configured. None configured at all, or a registered table's provider gone, is unavailable linked_not_configured
  | "linked_structure"              // what cannot change on a linked table: its time or fields (the fields' descriptions and aliases included), or writing external_key, entity_key, duplicate_keys, together or ref
  // saving an Artifact (section 10; path is a JSON pointer into the Spec. The malformed, out_of_bounds, duplicate_name, unknown_reference and untrusted_marker above are also used)
  | "unknown_key"                   // the Spec has an unknown key
  | "spec_version"                  // an unrecognized spec_version
  | "unknown_block_type"            // an unrecognized block type
  | "args_mismatch"                 // the number of $n in a query differs from that of args
  | "query_failed"                  // in the trial run, restricted SQL rejects the query or it fails while running; carries sql_reason, line, sql_message, suggestion
  | "binding_column_missing"        // a column a block binds is not in the query result; carries columns
  | "binding_type_mismatch"         // the column's type or unit does not fit this binding; carries columns
  | "binding_shape"                 // the shape of the query does not fit this block (such as the trial run of a scalar binding returning several rows)
  | "action_invalid"                // the table, a field or a value of an action block does not meet the requirements; reason: 12-artifacts/05-actions §1, §6
  | "missing_query"                 // the block needs data and has no query (such as a hero given a value)
  | "template_query_not_based_on"   // a {{query.column}} in an insight's body references a query not in based_on
  | "trial_budget_exceeded"         // the time budget of the whole evaluation ran out in the trial run, and some query was not run
  | "patch_test_failed"             // a test of the JSON Patch does not hold; path is "/patch/<n>"
  | "patch_path_missing";           // the path of an operation of the JSON Patch does not exist in the Spec; path is "/patch/<n>"
```

The accompanying fields of each error code:

| `code` | `reason` | Other accompanying fields |
|---|---|---|
| `invalid_argument` | `missing` / `malformed` (including a given `valid_to` that is not later than the start of the interval: also when the start is not given and "now" is used) / `ambiguous_table` / `mode_mismatch` / `mutually_exclusive` / `not_this_target` / `content_deleted` / `undo_target` (the target of `undo` is an insert or a first creation, a candidate or awaiting-confirmation write that never took effect, the operation number of a schema switch or of a `values.repair`, or there is no change that can be undone: only a same-value corroboration was made, all are no-ops, and so on; see data-model "What write n is"; with `dropped_fields` when its changes were all on fields dropped since; with `empty_fields` when an undo, the confirmation of one or `take_previous` would leave required fields without a value) / `event_table_valid_at` / `no_value_now` (a correction without an interval on a state table, where the field has no value at the point "now") / `no_time_table` / `not_state_table` / `state_table` (write: `row` was given on a state table) / `granularity` / `key_field_changed` / `entity_key_shared` (two or more entities with a value hold the `entity_key` given: name one by its ID) / `insert_with_entity_key` / `candidate_required` / `derived_table` (the `changes` of `history` targets a derived table; `query` gave `valid_at` / `valid_during` on a derived table) / `linked_table` (the operation does not apply to a linked table: a write, revoke or `undo` targets one; `history` targets one, which has no history; with `table`) / `linked_structure_changed` (reading a linked table, the provider can no longer serve the structure version recorded at resolve: with `table`, `registered_version` and `current_version`; resolve it again by writing `"refresh": true` in its `link` in a draft; not retryable) / `linked_target_not_found` (reading a linked table, the provider no longer has its `target`: with `table`; not retryable: connect the channel again, re-point with `change_link_target`, or drop the table) / `pending_deletion_source` / `pending_deletion_target` (resolving an item or `undo` on a row / entity affected by a deletion during the grace period; also a write to, or a deletion touching, a row that a pending deletion an earlier version confirmed left otherwise than this version replays it; or confirming a draft whose switch would leave a pending deletion with no way to be cancelled, `param` being `decision` and no `target` given; with `target: TargetRef`, `deletions: ItemId[]` (sorted by operation number), `expires_at: Instant` (the latest expiry among them)) / `cross_slot` (the sources of a preview span slots; a premise points to a table visible in another slot; the ops of a write fall in different slots; the `source_ref` of evidence points to source data visible in another slot. `param` tells which one) / `idempotency_key_reuse` / `index_out_of_range` / `empty_mapping` / `operator_type` / `missing_read_scope` / `empty_slots` (`slots` is an empty array at issuing or when changing the range) / `connection_inactive` (`connections.update` changing the range: the connection is revoked or disabled) / `slot_not_empty` (`slots.remove`: the slot has records under its name, or has an open schema change item) / `migration_in_progress` (`delete`: a whole-slot deletion, with a migration in progress in the slot) / `name_pending_deletion` (creating a slot, or a `rename_slot` draft at submission or confirmation: a slot of the same name is in the grace period of a whole-slot deletion; answered so only to a user session, with `deletion` and `expires_at`, also once the grace period has passed and the deletion is not yet carried out; judged after the request key and before the document is compiled, so ahead of `duplicate_name` and `out_of_bounds`; at confirmation `param` is `decision`, not `id`: what is refused is that decision, and `reject` of the same item still goes) / `duplicate_name` (`connections.issue`, `update`: duplicate connection name; write: two ops in the same request have the same temporary name `as`) / `tenant_not_empty` (the target tenant of the import is not empty) / `too_many_artifacts` (`artifact.create`: the tenant already has 200 Artifacts) / `too_many_shares`, `own_email`, `no_verified_email`, `verified_email_expired`, `already_public`, `share_unavailable`, `share_linked_table` (sharing an Artifact, 12-artifacts/06-sharing and 07-public-links; the last also carries `tables`: `Array<{ name, via? }>`, the names of the linked tables and the derived table each is read through) / `actions_need_agent` (`artifact.update` / `restore` of a web session added or changed an action block) / `queries_need_agent` (`artifact.update` / `restore` from a web session whose result changes the query part, 04-contract §18) / `unknown_block_type` (`artifact.catalog`: a `block_type` not known) / writes by external key: `insert_with_external_key` / `no_external_key` / `duplicate_external_key` / `external_key_in_use` / `external_key_not_transferable` / `external_key_transferred` / `premises_with_external_key` / premises of a write: `premise_self` / `premises_with_revert` / `premises_with_revoke` / `premise_historical_ver` / `premise_duplicate_target` (two premises of the same op resolve to the same target) / `premise_target_pending` (the premise points to a row newly created by this request, and that creation did not take effect at the end of the request; with `as?` and `op`) / `no_change` (`schema_draft`: the draft has no change compared with the slot's current version) / `invitation_withdrawn` / `invitation_used` / `invitation_expired` / `invitation_not_accepted` / `invitee_unavailable` / `invitee_is_owner` / `already_has_access` / `invitation_unfinished` (confirming an invitation, architecture §9 "Inviting and confirming") | `param`; `candidates?: string[]` (the candidate table names of `ambiguous_table`); for `candidate_required`, `candidate_choices: Array<{ index: number; seq: Seq; actor: Actor }>` (the candidates of the item: index, the write it belongs to, the writer); `example?: object` (a complete correct example of that mode or that parameter); `allowed_values?: string[]` (when the parameter takes a limited set of values: the values accepted in the first version); for `duplicate_external_key`, `ops: number[]` (the indexes of the two ops with the same key); for `premise_duplicate_target`, `premises: number[]` (the indexes of the two premises pointing to the same target); for `external_key_in_use`, `deletions?: ItemId[]` (the key is frozen: all the deletions that freeze it) or `holder?: RowId` (the row that holds it and is not revoked); for `external_key_not_transferable` and `external_key_transferred`, `holder: RowId` (the row that holds, or now holds, this key); for `entity_key_shared`, `entities: EntityId[]` (those with a value, by ID ascending); for `slot_not_empty` only because of an open schema change item, `cause: "open_schema_change"` and `item: ItemId` (which item to handle first); with `name_pending_deletion`, `deletion: ItemId` and `expires_at: Instant`; for `invitation_unfinished`, `invitation: InvitationId` (the one stopped half way) |
| `unknown_table` / `unknown_field` | — | `name`, `nearest: string[]` (only visible names, at most 3; an object whose alias equals `name` after the folding comparison of `keymatch@1` has its name first; the rest by edit distance after folding from small to large, ties by the `C` ordering of the name); the `unknown_table` of `history` may also carry `dropped: {seq: Seq}` (a table was dropped under the name given: the operation that dropped it; an `as_of` earlier than it reads the table, see 04-contract `history`) |
| `not_found` | `row` / `entity` / `item` / `source` / `draft` / `connection` / `invitation` / `read` / `slot` / `channel` (`channels.tables`: the provider has no such channel) / `deletion` (`slots.cancel_deletion`, `slots.deletion_status`: there is no such whole-slot deletion; `slots.cancel_deletion` given a per-source deletion ID also carries the extra field `use: "resolve_cancel"`) / `skill` (`skills`: no such skill, or the deployment hides it) / `skill_file` (`skills`: the skill has no such file) / `artifact` / `revision` (an Artifact's revision has been deleted, or the revision number is larger than the current one) / `share` (there is no such share; for `shared.evaluate`, also one withdrawn or not for this account) / `route` (HTTP: no such endpoint) | `deletions?: ItemId[]` (when a row is removed entirely by a deletion during the grace period: all pending deletions that touch its contributions, sorted by operation number; content is not echoed). Rows and source data whose slot is in the grace period of a whole-slot deletion get the same `not_found` as non-existent: no `deletions`, and `unknown` in `sources[]` with no `deletion`; `sources?: Array<{id, state: "unknown" \| "pending_deletion" \| "removed", deletion?}>` |
| `revoked` | — | `target: TargetRef`, `revoked_by: Seq` (restore with `revert: {undo}`) |
| `derived_readonly` | — | `table`, `base_tables: TableName[]` |
| `validation_failed` | `write` / `schema` / `artifact` | `details[]`, `decision?` (`take_candidate` / `confirm`: the values this decision puts into effect fall in an interval without a value and lack a required field, `required_in_gap`; the item stays open), `current_sv?` (the detail codes of `write` include `rule_eval_failed` and `migrate_failed`: during a migration, a write carrying the old `sv` failed to evaluate against the new version, and this write is rejected instead of making the switch fail) |
| `read_first` | `no_read` / `task_mismatch` | `target: "row" \| "item" \| "slot" \| "table"`, `ref?: TargetRef \| ItemId \| SlotName`; for `task_mismatch`, `read_task: string \| null` (the `task` of the read that was found; read under other `task`s more than once, the read of the latest position seen, and of those the least `task` by code point), `task: string \| null` (the `task` of this call); `null` means that read or this call carried no `task` |
| `schema_incompatible` | — | `current_sv`, `changed_fields: Array<{field, change}>` (a `field` of `"*"` means the whole table: this table's structure was changed through `restructure_unused`, or it has been dropped) |
| `too_large` | `evidence_segment` / `request` (the total bytes of evidence in one request) / `ops` (the number of ops in one write) / `evidence_segments` (the number of evidence segments in one request, including `source_ref` segments) / `request_body` (HTTP: the request body exceeds the limit the service can accept) / `admission` / `result_budget` / `premise_entries` / `premise_fan_in` / `import_line` (a line in the export file being imported exceeds 16 MiB) / `schema_document` (`schema_draft`: the document the draft would make is past the result budget by 04-contract's measure, and the slot's document now is not; with `limit_bytes`, `actual_bytes`) / `linked` (what reading a linked table fetched is over the limits: 5,000 rows and 8 MiB a table, 20,000 rows and 16 MiB over one `sql`; with `table`, `limit_rows`, `limit_bytes`, and `derived` when it was read for a derived table computed from it) | `limit_bytes?`, `actual_bytes?` (`evidence_segment`, `request`: bytes); for `ops`, `limit`, `actual` (the number of ops); for `evidence_segments`, `limit`, `actual` (the number of segments); for `admission`, `estimated_rows`, `suggested_batch` (in the first version the whole rule is recomputed, the cost does not vary with the request size, and admission neither rejects nor reports `admission`; it is enabled after estimating by affected partition); for `result_budget`, `narrow_by: string[]`; for `premise_fan_in`, `target: TargetRef`, `count` (how many valid declarations currently point to the target). All these causes occur before anything is recorded; when the receipt of an operation that is already recorded exceeds the budget, no error is reported and it is truncated with `omitted[]` |
| `sql_rejected` | `syntax` (a syntax error, or the text is not well-formed Unicode) / `not_select` / `function` / `node` / `system_time` / `unknown_name` / `type` (type or unit mismatch) / `limit` (a limit exceeded) / `runtime` (an evaluation error, such as 64-bit integer overflow) | `line`, `node` (physical names are not exposed), `use?: "history"` |
| `sql_timeout` | — | `elapsed_ms` |
| `draft_outdated` | `base_version` / `migrating` / `table_written` (at confirmation, the table whose structure the draft changes has been written) / `migrate_failed` (at confirmation, `migrate` failed to evaluate against writes made after the trial run) / `name_taken` (at confirmation, the slot name the draft changes to is already used by another slot) / `backfill_required` (at confirmation, a constraint the draft tightened without giving a `backfill` is violated by values written in the meantime) / `rule_eval_failed` (at confirmation, a derived table the switch is to fill by the new rule fails to evaluate over the current base data) | `current_sv`; for `migrating`, `migration: MigrationStatus`; for `backfill_required`, `details` (the same shape as the `backfill_required` detail of `schema_draft`) |
| `field_unmatched` | — | `fields: Array<{table, id, name}>` |
| `confirmation_mismatch` | `changed` / `restored` | `current?: ItemDetail` (with the new `item_ver`; for an item only: not given when a pending `policy.set` or `connections.update` is carried out, or a share is confirmed, and does not match, nor for `values.repair`). Not a read, takes no part in the fallback (contract section 2) |
| `partially_shown` | — | `target: TargetRef`, `field`, `length`, `shown` |
| `item_closed` | `resolved` / `superseded` / `expired` / `cancelled` | `resolution?` / `superseded?` (the same shape as the item detail); `expired` (the grace period of the `deletion` has passed; also `slots.cancel_deletion` on a whole-slot deletion past its grace period): if already executed, gives `resolution` (the execute branch); if not yet executed, gives `expires_at`; `slots.cancel_deletion` gives only `expires_at`; `cancelled` (`slots.cancel_deletion` only: the deletion is cancelled already, and the log does not have the cancellation its first result would be given from): nothing else; an operation waiting for confirmation: `resolved` (executing, executed, failed or rejected) or `expired` (expired or voided), nothing else |
| `preview_outdated` | — | `preview: DeletionPreviewResult \| SlotDeletionPreviewResult`, without `confirm` and `confirm_expires_at`; these two are beside `preview`, of the new `dc_`. When the deletion would be refused now, there is no new preview and none of the three is given: `preview_refused` instead, the error it would be refused with (`code`, `reason?` and that error's own fields) |
| `unauthenticated` | `missing` / `invalid` / `revoked` / `expired` / `view_expired` (a view credential that has expired or does not verify, 12-artifacts/07-public-links §8) / `account_disabled` (server mode: the account of the tenant owner is disabled) | — |
| `artifact_outdated` | — | `current_rev`, `current_rev_token` (section 10) |
| `action_refused` | `changed` / `not_enabled` / `unavailable` / `date_passed` / `future_date` / `row_appeared` / `row_gone` / `span_changed` | `view` (12-artifacts/05-actions §3) |
| `insufficient_scope` | — | `required_scope: Scope \| "user_session" \| "cli_session" \| "web_session" \| "all_slots"` (`web_session`: only a web session can do it, for the operations of sharing in 12-artifacts/06-sharing §8; also carries `url?: string`, the address of the sharing dialog in the viewer, which a client gives to the person to open in a browser; without `url`, this deployment has no viewer; `cli_session`: only a user session signed in on the command line, when a console session approves an operation waiting for confirmation; `all_slots`: this operation needs a credential whose scope is all slots, as when a credential limited to some slots creates a slot. Reported only for visible targets and does not reveal anything outside the visible range) |
| `reverification_required` | — | `pending` (the ID of the operation recorded, `cf_…`), `expires_at`, `confirm_url` (its confirmation page, server mode); 13-web-viewer/08-reverification §3.4 |
| `rate_limited` | `quota` / `busy` (the same tenant already has a reconcile or an import running, or, in server mode, its uses in flight in this process at their bound, or the waiting long polls of `activity` at one of their bounds) / `min_interval` (`artifact.evaluate` with `if_none_match`: the same caller, Artifact and parameters again within 30 seconds) | `retry_after` |
| `handle_expired` | `expired` / `restored` / `executed` / `derived_changed` (a derived table was refreshed during paging; re-read from the first page) / `deletion_changed` (a deletion was confirmed or cancelled after the first page; re-read from the first page) / `scope_changed` (the caller's visible range changed after the first page: a connection's slot range was widened or narrowed; re-read from the first page) / `format_changed` (the position is of a format before this version: `history`'s `as_of` on a state table gained a key in its positions, and every position gained the caller's range; re-read from the first page, also when the range did not change) / `definition_changed` (reading a linked table, the slot's schema version or the table's definition changed after the fetch: send the same request again, unchanged) | `deletion?: ItemId` (the `dc_` that has already been executed); `current?: ActivityPosition` (when a position of `activity` expired as `restored`: the current restore count and the caller's end; for a connection, its visible end) |
| `not_in_this_version` | `parameter` / `value` / `operation` / `table_written` (a change allowed only on a table never written is used on a table that has been written) / `not_implemented` (a case that the implementation of this version cannot reach yet: the parameter itself is valid, and it is not a parameter reserved for a later version) | `param?`, `value?` (carried when `reason` is `value` and that value is one of the fixed values of the parameter in the contract; a string the caller wrote casually is not carried), `operation?`; `deletions?: ItemId[]` (a write whose version seen is followed by deletion confirmations or cancellations, refused in one of the three cases of [`07-scope-v1.md`](07-scope-v1.md) §3.4: in each of them, every deletion with a confirmation or a cancellation after the version seen whose per-row results list the target, whatever the outcome (`sources_changed` included), by the operation number of its first such event; the case is the error's `kind` and message, not this list. A write that missed only pending or cancelled deletions otherwise is judged against them and gets no such refusal. Also a cancellation refused with `kind` `cancellation_opens_item` or `item_numbered_anew`: the later deletions still pending of the rows it touched, and of the rows those touched, in the order in which to cancel them first, given only where [`07-scope-v1.md`](07-scope-v1.md) section 7 says); `kind?: string` (with `reason` `not_implemented`: which case this version cannot reach yet, the values in [`07-scope-v1.md`](07-scope-v1.md) §7, the paragraphs on privacy deletion and on cancelling a deletion; a client can meet others, such as `premise` from a server of an earlier version, and treats one it does not know as any other); `item?: ItemId` and `items?: ItemId[]` (a deletion refused whole with the error's `kind` `revoke_awaiting_now_effective`: the undecided revokes to decide first, every one of the row in `items` and the first in `item`, see [`07-scope-v1.md`](07-scope-v1.md) section 7); `undone?: Seq` (a deletion refused whole with `kind` `item_numbered_anew` over an undo: the operation undone, see the same section) |
| `unavailable` | `busy` / `restoring` / `importing` / `reconciling` / `starting` / `stopping` / `outdated` / `linked_not_configured` (no provider of linked tables is configured at all, or a registered linked table's provider is no longer configured; not retryable) / `linked_unreachable` (the provider cannot be reached or timed out) / `linked_unsupported` (the provider's interface version does not support the call; not retryable) | `retry_after?` (always with `linked_unreachable`; never with `linked_not_configured` or `linked_unsupported`) |
| `internal` | `not_applied` (the call certainly changed nothing, 04-contract «Outer errors»; without it, whether it took effect is not known) | `incident: string` (a number for troubleshooting, with no content); `uncancelled?` (cancelling a deletion did not go through, whatever the error code, and the deletion is still pending): `{ deletion: ItemId; expires_at: Instant; cancellable_until?: Instant; others?: ItemId[] }`. `expires_at` is when what it deletes is erased; `others` are the other deletions pending on the rows it affects, by when they are due, given only where cancelling one of them first may let this one be cancelled; `cancellable_until`, given with them, is until when this can be tried (03-deletion «Cancelling a deletion and the grace period») |
| `import_rejected` | `unsupported_format` / `not_from_start` / `segment_order` / `chain_broken` / `checksum_mismatch` / `incomplete` / `replay_failed` | `seq?`, `path?` (positions only, no content echoed); `kind?`: always with `unsupported_format`, `newer_version` / `unrecognized`; with `replay_failed` only on a shape this version deliberately does not take, `pending_deletion_placeholder` ([`04-contract.md`](04-contract.md)) |
| `referenced` (`@later`) | — | `referrers`, `alternatives` |
| `lease_expired` (`@later`) | `expired` / `migration_abandoned` / `migration_switched` | — |

Which operations return which error codes:

| Operation | Possible returns besides the general errors |
|---|---|
| General (all operations) | `invalid_argument`, `unauthenticated`, `insufficient_scope`, `rate_limited`, `not_in_this_version`, `unavailable`, `internal` |
| `catalog` | `unknown_table`, `not_found` (`slot`; `draft`), `too_large` (`result_budget`), `handle_expired` |
| `query` | `unknown_table`, `unknown_field`, `handle_expired`; `invalid_argument` (`mutually_exclusive`, `malformed`, `not_state_table`, `derived_table`, `linked_table`: `row` and `entity`); reading a linked table also `too_large` (`linked`), `unavailable` (`linked_*`), `invalid_argument` (`linked_structure_changed`), `invalid_argument` (`linked_target_not_found`) |
| `sql` | `sql_rejected` (including `unknown_name`: the table does not exist or is not visible), `sql_timeout`, `handle_expired`; reading a linked table also `too_large` (`linked`), `unavailable` (`linked_*`), `invalid_argument` (`linked_structure_changed`), `invalid_argument` (`linked_target_not_found`) |
| `history` | `unknown_table`, `unknown_field`, `not_found` (including `as_of: {read}` pointing to a read that is not visible), `read_first`, `handle_expired` |
| `activity` | `not_found` (`slot`), `insufficient_scope` (a connection passing `include_principals`), `invalid_argument` (`mutually_exclusive`; `missing`: `tables` without `slot`; `malformed`: a negative position, `limit` or `wait_ms` out of its range, or an `after` beyond the end for a user session), `handle_expired` (`restored`), `rate_limited` (`busy`: long polls at their bound, surfaces section 14) |
| `sources` | `not_found` (including `slot`), `handle_expired` |
| `deletion_preview` | `not_found`, `handle_expired`, `preview_outdated`, `too_large` (`result_budget`) |
| `pending` | `not_found` (including `slot`), `handle_expired`, `too_large` (`result_budget`) |
| `write` | `unknown_table`, `unknown_field`, `not_found` (including the row a premise points to), `revoked`, `derived_readonly`, `validation_failed`, `read_first`, `schema_incompatible`, `too_large` (including `premise_entries`, `premise_fan_in`), `partially_shown` |
| `resolve` | `validation_failed` (`binary_payload`: an evidence segment holds a file encoded as base64, contract §3), `not_found`, `item_closed`, `confirmation_mismatch`, `read_first`, `insufficient_scope` (`required_scope: "user_session"`: a decision only for a user session under the slot policy `undo_revoke_others`, contract §6), `draft_outdated` (`table_written` / `migrate_failed` / `name_taken` / `backfill_required` / `rule_eval_failed`: the `confirm` of a `schema_change`), and those the triggered write may return |
| `schema_draft` | `validation_failed`, `draft_outdated`, `field_unmatched`, `too_large` (`schema_document`, and the request's own limits) |
| `delete` | `handle_expired`, `preview_outdated`; a whole-slot deletion also `invalid_argument` (`migration_in_progress`), `insufficient_scope` (`required_scope: "user_session"`) |
| `connections.*` | `not_found` (including a slot in the `slots` of `connections.issue` or `connections.update` that does not exist: `slot`); `connections.update`: `invalid_argument` (`mutually_exclusive`, `missing`, `empty_slots`, `connection_inactive`, `duplicate_name`) |
| `tenants.list`, `tenants.rename` | `not_in_this_version` (`operation`, in local mode); `tenants.rename`: `invalid_argument` (`missing`, `malformed`) |
| `slots.remove` | `not_found` (`slot`) |
| `slots.cancel_deletion` | `insufficient_scope` (a connection instance, before the ID is looked up), `not_found` (`deletion`), `item_closed` (`expired`, `cancelled`) |
| `slots.deletion_status` | `not_found` (a connection instance: whatever the ID, `item`, as for an ID that does not exist; a user session: `deletion`) |
| `slots.list_deletions` | `insufficient_scope` (a connection instance), `handle_expired` |
| `deletions.overdue` | `insufficient_scope` (a connection instance), `invalid_argument` (a parameter given: it takes none) |
| `policy.get` | `not_found` (`slot`) |
| `policy.set` | `not_found` (`slot`), `invalid_argument` (`missing`: neither `auto_apply` nor `undo_revoke_others` given; `auto_apply`: an unknown or repeated category; `undo_revoke_others`: neither `apply` nor `user_confirms`), `not_in_this_version` (`param` names a policy key that cannot be changed), `insufficient_scope` (`required_scope: "user_session"`) |
| `log.reconcile` | `rate_limited` (`busy`: the same tenant already has one running) |
| `values.repair` | `confirmation_mismatch` (`changed`: the list is no longer the one confirmed) |
| `import` | `invalid_argument` (`tenant_not_empty`), `import_rejected`, `rate_limited` (`busy`: this tenant already has an import in progress), `too_large` (`import_line`) |
| `artifact.catalog` | `invalid_argument` (`unknown_block_type`) |
| `artifact.list` | `not_found` (`slot`: the slot given in the `slot` filter does not exist or is not visible) |
| `artifact.create` / `update` / `restore` | `validation_failed` (`artifact`; including `patch_test_failed`, `patch_path_missing`, `trial_budget_exceeded`), `artifact_outdated`, `not_found` (`artifact`, `slot`; the `to_rev` of `restore` no longer exists: `revision`), `insufficient_scope` (`saveslot.artifact`), `invalid_argument` (including `too_many_artifacts`; a web session's `update` / `restore`: `queries_need_agent`, `actions_need_agent`), `unavailable` (`outdated`: the stored Spec has a form this process does not know, 12-artifacts/01-spec-format §7) |
| `artifact.shares` / `unshare` / `unpublish` | `not_found` (`artifact`; `unshare` also `share`), `insufficient_scope` (`user_session`), `not_in_this_version` (local mode), `unavailable` |
| `artifact.share` / `share_preview` / `link` / `publish` / `reset_link` | `not_found` (`artifact`; `share` also `share`), `insufficient_scope` (`web_session`; not from `share_preview`, which has no endpoint under `/v1`), `not_in_this_version` (local mode), `invalid_argument` (`share_unavailable`, `share_linked_table`; `share` also `malformed`, `own_email`, `no_verified_email`, `verified_email_expired`, `too_many_shares`; `publish` also `already_public`; `share_preview` also the parameter `param` names that is not valid), `unavailable`; `share` and `publish` also `confirmation_mismatch` (`changed`) |
| `shared.list` / `open` / `evaluate` | `not_found` (`share`; from `open`, with `no_verified_email: true` when this session has no verified address, and then `verify_email_url: string` when the deployer set the address for verifying one; with `verified_email_expired: true` instead when the session was signed in too long ago for its address to count), `insufficient_scope` (`user_session`), `not_in_this_version` (local mode), `rate_limited`; `list` also `invalid_argument` (`limit`, `cursor`); `evaluate` also `invalid_argument` (`param` names the parameter that is not valid); `evaluate` with a view credential also `unauthenticated` (`view_expired`); `open` and `evaluate` also `unavailable` |
| `public.evaluate` | `not_found` (`share`), `rate_limited`, `unavailable` |
| `artifact.delete` | `artifact_outdated`, `not_found` (`artifact`), `insufficient_scope` (`saveslot.artifact`) |
| `artifact.action_view` / `action_enable` / `action_disable` / `action_run` / `action_undo` | On `/web` only: `action_refused` (`action_enable`: `changed` and `unavailable` only), `not_found` (`artifact`; also when the block or the record does not exist), `insufficient_scope` (`saveslot.write`); `action_run` and `action_undo` also have the errors of `write` and `idempotency_key_reuse` |
| `artifact.get` / `evaluate` / `health` | `not_found` (`artifact`; the `rev` of `get` no longer exists: `revision`), `invalid_argument` (`param` names an invalid parameter), `rate_limited` (`min_interval`: only for `evaluate` with `if_none_match`), `unavailable` (`outdated`: as above, with an evaluation or a check) |

---

## 10. Artifacts

The mechanism of Artifacts is in [`12-artifacts/`](12-artifacts/README.md), and the rules in [`04-contract.md`](04-contract.md) §18. The structure of the Spec itself (`ArtifactSpec`, `Block` and so on) is defined by [`12-artifacts/01-spec-format.md`](12-artifacts/01-spec-format.md) and [`12-artifacts/02-blocks.md`](12-artifacts/02-blocks.md), and is not repeated here. These operations belong to `contract` (the outer wrapping), not to `contract-core`: Artifacts are stored in application-layer storage, and the kernel does not know them.

### 10.1 Identifier and summary

```ts
type ArtifactId = string;              // "ar_" + 16 characters, unique within the tenant

interface ArtifactSummary {
  id: ArtifactId;
  slot: SlotId;                        // the referenced slot; cannot be changed after creation
  slot_name?: SlotName;  // name of the referenced slot as of this read; filled in by the service when it reads, not stored. Absent when the slot has been removed (its name may now belong to another slot), and when it is deleted whole, once the deletion is confirmed (in the grace period and after execution; 12-artifacts/04-lifecycle §2); only a user session sees such Artifacts
  title: UntrustedText;
  rev: number;                         // the current revision number, starting from 1; for display
  rev_token: string;                   // the current revision's token, "<rev>.<restore count>" (such as "3.0"); passed back as base_rev when changing it (12-artifacts/04-lifecycle §1)
  updated_at: Instant;
  updated_by: Actor;
  /** The latest conclusion, not live: written only by evaluations with the parameters at their defaults done within the budget, and by health checks (04-contract section 18). Writing it makes no revision and does not change updated_at / updated_by; it is written only while the revision it was computed from is still the current revision (written after comparing the revision number). In the answer of an artifact.get that reached such a conclusion itself: that conclusion. */
  health: "ok" | "broken" | "source_removed";
  link?: string;                       // the address to view it at; absent when no address is configured, and in local mode (13-web-viewer/01-origins §2)
  public?: true;                       // its link is set to "anyone with the link" (12-artifacts/07-public-links): also while that is paused, not once a restore stopped it; only for a user session and a web session
}
```

### 10.2 Reads

```ts
/** artifact.catalog: the block catalog. Reads no user data. */
interface ArtifactCatalogParams extends CommonParams { block_type?: string }
interface ArtifactCatalogResult extends CommonResult {
  spec_version: 1;
  /** Without block_type: one line of description and the shape for each kind of block; with it: the JSON Schema and a minimal example of that kind of block. */
  blocks: Array<{ type: string; summary: string; shape: "scalar" | "series" | "rows" | "none";
                  schema?: object; example?: object }>;
  /** Common page patterns and writing guidance (12-artifacts/02-blocks §7). */
  patterns?: Array<{ name: string; summary: string; blocks: string[] }>;
  guidance?: string[];
}

/** artifact.list: lists only what the caller can see (04-contract section 18 "Visibility"). A connection does not get those whose referenced slot is outside its range, nor those whose referenced slot has been removed (whatever the range); a user session gets all. */
interface ArtifactListParams extends CommonParams, PageParams { slot?: SlotName | SlotId }
interface ArtifactListResult extends CommonResult, PageResult { artifacts: ArtifactSummary[] }

/** artifact.get. Paging (limit, cursor) applies only to revisions: default 20, at most 100. */
interface ArtifactGetParams extends CommonParams, PageParams {
  artifact: ArtifactId;
  rev?: number;                        // a revision number; when not given, the current revision. Deleted or larger than the current one: not_found (revision)
  evaluate?: boolean;                  // also do one evaluation (as the caller). Default false
  params?: Record<ParamName, ParamValue>;
  check?: boolean;                     // also do a health check (as artifact.health: the current revision, the parameters' defaults, the binding check). Default false
}
interface ArtifactGetResult extends CommonResult, PageResult {
  artifact: ArtifactSummary;
  spec: ArtifactSpec;                  // the stored JSON source, written into the result as it is (the order of keys unchanged); the whole of it is untrusted text
  /** Newest first. queries_same: this revision's query part (queries and params) is the same as the current revision's; a web session can restore only to such a revision (04-contract section 18). */
  revisions: Array<{ rev: number; rev_token: string; at: Instant; actor: Actor; note?: UntrustedText; queries_same: boolean }>;
  evaluation?: ArtifactEvaluation;
  health?: ArtifactHealthResult["health"];   // with check: true
  problems?: ArtifactProblem[];             // with check: true, when there are problems
}

/** artifact.evaluate */
interface ArtifactEvaluateParams extends CommonParams {
  artifact: ArtifactId;
  params?: Record<ParamName, ParamValue>;
  if_none_match?: string;              // the previous etag; when nothing has changed, the result is ArtifactNotModified (12-artifacts/03-evaluation §7)
}

/** The result of artifact.evaluate is ArtifactEvaluation, or ArtifactNotModified with if_none_match when nothing has changed (HTTP is still 200, not 304). */
interface ArtifactNotModified {
  not_modified: true;
  etag: string;
}

type ParamValue = string | { preset: DateRangePreset } | { from: DateStr; to: DateStr };

/** artifact.health: one evaluation and binding check with the current revision and the parameters' default values; apart from writing ArtifactSummary.health as 04-contract section 18 says, nothing is saved. */
interface ArtifactHealthParams extends CommonParams { artifact: ArtifactId }
interface ArtifactHealthResult extends CommonResult {
  health: "ok" | "broken" | "source_removed";
  problems?: ArtifactProblem[];
}

interface ArtifactProblem { path: string; code: ValidationDetailCode | ErrorCode; sql_reason?: ValidationDetail["sql_reason"]; reason?: ErrorReason; retry_after?: number; blocks: string[] }   // sql_reason has the same set of values as ValidationDetail's; reason and retry_after only with unavailable, as in the error; with retry_after the problem is of the moment (04-contract §18)
```

### 10.3 Writes

```ts
/** artifact.create */
interface ArtifactCreateParams extends WriteCommonParams {
  slot: SlotName | SlotId;             // when given by name, resolved to slot_id and stored as such
  spec: ArtifactSpec;                  // stored as text by the rules of 12-artifacts/01-spec-format §1
  note?: string;                       // a note on this revision, at most 200 characters; checked for untrusted boundary marks as the Spec is
}

/** artifact.update: replace the whole Spec, or change it by JSON Patch; exactly one of the two is given. */
interface ArtifactUpdateParams extends WriteCommonParams {
  artifact: ArtifactId;
  base_rev: string;                    // a revision token (ArtifactSummary.rev_token)
  spec?: ArtifactSpec;
  /** A subset of RFC 6902: test, add, remove, replace, move; paths are JSON pointers into the Spec. Applied in order to the Spec of base_rev;
   *  if any test fails (validation_failed, patch_test_failed) or a path does not exist (patch_path_missing), none of the patch is applied, and path is "/patch/<n>". After applying, the whole Spec is validated. At most 50 operations. */
  patch?: Array<{ op: "test" | "add" | "remove" | "replace" | "move"; path: string; from?: string; value?: unknown }>;
  note?: string;
}

/** artifact.restore: save the Spec of an old revision as a new revision, validating it and running the trial run again against the current schema. */
interface ArtifactRestoreParams extends WriteCommonParams {
  artifact: ArtifactId;
  base_rev: string;                    // a revision token
  to_rev: number;                      // a revision number; deleted or larger than the current one: not_found (revision)
}

/** artifact.delete: delete the Artifact and its revisions; its idempotency records stay until their window ends. Slot data is not touched. */
interface ArtifactDeleteParams extends WriteCommonParams {
  artifact: ArtifactId;
  base_rev: string;                    // a revision token; required, and one that is not the current revision's token reports artifact_outdated
}

/** A summary without text: given when, on a replay, the Artifact no longer exists, or the replay is of a deletion (04-contract section 18 "Writes"). */
interface ArtifactRef {
  id: ArtifactId;
  rev: number;
  rev_token: string;
}

/** The result of artifact.create / update / restore. */
interface ArtifactWriteResult extends CommonResult {   // warnings may include the Artifact warnings (section 7)
  /** First time: the summary after the new revision, the new revision's token being in artifact.rev_token.
   *  Replayed: while the Artifact exists, its current summary (if it has been changed since, rev and rev_token are of the later revision);
   *  when it has been deleted, only the stored ID and the revision number and revision token this request made (ArtifactRef). */
  artifact: ArtifactSummary | ArtifactRef;
  rev: number;                         // the revision number this request made; the same as the first time on a replay
  replayed?: true;
}

/** The result of artifact.delete. */
interface ArtifactDeleteResult extends CommonResult {
  /** First time: the summary before the deletion. Replayed: no title or other text, only the ID and the revision number and revision token before the deletion (ArtifactRef). */
  artifact: ArtifactSummary | ArtifactRef;
  revisions: number;                   // the number of revisions deleted; the same as the first time on a replay
  replayed?: true;
}
```

A replay's receipt is rebuilt from the idempotency record and the current state: the idempotency record stores only the Artifact ID, the revision number, the revision token and, for a deletion, the number of revisions (only successful requests leave a record), and no title, Spec, revision note or other user text (architecture §8 "Application-layer storage"), so the text in a replay's receipt is always taken from the current Artifact, and is not given when the Artifact no longer exists. Warnings (`warnings`) are not given on a replay, as with the replay of a write in section 14.

### 10.4 Evaluation result and read origin

```ts
interface ArtifactEvaluation {
  artifact: ArtifactId;
  rev: number;
  at: Instant;                                    // the evaluation instant
  params: Record<ParamName, ResolvedParam>;       // the parameters actually used
  sv: Sv;                                         // the schema version of the referenced slot
  timezone?: string;                              // the time zone of the referenced slot, in which instants in the results are shown (12-artifacts/03-evaluation §5); absent when the slot is not there any more
  etag: string;                                   // 12-artifacts/03-evaluation §7
  queries: Record<QueryName, QueryOutcome>;
  tables?: TableId[];                             // the tables the queries that succeeded read: the table IDs the analysis bound, linked tables included, each once (12-artifacts/03-evaluation §5)
  tables_changed_at?: Instant;                    // when a table in tables last changed, taken before the first query runs; linked tables are not in it; given only to a caller that can read these tables through activity (12-artifacts/03-evaluation §5)
  /** When each insight block was written; stale is given only to the owner's own user session (12-artifacts/03-evaluation §5). */
  blocks_meta?: Record<string, { written_at: Instant; stale?: true }>;
  actions?: Record<string, ActionView>;           // the views of the action blocks now, for a web session only (12-artifacts/05-actions §5)
}

type ResolvedParam =
  | { kind: "choice"; value: string }
  | { kind: "date_range"; preset?: DateRangePreset; from: DateStr; to: DateStr };

type QueryOutcome =
  | {
      status: "ok";
      columns: Array<{ name: string; type: FieldType | "unknown"; unit?: string; label?: Record<string, UntrustedText> }>;   // label as SqlResult.columns[].label
      rows: Array<Array<string | number | boolean | null>>;   // as SqlResult.rows; untrusted text
      truncated?: true;
      truncated_by?: "response_size";             // truncated because the whole response exceeds 4 MiB; absent when it exceeds max_rows (12-artifacts/03-evaluation §4)
      marks_summary?: SqlResult["marks_summary"];
      linked?: SqlResult["linked"];
    }
  | { status: "failed"; error: { code: ErrorCode; reason?: string } }
  | { status: "skipped" }                                       // the time budget of the whole evaluation ran out
  | { status: "source_removed" };                               // the referenced slot has been removed, or deleted whole with the deletion confirmed (in the grace period and after execution; user sessions only)

/** The read origin in the read record (8.3). Filled in by the server; a caller that brings it gets invalid_argument. Adding keys later does not change the storage format (the column that stores it is added by storage format 7). */
interface ReadOrigin {
  artifact: ArtifactId;                // in a trial run at creation, the new ID is assigned before the trial run
  rev: number;                         // 0 for a trial run whose save did not succeed
  trial?: true;                        // the trial run at save time
  share?: ShareId;                     // an evaluation by an account it is shared with: the share it was viewed by
  viewer?: ViewerId;                   // given together with share
}
```

### 10.5 Sharing

The rules are in [`12-artifacts/06-sharing.md`](12-artifacts/06-sharing.md). Server mode only.

```ts
type ShareId = string;                 // "sh_" + 16 characters, unique in the deployment
type ViewerId = string;                // "vw_" + 16 characters, unique in the tenant; not a user ID

interface ArtifactShare {
  share: ShareId;
  state: "active" | "not_opened" | "paused" | "expired" | "source_removed" | "restored" | "account_unknown";   // which is given when several fit is in 12-artifacts/06-sharing §5
  email?: string;                      // the address the owner added, in the form used for comparing; given to the owner only. Absent for a share from before the upgrade, and when account_unknown
  account?: UntrustedText;             // the other account's name when it claimed the share; absent when not opened yet, and when account_unknown
  added_at?: Instant;                  // the latest adding; absent when account_unknown
  changes?: ShareChanges;              // given when paused
  acceptance?: string;                 // given when paused and it can be resumed now; sent back as is to resume
  blocked?: "share_unavailable" | "share_linked_table";   // why a paused one cannot be resumed now
}

interface ShareChanges {
  queries: Array<{ name: QueryName; before?: QueryDecl; after?: QueryDecl }>;     // no before: added; no after: removed; QueryDecl is in 12-artifacts/01-spec-format §4
  params: Array<{ name: ParamName; before?: ParamDecl; after?: ParamDecl }>;
  columns_added: Array<{ query: QueryName; column: string }>;
  columns_removed: Array<{ query: QueryName; column: string }>;
  tables: Array<{ table: TableId; name?: string; changed: string[] }>;   // tables whose definition changed; changed says which parts, such as "fields" or "rule"; no name when the table is gone
  timezone?: true;                     // the slot's time zone changed
}

interface ArtifactSharesParams { id: ArtifactId }
interface ArtifactSharesResult {
  shares: ArtifactShare[];             // the first added first
  invitations: [];                     // always empty: kept only for the command line of 0.7.0, which reads it; to be removed later
  access: "added" | "anyone";          // who can open it by the link: only the people added, or anyone who has it
  link?: string;                       // absent when none was made yet, and when it cannot be computed (12-artifacts/07-public-links §6)
  link_lost?: true;                    // there is a link, but it cannot be computed; it has to be reset before it can be copied again
  public?: PublicLink;                 // when it is public, paused, or stopped by a restore
  can_add: boolean;                    // whether people can be added by address; when not, it is because this deployment gives no verified email address
  shown_as?: string;                   // the sharer as the others see them, masked; when absent they see "A SaveSlot user". Given to a web session only
  verified_email_expired?: true;       // the web session was signed in too long ago for its address to count: sign in again first; then no shown_as
  gives?: ShareGives;                  // what the others would see were someone added, or it published or resumed now; of the same share hash as each acceptance in the answer. Exactly one of gives and blocked is given
  acceptance?: string;                 // sent back as is to add and to publish; absent when blocked
  blocked?: "share_unavailable" | "share_linked_table";   // why it cannot be shared now; the answer then has no acceptance at all
}
interface PublicLink {
  share: ShareId;                      // the ID of the public share
  state: "active" | "paused" | "source_removed" | "restored";
  published_at?: Instant;              // absent when restored
  text_changed_at?: Instant;           // the latest change to the title or texts since it was published; absent when there was none
  changes?: ShareChanges; acceptance?: string; blocked?: "share_unavailable" | "share_linked_table";   // as in ArtifactShare
}
interface ShareGives {
  columns: Record<QueryName, string[]>;   // the bound columns the share hash covers, by query; a query with none is not in it
  params: ParamName[];                    // the parameters it could switch
}

type ArtifactShareParams = { id: ArtifactId; acceptance: string } & ({ email: string } | { share: ShareId });   // share: resumes a paused one
type ArtifactShareResult = ArtifactShare;

interface ArtifactSharePreviewParams { id: ArtifactId; params?: Record<ParamName, ParamValue> }
type ArtifactSharePreviewResult = Omit<SharedEvaluation, "share" | "etag">;

interface ArtifactLinkParams { id: ArtifactId }
type ArtifactLinkResult = { link: string } | { link_lost: true };   // link_lost: there is a link, but it cannot be computed; it has to be reset first
interface ArtifactResetLinkParams { id: ArtifactId }
interface ArtifactResetLinkResult { link: string }
interface ArtifactPublishParams { id: ArtifactId; acceptance: string }
type ArtifactPublishResult = PublicLink;

interface ArtifactUnshareParams { id: ArtifactId; share: ShareId }
interface ArtifactUnshareResult { withdrawn: true; share: ShareId; still_public?: true }   // still_public: a person was removed while this Artifact is public
interface ArtifactUnpublishParams { id: ArtifactId }
interface ArtifactUnpublishResult { unpublished: true }   // the same when nothing was public

type SharedOpenParams = { token: string } | { share: ShareId };   // token: the one in the link
type SharedOpenResult = { view: string; expires_at: Instant } | { own: ArtifactId };   // view: the view credential; own: it is the caller's own

interface SharedListParams { limit?: number; cursor?: string }  // limit: 20 by default and at most
interface SharedListResult { shared: SharedEntry[]; cursor?: string }
interface SharedEntry {
  share: ShareId;
  title?: UntrustedText;               // given only when neither available nor unavailable is
  from?: UntrustedText;                // the sharer, as a masked address; when absent the page says "A SaveSlot user"
  added_at?: Instant;
  available?: false;                   // the share is paused or its data source is gone; which one is not said
  unavailable?: true;                  // the owner's tenant cannot be opened for the moment
}

type SharedEvaluateParams = ({ share: ShareId } | { view: string }) & { params?: Record<ParamName, ParamValue>; if_none_match?: string };   // view: the view credential, used by the sandboxed page
type SharedEvaluateResult =
  | SharedEvaluation
  | { not_modified: true; etag: string }
  | { share: ShareId; available: false };

interface SharedEvaluation {
  share: ShareId;
  from?: UntrustedText;                // the sharer, as a masked address; absent when there is none
  at: Instant;
  view: SharedView;
  params: Record<ParamName, ResolvedParam>;
  timezone: string;
  etag: string;
  queries: Record<QueryName, SharedOutcome>;
  blocks_meta?: Record<string, { written_at: Instant }>;
}

/** The part of the Spec given to the other account: no queries, no action blocks and no hidden blocks; queries not given are taken out of based_on, which may be empty, and out of the query of a hero. */
type SharedView = Omit<ArtifactSpec, "queries">;

interface PublicEvaluateParams { token: string; if_none_match?: string }
type PublicEvaluateResult =
  | (Omit<SharedEvaluation, "share" | "from" | "params" | "view"> & { view: Omit<SharedView, "params"> })
  | { not_modified: true; etag: string }
  | { available: false };              // paused or its data source gone; which one is not said

type SharedOutcome =
  | {
      status: "ok";
      columns: Array<{ name: string; type: FieldType | "unknown"; unit?: string; label?: Record<string, UntrustedText> }>;   // the bound columns only
      rows: Array<Array<string | number | boolean | null>>;
      truncated?: true;
      truncated_by?: "response_size";
      marked?: true;                   // the result includes disputed or unconfirmed data; neither the number nor the items are given
    }
  | { status: "failed" }               // no error code
  | { status: "skipped" };
```
