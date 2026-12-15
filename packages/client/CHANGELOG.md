# @fluxvita/saveslot-client

## 0.4.3

### Patch Changes

- @fluxvita/saveslot-contract@0.4.3

## 0.4.2

### Patch Changes

- @fluxvita/saveslot-contract@0.4.2

## 0.4.1

### Patch Changes

- @fluxvita/saveslot-contract@0.4.1

## 0.4.0

### Minor Changes

- c684fcc: `saveslot delete --source <s_…>…` deletes source data with the CLI. It shows the preview (the totals first, each row's result and what it rests on, the writes that will take effect, "(none)" when none, those that will become awaiting confirmation, the items superseded, what is not deleted), asks the person to type `delete` (a `y` is not taken), and confirms with the handle of the preview just shown. The receipt gives the deletion's ID, when its grace period ends, each row's new `ver` and the metadata kept. When what the deletion would do changes before the answer, the new preview is shown and asked again; an expired confirmation is previewed again. A source that is not there, not visible, deleted already or pending deletion is named with its state, and a pending one with its deletion.
  
  `saveslot delete preview --source …` gives the preview and its `dc_` handle (valid 10 minutes), `--json` for scripts. `saveslot delete apply <dc_…>` shows that preview again and asks, or with `--yes` deletes without showing or asking. `--limit` and `--cursor` are passed to the preview, which does not page its rows in this version.
  
  Exit codes: a handle outdated since its preview, expired or confirmed already exits 3 (an outdated one writes the new handle); without a terminal and without `--yes`, a declined question, and `--source` with `--yes`, nothing is done (exit 8). `saveslot delete status` is not in this version.
  
  The client has `deletionPreview` and `delete`, and the contract package the types of `deletion_preview` and `delete`.
- bbb04a6: A connection's slot range can be changed after it is issued, without a new authorization or token, for connections made through OAuth and for static tokens alike. A user session calls `connections.update` with `slots` (slot names or IDs, or `"all"`) instead of `name`, one of the two per call; over HTTP, `PATCH /v1/connections/{id}` with `{"slots": [...]}` or `{"slots": "all"}`; on the command line, `saveslot connections slots <name or ID>` with a comma list that replaces the range, `--add` and `--remove`, or `--all`, showing the slots added and taken away before it asks. The scopes do not change. The new range applies from the connection's next request: slots taken away are then out of its range everywhere, and a list moved to "all" may create slots again. The same range as now records nothing; a revoked or disabled connection is refused (`invalid_argument`, `connection_inactive`), and a connection cannot change its own range.
  
  The change is recorded as a new event type, `principal.scope_changed` (`v` = 1), carrying the connection's whole new state. Its actor is the user principal, or `system` with trigger `restore`, the writing a restore uses to put back the range a connection last had; only that writing may leave the range empty. A log that has one cannot be replayed, verified or imported by an earlier version: the earlier kernel stops on the unknown event type and, since a type it does not know cannot be told from damage, reports it as an invalid event (an import is refused as unrecognized, `verify --replay` finds an invalid event), not as a file from a newer saveslot. Use this version or later to open or import such a log.
  
  A page cursor is bound to the caller's range as stored: a later page after the range changed is refused with `handle_expired` (`scope_changed`); a cursor issued before this version carries no range and is refused with `handle_expired` (`format_changed`), whether or not the range changed. A write sent again under the same request key after its slot left the caller's range is refused as `unknown_table` instead of being replayed or written into another slot with a table of that name; a `resolve` sent again on an item now out of range is `not_found`; a `dc_` whose slot is now out of range is answered as one the service never gave, also when it was confirmed already.

### Patch Changes

- cddfe1d: The event format reads a whole slot's deletion. `deletion.confirmed` and `deletion.executed` have a second form, at `v` = 2: `target.kind` `slot` (a new value of the deletion kinds) with `target.upto`, no sources and no positions, and the metadata blocks `max_ids` and `deletions` on the confirmation, `confirmed`, `max_ids` and `deletions/<k>` (with the new state values `executed` and `cancelled`) on the tombstone. `deletionEventVersion` and `wholeSlotTarget` tell the form. A per-source deletion's events keep `v` = 1 and their bytes.
  
  Applied, the confirmation freezes the slot (`slots.frozen_by`): from then on it is no slot to reads, writes, the catalog and connection ranges, its name stays taken, and its data blocks read as pending (metadata blocks through `readMetaBlocks`). The cancellation unfreezes it. The tombstone clears the slot's data blocks (`clearSlotBlocks`), drops every version's physical tables, takes everything of the slot out of the materialized state, and leaves the deletions' rows (`deletions.slot_id`, `closed_by`), the slot ID as used and the numbers it used as a floor for new table and rule numbers (`deleted_slot_ids`). A replay given the wholly deleted slots (`wholeSlotTombstones`, `ApplyOptions.deletedSlots`) checks their events on the chain and applies only their tombstones; `log.reconcile` does so, and `log.verify` accepts the blocks such a tombstone cleared. No operation writes these events yet.
  
  A whole slot's deletion gives no `deletion` item, so `DeletionDetail.kind` stays the kinds a per-source deletion has (`slot` excluded). A connection's range may keep naming a wholly deleted slot: changing the range, and replaying it, accept that ID. A cancellation or tombstone whose header names another slot than its deletion's stops apply. `log.reconcile` stops with an error, to be run again, when a slot is wholly deleted while it runs.
  
  An export lists the slots deleted whole in its manifest (`slot_deletions`, `ExportSlotDeletion`; the export format is then 2): each whole-slot deletion executed by the export's end, and each pending one whose slot the file writes as placeholders. An import reads every segment's manifest before it applies anything, applies none of a listed slot's events but its tombstone, accepts the blocks such a tombstone cleared and the placeholders of such a confirmation, and refuses as `incomplete` a manifest whose list does not match the file. A file with a whole-slot deletion pending as placeholders is refused at the import's event, as a placeholder of a deletion by source is: the import does not add tombstones in this version. The CLI and the client take an export of format 2. A version before this one refuses an export of format 2 as `unsupported_format` (`newer_version`), and stops at the first of these events at `v` = 2 in an export of format 1 (`unknown_version`, given as the same reason). In live apply, a whole slot's tombstone whose `upto`, confirmation `seq` or due time is not its confirmation's stops apply, and `log.verify` reports a data block of a wholly deleted slot, up to its `upto`, that is still held.
  
  Deleting a whole slot is not offered in this version: no operation writes these events, and this version only reads them. What it reads is not all carried out: a whole slot's deletion is not carried out at its due time (the due-time run leaves it out, `dueDeletions` does not list it, and `executeDeletion` refuses it as `internal`, `not_implemented`), so one that reached the store pending through an import stays pending, its slot frozen; a request repeated with the request key of the operation that created a slot gives back that operation's receipt while the slot is frozen; `reads.list` lists the frozen slot's read records during the grace period. The residue clean-up keeps the rows the tombstone deletes from the slot's metadata and local tables (the tombstone also adds rows to `deleted_slot_ids`, which hold slot IDs and numbering floors only); whether it covers what the slot's business and version tables leave after they are dropped or rewritten (in the write-ahead log, free pages and statistics) is not settled in this version.
- Updated dependencies [8e0eb8d]
- Updated dependencies [326df3a]
- Updated dependencies [c684fcc]
- Updated dependencies [bbb04a6]
- Updated dependencies [7cf1406]
- Updated dependencies [50a8ef7]
- Updated dependencies [470508d]
- Updated dependencies [11ad8f2]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [f29f0a8]
- Updated dependencies [80165e7]
- Updated dependencies [0dc84dd]
- Updated dependencies [b8c6865]
- Updated dependencies [77966d2]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [cddfe1d]
- Updated dependencies [63c534b]
  - @fluxvita/saveslot-contract@0.4.0

## 0.4.0-rc.1

### Patch Changes

- Updated dependencies [80165e7]
- Updated dependencies [63c534b]
  - @fluxvita/saveslot-contract@0.4.0-rc.1

## 0.4.0-rc.0

### Minor Changes

- c684fcc: `saveslot delete --source <s_…>…` deletes source data with the CLI. It shows the preview (the totals first, each row's result and what it rests on, the writes that will take effect, "(none)" when none, those that will become awaiting confirmation, the items superseded, what is not deleted), asks the person to type `delete` (a `y` is not taken), and confirms with the handle of the preview just shown. The receipt gives the deletion's ID, when its grace period ends, each row's new `ver` and the metadata kept. When what the deletion would do changes before the answer, the new preview is shown and asked again; an expired confirmation is previewed again. A source that is not there, not visible, deleted already or pending deletion is named with its state, and a pending one with its deletion.
  
  `saveslot delete preview --source …` gives the preview and its `dc_` handle (valid 10 minutes), `--json` for scripts. `saveslot delete apply <dc_…>` shows that preview again and asks, or with `--yes` deletes without showing or asking. `--limit` and `--cursor` are passed to the preview, which does not page its rows in this version.
  
  Exit codes: a handle outdated since its preview, expired or confirmed already exits 3 (an outdated one writes the new handle); without a terminal and without `--yes`, a declined question, and `--source` with `--yes`, nothing is done (exit 8). `saveslot delete status` is not in this version.
  
  The client has `deletionPreview` and `delete`, and the contract package the types of `deletion_preview` and `delete`.
- bbb04a6: A connection's slot range can be changed after it is issued, without a new authorization or token, for connections made through OAuth and for static tokens alike. A user session calls `connections.update` with `slots` (slot names or IDs, or `"all"`) instead of `name`, one of the two per call; over HTTP, `PATCH /v1/connections/{id}` with `{"slots": [...]}` or `{"slots": "all"}`; on the command line, `saveslot connections slots <name or ID>` with a comma list that replaces the range, `--add` and `--remove`, or `--all`, showing the slots added and taken away before it asks. The scopes do not change. The new range applies from the connection's next request: slots taken away are then out of its range everywhere, and a list moved to "all" may create slots again. The same range as now records nothing; a revoked or disabled connection is refused (`invalid_argument`, `connection_inactive`), and a connection cannot change its own range.
  
  The change is recorded as a new event type, `principal.scope_changed` (`v` = 1), carrying the connection's whole new state. Its actor is the user principal, or `system` with trigger `restore`, the writing a restore uses to put back the range a connection last had; only that writing may leave the range empty. A log that has one cannot be replayed, verified or imported by an earlier version: the earlier kernel stops on the unknown event type and, since a type it does not know cannot be told from damage, reports it as an invalid event (an import is refused as unrecognized, `verify --replay` finds an invalid event), not as a file from a newer saveslot. Use this version or later to open or import such a log.
  
  A page cursor is bound to the caller's range as stored: a later page after the range changed is refused with `handle_expired` (`scope_changed`); a cursor issued before this version carries no range and is refused with `handle_expired` (`format_changed`), whether or not the range changed. A write sent again under the same request key after its slot left the caller's range is refused as `unknown_table` instead of being replayed or written into another slot with a table of that name; a `resolve` sent again on an item now out of range is `not_found`; a `dc_` whose slot is now out of range is answered as one the service never gave, also when it was confirmed already.

### Patch Changes

- cddfe1d: The event format reads a whole slot's deletion. `deletion.confirmed` and `deletion.executed` have a second form, at `v` = 2: `target.kind` `slot` (a new value of the deletion kinds) with `target.upto`, no sources and no positions, and the metadata blocks `max_ids` and `deletions` on the confirmation, `confirmed`, `max_ids` and `deletions/<k>` (with the new state values `executed` and `cancelled`) on the tombstone. `deletionEventVersion` and `wholeSlotTarget` tell the form. A per-source deletion's events keep `v` = 1 and their bytes.
  
  Applied, the confirmation freezes the slot (`slots.frozen_by`): from then on it is no slot to reads, writes, the catalog and connection ranges, its name stays taken, and its data blocks read as pending (metadata blocks through `readMetaBlocks`). The cancellation unfreezes it. The tombstone clears the slot's data blocks (`clearSlotBlocks`), drops every version's physical tables, takes everything of the slot out of the materialized state, and leaves the deletions' rows (`deletions.slot_id`, `closed_by`), the slot ID as used and the numbers it used as a floor for new table and rule numbers (`deleted_slot_ids`). A replay given the wholly deleted slots (`wholeSlotTombstones`, `ApplyOptions.deletedSlots`) checks their events on the chain and applies only their tombstones; `log.reconcile` does so, and `log.verify` accepts the blocks such a tombstone cleared. No operation writes these events yet.
  
  A whole slot's deletion gives no `deletion` item, so `DeletionDetail.kind` stays the kinds a per-source deletion has (`slot` excluded). A connection's range may keep naming a wholly deleted slot: changing the range, and replaying it, accept that ID. A cancellation or tombstone whose header names another slot than its deletion's stops apply. `log.reconcile` stops with an error, to be run again, when a slot is wholly deleted while it runs.
  
  An export lists the slots deleted whole in its manifest (`slot_deletions`, `ExportSlotDeletion`; the export format is then 2): each whole-slot deletion executed by the export's end, and each pending one whose slot the file writes as placeholders. An import reads every segment's manifest before it applies anything, applies none of a listed slot's events but its tombstone, accepts the blocks such a tombstone cleared and the placeholders of such a confirmation, and refuses as `incomplete` a manifest whose list does not match the file. A file with a whole-slot deletion pending as placeholders is refused at the import's event, as a placeholder of a deletion by source is: the import does not add tombstones in this version. The CLI and the client take an export of format 2. A version before this one refuses an export of format 2 as `unsupported_format` (`newer_version`), and stops at the first of these events at `v` = 2 in an export of format 1 (`unknown_version`, given as the same reason). In live apply, a whole slot's tombstone whose `upto`, confirmation `seq` or due time is not its confirmation's stops apply, and `log.verify` reports a data block of a wholly deleted slot, up to its `upto`, that is still held.
  
  Left for the step that writes these events, to be done before it ships: a whole slot's deletion is not carried out at its due time (the due-time run leaves it out, `dueDeletions` does not list it, and `executeDeletion` refuses it as `internal`, `not_implemented`), so one that reached the store pending through an import stays pending, its slot frozen, until that step brings its expiry; a request repeated with the request key of the operation that created a slot gives back that operation's receipt while the slot is frozen; `reads.list` lists the frozen slot's read records during the grace period; the property test of the whole-slot deletion generates no reads, rules or derived tables in the slot. Whether the residue clean-up covers a whole slot's deletion is also to be settled then: the rows its tombstone deletes from the slot's metadata and local tables (kept by the clean-up in this version; the tombstone also adds rows to `deleted_slot_ids`, which hold slot IDs and numbering floors only), and what the slot's business and version tables leave after they are dropped or rewritten (in the write-ahead log, free pages and statistics).
- Updated dependencies [8e0eb8d]
- Updated dependencies [326df3a]
- Updated dependencies [c684fcc]
- Updated dependencies [bbb04a6]
- Updated dependencies [7cf1406]
- Updated dependencies [50a8ef7]
- Updated dependencies [470508d]
- Updated dependencies [11ad8f2]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [f29f0a8]
- Updated dependencies [0dc84dd]
- Updated dependencies [b8c6865]
- Updated dependencies [77966d2]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [8dacc53]
- Updated dependencies [cddfe1d]
  - @fluxvita/saveslot-contract@0.4.0-rc.0

## 0.3.0

### Minor Changes

- 5368c5b: When `SAVESLOT_TOKEN` is set and is not a connection instance token, the CLI now says the variable is the cause and which case it is (empty, the user session token, another form), with what to do, instead of one sentence naming four possible files. `CredentialError` has three new codes for these: `token_empty`, `token_session` and `token_malformed`; `malformed` is now only about the session file, `profiles.json` and a profile's credentials file. `saveslot mcp` tells the same cases apart on standard error: `no_token` (not set or empty), `session_token`, `malformed_token`. A profile that does not exist (`saveslot profile use`, `--profile`) now exits 4, not found, instead of 6.
- eeea3ad: `policy.set` is reachable: `PUT /v1/slots/{slot}/policy` with `{"auto_apply": [...]}` changes which schema changes a slot applies without a confirmation, for a user session only (a connection gets `insufficient_scope`); the slot by name only. The client has `slots.setPolicy`, and the command line `saveslot policy set <slot> --allow <class> --deny <class>`, which works out the whole set from the policy as it is, shows the change and asks first, and sends it by the slot's name. Given a name that no slot has but that is a slot's ID, the command line uses that slot; a name that looks like another slot's ID names its own slot. An `Idempotency-Key` is refused, as for `slots.remove`.

### Patch Changes

- Updated dependencies [aded1b6]
- Updated dependencies [3656884]
- Updated dependencies [b26c23a]
- Updated dependencies [cf42915]
- Updated dependencies [c4280d9]
- Updated dependencies [eeea3ad]
- Updated dependencies [1e6fe07]
  - @fluxvita/saveslot-contract@0.3.0

## 0.3.0-rc.1

### Patch Changes

- Updated dependencies [1e6fe07]
  - @fluxvita/saveslot-contract@0.3.0-rc.1

## 0.3.0-rc.0

### Minor Changes

- 5368c5b: When `SAVESLOT_TOKEN` is set and is not a connection instance token, the CLI now says the variable is the cause and which case it is (empty, the user session token, another form), with what to do, instead of one sentence naming four possible files. `CredentialError` has three new codes for these: `token_empty`, `token_session` and `token_malformed`; `malformed` is now only about the session file, `profiles.json` and a profile's credentials file. `saveslot mcp` tells the same cases apart on standard error: `no_token` (not set or empty), `session_token`, `malformed_token`. A profile that does not exist (`saveslot profile use`, `--profile`) now exits 4, not found, instead of 6.
- eeea3ad: `policy.set` is reachable: `PUT /v1/slots/{slot}/policy` with `{"auto_apply": [...]}` changes which schema changes a slot applies without a confirmation, for a user session only (a connection gets `insufficient_scope`); the slot by name only. The client has `slots.setPolicy`, and the command line `saveslot policy set <slot> --allow <class> --deny <class>`, which works out the whole set from the policy as it is, shows the change and asks first, and sends it by the slot's name. Given a name that no slot has but that is a slot's ID, the command line uses that slot; a name that looks like another slot's ID names its own slot. An `Idempotency-Key` is refused, as for `slots.remove`.

### Patch Changes

- Updated dependencies [3656884]
- Updated dependencies [b26c23a]
- Updated dependencies [cf42915]
- Updated dependencies [c4280d9]
- Updated dependencies [eeea3ad]
  - @fluxvita/saveslot-contract@0.3.0-rc.0

## 0.2.2

### Patch Changes

- @fluxvita/saveslot-contract@0.2.2

## 0.2.1

### Patch Changes

- @fluxvita/saveslot-contract@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies [12c23c6]
- Updated dependencies [d5d9c8f]
- Updated dependencies [90ab30a]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
  - @fluxvita/saveslot-contract@0.2.0

## 0.2.0-rc.2

### Patch Changes

- @fluxvita/saveslot-contract@0.2.0-rc.2

## 0.2.0-rc.1

### Patch Changes

- @fluxvita/saveslot-contract@0.2.0-rc.1

## 0.2.0-rc.0

### Patch Changes

- Updated dependencies [12c23c6]
- Updated dependencies [d5d9c8f]
- Updated dependencies [90ab30a]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
  - @fluxvita/saveslot-contract@0.2.0-rc.0

## 0.1.0

### Patch Changes

- @fluxvita/saveslot-contract@0.1.0

## 0.1.0-rc.0

### Patch Changes

- @fluxvita/saveslot-contract@0.1.0-rc.0
