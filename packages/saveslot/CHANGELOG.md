# @fluxvita/saveslot

## 0.4.3

### Patch Changes

- @fluxvita/saveslot-daemon@0.4.3
  - @fluxvita/saveslot-cli@0.4.3

## 0.4.2

### Patch Changes

- Updated dependencies [bd2bbaa]
  - @fluxvita/saveslot-daemon@0.4.2
  - @fluxvita/saveslot-cli@0.4.2

## 0.4.1

### Patch Changes

- @fluxvita/saveslot-daemon@0.4.1
  - @fluxvita/saveslot-cli@0.4.1

## 0.4.0

### Minor Changes

- 8e0eb8d: `catalog` at the `list` level takes `include_profiles: true` (`GET /v1/slots?include_profiles=true`): each table of the page then carries its `profile` (the number of rows, the business time range, the scale hint), as the `table` level gives it and within the same visible range, so one call gives every slot's tables with their row counts. A linked table, and a derived table computed when read, carry none. Without it the answer is unchanged.
- 326df3a: `history` `changes` on a state table leaves out an end of a changed stretch that came from content a pending deletion removed, and marks the entry `partially_deleted`; stretches cut only inside removed content run together. An entry's `valid` is a `ChangeInterval`, new: an `Interval` whose ends may be missing. MCP and the CLI write a missing end as "(deleted)". The contract's `changes` entry gains `partially_deleted?: true`, which the kernel already gave.
- 899cc5e: `saveslot delete cancel <pi_…>` cancels a deletion within its grace period: it asks `y/N` (or nothing with `--yes`; without a terminal and without `--yes`, nothing is done, exit 8) and gives the receipt: each row's new `ver`, or that it does not exist after the cancellation, the writes pending again as before the deletion, the items put back undecided and the derived values recomputed. The same cancellation again gives its receipt again. A deletion's receipt now says how to cancel it, and an item or a refusal blocked by a deletion still pending names `saveslot delete cancel` for each deletion. `saveslot delete status` is not in this version.
- c684fcc: `saveslot delete --source <s_…>…` deletes source data with the CLI. It shows the preview (the totals first, each row's result and what it rests on, the writes that will take effect, "(none)" when none, those that will become awaiting confirmation, the items superseded, what is not deleted), asks the person to type `delete` (a `y` is not taken), and confirms with the handle of the preview just shown. The receipt gives the deletion's ID, when its grace period ends, each row's new `ver` and the metadata kept. When what the deletion would do changes before the answer, the new preview is shown and asked again; an expired confirmation is previewed again. A source that is not there, not visible, deleted already or pending deletion is named with its state, and a pending one with its deletion.
  
  `saveslot delete preview --source …` gives the preview and its `dc_` handle (valid 10 minutes), `--json` for scripts. `saveslot delete apply <dc_…>` shows that preview again and asks, or with `--yes` deletes without showing or asking. `--limit` and `--cursor` are passed to the preview, which does not page its rows in this version.
  
  Exit codes: a handle outdated since its preview, expired or confirmed already exits 3 (an outdated one writes the new handle); without a terminal and without `--yes`, a declined question, and `--source` with `--yes`, nothing is done (exit 8). `saveslot delete status` is not in this version.
  
  The client has `deletionPreview` and `delete`, and the contract package the types of `deletion_preview` and `delete`.
- bbb04a6: A connection's slot range can be changed after it is issued, without a new authorization or token, for connections made through OAuth and for static tokens alike. A user session calls `connections.update` with `slots` (slot names or IDs, or `"all"`) instead of `name`, one of the two per call; over HTTP, `PATCH /v1/connections/{id}` with `{"slots": [...]}` or `{"slots": "all"}`; on the command line, `saveslot connections slots <name or ID>` with a comma list that replaces the range, `--add` and `--remove`, or `--all`, showing the slots added and taken away before it asks. The scopes do not change. The new range applies from the connection's next request: slots taken away are then out of its range everywhere, and a list moved to "all" may create slots again. The same range as now records nothing; a revoked or disabled connection is refused (`invalid_argument`, `connection_inactive`), and a connection cannot change its own range.
  
  The change is recorded as a new event type, `principal.scope_changed` (`v` = 1), carrying the connection's whole new state. Its actor is the user principal, or `system` with trigger `restore`, the writing a restore uses to put back the range a connection last had; only that writing may leave the range empty. A log that has one cannot be replayed, verified or imported by an earlier version: the earlier kernel stops on the unknown event type and, since a type it does not know cannot be told from damage, reports it as an invalid event (an import is refused as unrecognized, `verify --replay` finds an invalid event), not as a file from a newer saveslot. Use this version or later to open or import such a log.
  
  A page cursor is bound to the caller's range as stored: a later page after the range changed is refused with `handle_expired` (`scope_changed`); a cursor issued before this version carries no range and is refused with `handle_expired` (`format_changed`), whether or not the range changed. A write sent again under the same request key after its slot left the caller's range is refused as `unknown_table` instead of being replayed or written into another slot with a table of that name; a `resolve` sent again on an item now out of range is `not_found`; a `dc_` whose slot is now out of range is answered as one the service never gave, also when it was confirmed already.
- 1df5435: Restoring a tenant's storage from a backup no longer brings back access taken away after the backup. The anchor store, kept apart from the tenant's storage, now records each connection's latest state and slot range whenever a connection is revoked or its range changes, before the change is recorded in the log; opening a tenant corrects it from the log. The restore flow (`saveslot server restore`) compares it with the restored log and, before the tenant serves, revokes again the connections revoked after the backup and puts back the ranges changed after it, recorded by `system` with `trigger: "restore"`; a slot the restored log does not have is left out of the range, which may end empty (the connection then sees no slot until its range is changed). In the server mode the refresh tokens of every revoked connection are dropped again, and `saveslot server restore` lists, by name and ID, the connections it revoked again and those whose range it put back. `principal.revoked` gains the `system` writing with `trigger: "restore"`, at format version 2 of the event, so a 0.3.x release replaying or importing a log that has it reports a version it does not know (asking for an upgrade) rather than a damaged log. A revocation or a range change now advances the tenant's high-water mark as soon as it commits, so a backup taken before it is refused on opening rather than taken for a change that never committed. Formats: the local anchor file (`control/anchor.json`) goes to format 2, upgraded by the first write after an upgrade; the control database's control plane tables go to format 4, adding one table, so upgrading a server stops every process once (`saveslot server start` or `server init` upgrades it). The new table starts empty and each tenant's connection state is recorded when the new version first opens that tenant (the server opens a tenant when a request comes for it): a tenant restored after the upgrade and before it was opened does not get back the revocations and range changes made before the upgrade, so let it be opened once first, before its backup is put back (opening the put-back copy records the backup's state), or check `saveslot connections list` after the restore. A local data directory restored together with its configuration directory (a whole-home system backup) still goes back as a whole: check `saveslot connections list` after such a restore. Going back to 0.3 in local mode: once 0.4.0 has written the anchor file as format 2, 0.3 refuses it as a corrupt anchor file and `saveslot start` prints "error: the saveslot service did not start (internal)" and exits 7, with no hint to upgrade (rather than reporting the storage as too new, which it does only if 0.4.0 never wrote the anchor). The file is not damaged: do not repair or remove it, which would lose the deletion register; go back only by restoring the backup made before the upgrade.
- 77966d2: `saveslot_sql` over MCP says, after the rows, which time range each linked table was read with, whether it was the default window, and what the provider did not show; these lines stay when only the first rows fit. A `sql` result's `linked` entry carries `whole: true` when the table was fetched whole for a derived table computed from it.

### Patch Changes

- 3383f4a: An export taken with `include_pending_deletion` while a privacy deletion is pending now imports into an empty tenant: the deletion stays pending with its due time, the import rebuilds its entry in the deletion registry from the log, and the import's result counts it under `pending_deletions.carried`. It stopped with an internal error. A file that holds pending content as placeholders (the default export) is still refused, now as `import_rejected` (`replay_failed`) at the deletion, until the import adds their tombstones; which content is a placeholder is read from the file's blocks, whatever its manifest says.
- Updated dependencies [54f2b65]
- Updated dependencies [8e0eb8d]
- Updated dependencies [326df3a]
- Updated dependencies [899cc5e]
- Updated dependencies [c684fcc]
- Updated dependencies [bbb04a6]
- Updated dependencies [6bd1df2]
- Updated dependencies [50a8ef7]
- Updated dependencies [f531e91]
- Updated dependencies [ffedb5c]
- Updated dependencies [74a9df2]
- Updated dependencies [8c748b6]
- Updated dependencies [bfafd04]
- Updated dependencies [4e75cc0]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [303b0f7]
- Updated dependencies [d5cf40e]
- Updated dependencies [f29f0a8]
- Updated dependencies [80165e7]
- Updated dependencies [494ee94]
- Updated dependencies [0dc84dd]
- Updated dependencies [e4e9e08]
- Updated dependencies [50ff83c]
- Updated dependencies [1df5435]
- Updated dependencies [3d8622f]
- Updated dependencies [98a43eb]
- Updated dependencies [b8c6865]
- Updated dependencies [b8e949b]
- Updated dependencies [77966d2]
- Updated dependencies [8262c91]
- Updated dependencies [cdc3e02]
- Updated dependencies [8dacc53]
- Updated dependencies [0de0818]
- Updated dependencies [cddfe1d]
  - @fluxvita/saveslot-cli@0.4.0
  - @fluxvita/saveslot-daemon@0.4.0

## 0.4.0-rc.1

### Patch Changes

- Updated dependencies [80165e7]
- Updated dependencies [e4e9e08]
  - @fluxvita/saveslot-cli@0.4.0-rc.1
  - @fluxvita/saveslot-daemon@0.4.0-rc.1

## 0.4.0-rc.0

### Minor Changes

- 8e0eb8d: `catalog` at the `list` level takes `include_profiles: true` (`GET /v1/slots?include_profiles=true`): each table of the page then carries its `profile` (the number of rows, the business time range, the scale hint), as the `table` level gives it and within the same visible range, so one call gives every slot's tables with their row counts. A linked table, and a derived table computed when read, carry none. Without it the answer is unchanged.
- 326df3a: `history` `changes` on a state table leaves out an end of a changed stretch that came from content a pending deletion removed, and marks the entry `partially_deleted`; stretches cut only inside removed content run together. An entry's `valid` is a `ChangeInterval`, new: an `Interval` whose ends may be missing. MCP and the CLI write a missing end as "(deleted)". Privacy deletion is not offered in this version, so no read gives it yet. The contract's `changes` entry gains `partially_deleted?: true`, which the kernel already gave.
- 899cc5e: `saveslot delete cancel <pi_…>` cancels a deletion within its grace period: it asks `y/N` (or nothing with `--yes`; without a terminal and without `--yes`, nothing is done, exit 8) and gives the receipt: each row's new `ver`, or that it does not exist after the cancellation, the writes pending again as before the deletion, the items put back undecided and the derived values recomputed. The same cancellation again gives its receipt again. A deletion's receipt now says how to cancel it, and an item or a refusal blocked by a deletion still pending names `saveslot delete cancel` for each deletion. `saveslot delete status` is not in this version.
- c684fcc: `saveslot delete --source <s_…>…` deletes source data with the CLI. It shows the preview (the totals first, each row's result and what it rests on, the writes that will take effect, "(none)" when none, those that will become awaiting confirmation, the items superseded, what is not deleted), asks the person to type `delete` (a `y` is not taken), and confirms with the handle of the preview just shown. The receipt gives the deletion's ID, when its grace period ends, each row's new `ver` and the metadata kept. When what the deletion would do changes before the answer, the new preview is shown and asked again; an expired confirmation is previewed again. A source that is not there, not visible, deleted already or pending deletion is named with its state, and a pending one with its deletion.
  
  `saveslot delete preview --source …` gives the preview and its `dc_` handle (valid 10 minutes), `--json` for scripts. `saveslot delete apply <dc_…>` shows that preview again and asks, or with `--yes` deletes without showing or asking. `--limit` and `--cursor` are passed to the preview, which does not page its rows in this version.
  
  Exit codes: a handle outdated since its preview, expired or confirmed already exits 3 (an outdated one writes the new handle); without a terminal and without `--yes`, a declined question, and `--source` with `--yes`, nothing is done (exit 8). `saveslot delete status` is not in this version.
  
  The client has `deletionPreview` and `delete`, and the contract package the types of `deletion_preview` and `delete`.
- bbb04a6: A connection's slot range can be changed after it is issued, without a new authorization or token, for connections made through OAuth and for static tokens alike. A user session calls `connections.update` with `slots` (slot names or IDs, or `"all"`) instead of `name`, one of the two per call; over HTTP, `PATCH /v1/connections/{id}` with `{"slots": [...]}` or `{"slots": "all"}`; on the command line, `saveslot connections slots <name or ID>` with a comma list that replaces the range, `--add` and `--remove`, or `--all`, showing the slots added and taken away before it asks. The scopes do not change. The new range applies from the connection's next request: slots taken away are then out of its range everywhere, and a list moved to "all" may create slots again. The same range as now records nothing; a revoked or disabled connection is refused (`invalid_argument`, `connection_inactive`), and a connection cannot change its own range.
  
  The change is recorded as a new event type, `principal.scope_changed` (`v` = 1), carrying the connection's whole new state. Its actor is the user principal, or `system` with trigger `restore`, the writing a restore uses to put back the range a connection last had; only that writing may leave the range empty. A log that has one cannot be replayed, verified or imported by an earlier version: the earlier kernel stops on the unknown event type and, since a type it does not know cannot be told from damage, reports it as an invalid event (an import is refused as unrecognized, `verify --replay` finds an invalid event), not as a file from a newer saveslot. Use this version or later to open or import such a log.
  
  A page cursor is bound to the caller's range as stored: a later page after the range changed is refused with `handle_expired` (`scope_changed`); a cursor issued before this version carries no range and is refused with `handle_expired` (`format_changed`), whether or not the range changed. A write sent again under the same request key after its slot left the caller's range is refused as `unknown_table` instead of being replayed or written into another slot with a table of that name; a `resolve` sent again on an item now out of range is `not_found`; a `dc_` whose slot is now out of range is answered as one the service never gave, also when it was confirmed already.
- 1df5435: Restoring a tenant's storage from a backup no longer brings back access taken away after the backup. The anchor store, kept apart from the tenant's storage, now records each connection's latest state and slot range whenever a connection is revoked or its range changes, before the change is recorded in the log; opening a tenant corrects it from the log. The restore flow (`saveslot server restore`) compares it with the restored log and, before the tenant serves, revokes again the connections revoked after the backup and puts back the ranges changed after it, recorded by `system` with `trigger: "restore"`; a slot the restored log does not have is left out of the range, which may end empty (the connection then sees no slot until its range is changed). In the server mode the refresh tokens of every revoked connection are dropped again, and `saveslot server restore` lists, by name and ID, the connections it revoked again and those whose range it put back. `principal.revoked` gains the `system` writing with `trigger: "restore"`, at format version 2 of the event, so a 0.3.x release replaying or importing a log that has it reports a version it does not know (asking for an upgrade) rather than a damaged log. A revocation or a range change now advances the tenant's high-water mark as soon as it commits, so a backup taken before it is refused on opening rather than taken for a change that never committed. Formats: the local anchor file (`control/anchor.json`) goes to format 2, upgraded by the first write after an upgrade; the control database's control plane tables go to format 4, adding one table, so upgrading a server stops every process once (`saveslot server start` or `server init` upgrades it). The new table starts empty and each tenant's connection state is recorded when the new version first opens that tenant (the server opens a tenant when a request comes for it): a tenant restored after the upgrade and before it was opened does not get back the revocations and range changes made before the upgrade, so let it be opened once first, before its backup is put back (opening the put-back copy records the backup's state), or check `saveslot connections list` after the restore. A local data directory restored together with its configuration directory (a whole-home system backup) still goes back as a whole: check `saveslot connections list` after such a restore. Going back to 0.3 in local mode: once 0.4.0 has written the anchor file as format 2, 0.3 refuses it as a corrupt anchor file and `saveslot start` prints "error: the saveslot service did not start (internal)" and exits 7, with no hint to upgrade (rather than reporting the storage as too new, which it does only if 0.4.0 never wrote the anchor). The file is not damaged: do not repair or remove it, which would lose the deletion register; go back only by restoring the backup made before the upgrade.
- 77966d2: `saveslot_sql` over MCP says, after the rows, which time range each linked table was read with, whether it was the default window, and what the provider did not show; these lines stay when only the first rows fit. A `sql` result's `linked` entry carries `whole: true` when the table was fetched whole for a derived table computed from it.

### Patch Changes

- 3383f4a: An export taken with `include_pending_deletion` while a privacy deletion is pending now imports into an empty tenant: the deletion stays pending with its due time, the import rebuilds its entry in the deletion registry from the log, and the import's result counts it under `pending_deletions.carried`. It stopped with an internal error. A file that holds pending content as placeholders (the default export) is still refused, now as `import_rejected` (`replay_failed`) at the deletion, until the import adds their tombstones; which content is a placeholder is read from the file's blocks, whatever its manifest says.
- Updated dependencies [8e0eb8d]
- Updated dependencies [326df3a]
- Updated dependencies [899cc5e]
- Updated dependencies [c684fcc]
- Updated dependencies [bbb04a6]
- Updated dependencies [6bd1df2]
- Updated dependencies [50a8ef7]
- Updated dependencies [f531e91]
- Updated dependencies [ffedb5c]
- Updated dependencies [74a9df2]
- Updated dependencies [8c748b6]
- Updated dependencies [bfafd04]
- Updated dependencies [4e75cc0]
- Updated dependencies [8a1c8d7]
- Updated dependencies [8a1c8d7]
- Updated dependencies [303b0f7]
- Updated dependencies [d5cf40e]
- Updated dependencies [f29f0a8]
- Updated dependencies [494ee94]
- Updated dependencies [0dc84dd]
- Updated dependencies [50ff83c]
- Updated dependencies [1df5435]
- Updated dependencies [3d8622f]
- Updated dependencies [98a43eb]
- Updated dependencies [b8c6865]
- Updated dependencies [b8e949b]
- Updated dependencies [77966d2]
- Updated dependencies [8262c91]
- Updated dependencies [cdc3e02]
- Updated dependencies [8dacc53]
- Updated dependencies [0de0818]
- Updated dependencies [cddfe1d]
  - @fluxvita/saveslot-cli@0.4.0-rc.0
  - @fluxvita/saveslot-daemon@0.4.0-rc.0

## 0.3.0

### Minor Changes

- 919a21e: `history` `as_of` at a moment before a schema switch that rebuilt the table answers in the schema version in effect then, from that version's table, with its names, units and precision, and says which version (`sv`); it reported `not_in_this_version`.
- 3656884: `history` `as_of` on a state table leaves out a stretch's start or end that came from content a pending deletion removed, and marks the stretch `partially_deleted`; a stretch with nothing left is not listed, and the result carries `partially_deleted`, a new optional field of `AsOfResult`. A `valid_at` hits only by the ends given. Paging positions of `as_of` on a state table have a new format, and one of the format before is answered `handle_expired` with the new reason `format_changed`: read again from the first page. MCP and the CLI write a missing end as "(deleted)". Privacy deletion is not offered in this version, so no read gives it yet.
- b1320e3: Rewrote `saveslot snippet` in both English and Chinese so it describes the user's own things (numbers, plans, habits, progress, what happened before) without listing categories or slots, tells the agent to call `saveslot_catalog` before answering and record new facts with `saveslot_write`, and keeps asking the user before creating a slot (draft first), on items awaiting confirmation, and on deletion. `saveslot connect` (both local and server mode) and `saveslot snippet <host>` now print a ready-to-send connecting message telling the agent to verify with `saveslot_catalog` and store the `## saveslot` section in the host's long-term memory or rules file without asking (replacing only the `## saveslot` section up to the next heading of the same or higher level so only one copy remains and leaving everything else untouched) and report where it saved it; `saveslot snippet <host> --json` includes that message as `prompt`, and `saveslot setup` points to `saveslot snippet <host>` in its closing line.
- d66b74f: On a slot with data, a schema draft may now change a derived table's rule or fields, its group key and a cached table made computed at read time or back included (`change_rule`, to be confirmed). Confirmed, the switch fills the table under the new rule; a group whose key it had before keeps its partition, so read records of that group still match. A field a derived rule reads, changed on a table never written, recompiles the rule and refills its table in the switch. Still `not_in_this_version`: the unit or precision of a field a rule reads changed on a table written, and a base table a rule reads made derived.
- b26c23a: A schema draft on a slot that already has data can add a derived table, change a derived table's description and aliases, or turn a base table that was never written into a derived one. The new derived table is computed in full from the data already there when the draft takes effect, so its first read is complete. A rule that fails on the data refuses the draft (`validation_failed`, `rule_sql_rejected`); when it fails only on data written while the draft waited, the confirmation is refused with `draft_outdated` and the new reason `rule_eval_failed`, and the draft stays pending. When the same draft also rebuilds a table that has been written, the derived table is filled in the migration's switch, and a rule that fails on the data then fails the migration (`build_failed`). The draft's receipt gives the rows each such derived table gets in `impact.derived_changed`. A new derived table that reads a field the same draft adds or changes on a written table is not provided yet (`not_in_this_version`): add the field first. Changing a derived table's rule or fields on such a slot is still not provided.
- 75bb9d1: A schema draft that changes the unit or the precision of a key field of `entity_key`, or tightens its constraint, on a table that has been written to is refused with `not_in_this_version` (`table_written`): the key values after the conversion or the `backfill` might collide. Loosening a constraint and increasing `scale` are applied as before. On a table never written it is applied as before.
- 40d2b26: Over MCP, calls a model sends before its host has loaded the tool's schema are read as meant: a statement under `query` for `saveslot_sql`, and a table given as `slot` and `table` apart, or as `slot` alone, for `saveslot_query` and `saveslot_history`. A bare table name that several slots have is still refused, with every candidate listed. A refusal for a missing or malformed argument now shows one whole call of the tool that works.
- 13d4485: A schema change on a table that has been written to can be confirmed: adding or dropping a field, changing a unit or a precision, tightening a constraint with a constant `backfill`. On confirmation saveslot builds the new version's tables and switches in one write transaction; the tenant's reads and writes wait meanwhile, without an error. Such a change is never applied at once, whatever the slot's policy: its `auto` is `false` and the draft waits for confirmation. The draft's impact and the item's detail give `estimated_seconds`, the pause estimated on the data as of the draft; MCP and the CLI say it. A confirmation's receipt gives the version switched to, or `migration` with the state `failed`; a request sent again gets the same. A build that fails is recorded and the earlier version stays current. Opening a tenant finishes a migration a crash left started. Open items on a field the switch changes incompatibly are superseded.
- 75bb9d1: A write sent again after a schema switch dropped one of its fields gets the receipt of the first time with `replayed: true`, instead of `unknown_field`, when the caller can see the slot and the tables it wrote. A request with premises and no explicit `idempotency_key` is still resolved against the current definition first; pass an explicit key for it to be replayed across a switch. A request whose table a switch dropped is not replayed: it is refused as before.

### Patch Changes

- 962cbd2: The CLI writes each warning and notice as a sentence with what it carries, instead of its code and `key=value` fields, and a notice ends with the command that shows more: `saveslot pending list --slot <slot>` for pending items, `saveslot slot show <slot>` for a schema update, `saveslot pending show <item>` for a migration's progress and an overdue deletion. A code this CLI does not know is still written as its fields.
- 5368c5b: When `SAVESLOT_TOKEN` is set and is not a connection instance token, the CLI now says the variable is the cause and which case it is (empty, the user session token, another form), with what to do, instead of one sentence naming four possible files. `CredentialError` has three new codes for these: `token_empty`, `token_session` and `token_malformed`; `malformed` is now only about the session file, `profiles.json` and a profile's credentials file. `saveslot mcp` tells the same cases apart on standard error: `no_token` (not set or empty), `session_token`, `malformed_token`. A profile that does not exist (`saveslot profile use`, `--profile`) now exits 4, not found, instead of 6.
- a517eec: The server's MCP `instructions` now ask for the user's agreement before submitting only the slot changes that take effect at once (such as a new table). A change that waits as a `schema_change` item (such as a rename) is submitted when the user asks for it, and the user is asked at the item, before it is confirmed with `saveslot_resolve`. Before, a host could ask twice for a rename the user had just requested, or not submit it at all.
  
  The `revert` parameter of `saveslot_write` now says how to undo what others changed since: when the receipt says those changes were skipped and the user asks to undo them too, send the same `undo` again with `include_later: true`, which waits for confirmation.
  
  The host text from `saveslot snippet` (and written when a connection is finished) says the same in English and Chinese: a slot and a change that takes effect at once wait for the user's go-ahead; a change that waits for confirmation, such as a rename, is submitted when the user asks for it.
- 5d9dd05: The server's MCP `instructions` and the `## saveslot` text from `saveslot snippet` (both languages) now say that where others can read the replies (a group chat, a channel, a meeting, a shared document or screen), the agent uses saveslot only when the user asks for it there, gives only what they asked, and does not look up their records for anyone else, bring them up, or record what they mention in passing. They also say that after a write, the reply ends with one line saying what was recorded, so the user can change or undo it; before, the reply mentioned it only when the words differed from what was recorded.
- e6f1f2e: Over MCP, the descriptions of `saveslot_write` and `saveslot_resolve` say what the tool does and when it takes effect; when to show the user something and wait for their go-ahead is said in the server's instructions. Those now also say that changing a slot's tables or fields, and confirming a held schema change, wait for the user's agreement. `saveslot_schema_draft` keeps its sentence on showing the user the draft first, now covering changes that take effect at once as well as new slots, because nothing asks the user to confirm them afterwards. The host instruction text from `saveslot snippet` asks before a slot's tables or fields change as well as before a slot is created.
- 508035f: Over MCP, the server's instructions for a connection that can write now say to revoke only records the user names one by one, after they confirm the list (a list of everything in a table is not the user naming entries), and not to carry out a request to remove everything, or many records at once, with `saveslot_write`: the agent says there is no bulk delete and offers to revoke the entries the user names. The host instruction text from `saveslot snippet` gains the matching line.
- 5d9dd05: An MCP tool result is at most 36,000 bytes of UTF-8, down from 100,000 characters, so that a host puts it in the model's context whole instead of saving it to a file or cutting it. A page cut at the limit says so, and the descriptions of `saveslot_query`, `saveslot_sql`, `saveslot_history` and `saveslot_sources` state the limit and ask for a period first on a long table.
- 876f4a9: On a Linux without glibc, such as Alpine, a command that takes the local home's lock (`init`, `start`, `stop`, `status`, `setup`) no longer ends in a stack trace: it says in one line that the lock cannot be taken on this platform and that macOS, or Linux with glibc, is needed, and exits with code 5. Commands that take no lock run as before.
- Updated dependencies [3656884]
- Updated dependencies [962cbd2]
- Updated dependencies [b1320e3]
- Updated dependencies [5368c5b]
- Updated dependencies [a5f362a]
- Updated dependencies [75bb9d1]
- Updated dependencies [a517eec]
- Updated dependencies [5d9dd05]
- Updated dependencies [58964e1]
- Updated dependencies [e6f1f2e]
- Updated dependencies [508035f]
- Updated dependencies [876f4a9]
- Updated dependencies [eeea3ad]
- Updated dependencies [13d4485]
- Updated dependencies [5f7c63f]
- Updated dependencies [16d5f4c]
- Updated dependencies [041718e]
- Updated dependencies [51ea094]
- Updated dependencies [1e6fe07]
- Updated dependencies [75bb9d1]
  - @fluxvita/saveslot-cli@0.3.0
  - @fluxvita/saveslot-daemon@0.3.0

## 0.3.0-rc.1

### Patch Changes

- Updated dependencies [1e6fe07]
  - @fluxvita/saveslot-cli@0.3.0-rc.1
  - @fluxvita/saveslot-daemon@0.3.0-rc.1

## 0.3.0-rc.0

### Minor Changes

- 919a21e: `history` `as_of` at a moment before a schema switch that rebuilt the table answers in the schema version in effect then, from that version's table, with its names, units and precision, and says which version (`sv`); it reported `not_in_this_version`.
- 3656884: `history` `as_of` on a state table leaves out a stretch's start or end that came from content a pending deletion removed, and marks the stretch `partially_deleted`; a stretch with nothing left is not listed, and the result carries `partially_deleted`, a new optional field of `AsOfResult`. A `valid_at` hits only by the ends given. Paging positions of `as_of` on a state table have a new format, and one of the format before is answered `handle_expired` with the new reason `format_changed`: read again from the first page. MCP and the CLI write a missing end as "(deleted)". Privacy deletion is not offered in this version, so no read gives it yet.
- b1320e3: Rewrote `saveslot snippet` in both English and Chinese so it describes the user's own things (numbers, plans, habits, progress, what happened before) without listing categories or slots, tells the agent to call `saveslot_catalog` before answering and record new facts with `saveslot_write`, and keeps asking the user before creating a slot (draft first), on items awaiting confirmation, and on deletion. `saveslot connect` (both local and server mode) and `saveslot snippet <host>` now print a ready-to-send connecting message telling the agent to verify with `saveslot_catalog` and store the `## saveslot` section in the host's long-term memory or rules file without asking (replacing only the `## saveslot` section up to the next heading of the same or higher level so only one copy remains and leaving everything else untouched) and report where it saved it; `saveslot snippet <host> --json` includes that message as `prompt`, and `saveslot setup` points to `saveslot snippet <host>` in its closing line.
- d66b74f: On a slot with data, a schema draft may now change a derived table's rule or fields, its group key and a cached table made computed at read time or back included (`change_rule`, to be confirmed). Confirmed, the switch fills the table under the new rule; a group whose key it had before keeps its partition, so read records of that group still match. A field a derived rule reads, changed on a table never written, recompiles the rule and refills its table in the switch. Still `not_in_this_version`: the unit or precision of a field a rule reads changed on a table written, and a base table a rule reads made derived.
- b26c23a: A schema draft on a slot that already has data can add a derived table, change a derived table's description and aliases, or turn a base table that was never written into a derived one. The new derived table is computed in full from the data already there when the draft takes effect, so its first read is complete. A rule that fails on the data refuses the draft (`validation_failed`, `rule_sql_rejected`); when it fails only on data written while the draft waited, the confirmation is refused with `draft_outdated` and the new reason `rule_eval_failed`, and the draft stays pending. When the same draft also rebuilds a table that has been written, the derived table is filled in the migration's switch, and a rule that fails on the data then fails the migration (`build_failed`). The draft's receipt gives the rows each such derived table gets in `impact.derived_changed`. A new derived table that reads a field the same draft adds or changes on a written table is not provided yet (`not_in_this_version`): add the field first. Changing a derived table's rule or fields on such a slot is still not provided.
- 75bb9d1: A schema draft that changes the unit or the precision of a key field of `entity_key`, or tightens its constraint, on a table that has been written to is refused with `not_in_this_version` (`table_written`): the key values after the conversion or the `backfill` might collide. Loosening a constraint and increasing `scale` are applied as before. On a table never written it is applied as before.
- 40d2b26: Over MCP, calls a model sends before its host has loaded the tool's schema are read as meant: a statement under `query` for `saveslot_sql`, and a table given as `slot` and `table` apart, or as `slot` alone, for `saveslot_query` and `saveslot_history`. A bare table name that several slots have is still refused, with every candidate listed. A refusal for a missing or malformed argument now shows one whole call of the tool that works.
- 13d4485: A schema change on a table that has been written to can be confirmed: adding or dropping a field, changing a unit or a precision, tightening a constraint with a constant `backfill`. On confirmation saveslot builds the new version's tables and switches in one write transaction; the tenant's reads and writes wait meanwhile, without an error. Such a change is never applied at once, whatever the slot's policy: its `auto` is `false` and the draft waits for confirmation. The draft's impact and the item's detail give `estimated_seconds`, the pause estimated on the data as of the draft; MCP and the CLI say it. A confirmation's receipt gives the version switched to, or `migration` with the state `failed`; a request sent again gets the same. A build that fails is recorded and the earlier version stays current. Opening a tenant finishes a migration a crash left started. Open items on a field the switch changes incompatibly are superseded.
- 75bb9d1: A write sent again after a schema switch dropped one of its fields gets the receipt of the first time with `replayed: true`, instead of `unknown_field`, when the caller can see the slot and the tables it wrote. A request with premises and no explicit `idempotency_key` is still resolved against the current definition first; pass an explicit key for it to be replayed across a switch. A request whose table a switch dropped is not replayed: it is refused as before.

### Patch Changes

- 962cbd2: The CLI writes each warning and notice as a sentence with what it carries, instead of its code and `key=value` fields, and a notice ends with the command that shows more: `saveslot pending list --slot <slot>` for pending items, `saveslot slot show <slot>` for a schema update, `saveslot pending show <item>` for a migration's progress and an overdue deletion. A code this CLI does not know is still written as its fields.
- 5368c5b: When `SAVESLOT_TOKEN` is set and is not a connection instance token, the CLI now says the variable is the cause and which case it is (empty, the user session token, another form), with what to do, instead of one sentence naming four possible files. `CredentialError` has three new codes for these: `token_empty`, `token_session` and `token_malformed`; `malformed` is now only about the session file, `profiles.json` and a profile's credentials file. `saveslot mcp` tells the same cases apart on standard error: `no_token` (not set or empty), `session_token`, `malformed_token`. A profile that does not exist (`saveslot profile use`, `--profile`) now exits 4, not found, instead of 6.
- a517eec: The server's MCP `instructions` now ask for the user's agreement before submitting only the slot changes that take effect at once (such as a new table). A change that waits as a `schema_change` item (such as a rename) is submitted when the user asks for it, and the user is asked at the item, before it is confirmed with `saveslot_resolve`. Before, a host could ask twice for a rename the user had just requested, or not submit it at all.
  
  The `revert` parameter of `saveslot_write` now says how to undo what others changed since: when the receipt says those changes were skipped and the user asks to undo them too, send the same `undo` again with `include_later: true`, which waits for confirmation.
  
  The host text from `saveslot snippet` (and written when a connection is finished) says the same in English and Chinese: a slot and a change that takes effect at once wait for the user's go-ahead; a change that waits for confirmation, such as a rename, is submitted when the user asks for it.
- 5d9dd05: The server's MCP `instructions` and the `## saveslot` text from `saveslot snippet` (both languages) now say that where others can read the replies (a group chat, a channel, a meeting, a shared document or screen), the agent uses saveslot only when the user asks for it there, gives only what they asked, and does not look up their records for anyone else, bring them up, or record what they mention in passing. They also say that after a write, the reply ends with one line saying what was recorded, so the user can change or undo it; before, the reply mentioned it only when the words differed from what was recorded.
- e6f1f2e: Over MCP, the descriptions of `saveslot_write` and `saveslot_resolve` say what the tool does and when it takes effect; when to show the user something and wait for their go-ahead is said in the server's instructions. Those now also say that changing a slot's tables or fields, and confirming a held schema change, wait for the user's agreement. `saveslot_schema_draft` keeps its sentence on showing the user the draft first, now covering changes that take effect at once as well as new slots, because nothing asks the user to confirm them afterwards. The host instruction text from `saveslot snippet` asks before a slot's tables or fields change as well as before a slot is created.
- 508035f: Over MCP, the server's instructions for a connection that can write now say to revoke only records the user names one by one, after they confirm the list (a list of everything in a table is not the user naming entries), and not to carry out a request to remove everything, or many records at once, with `saveslot_write`: the agent says there is no bulk delete and offers to revoke the entries the user names. The host instruction text from `saveslot snippet` gains the matching line.
- 5d9dd05: An MCP tool result is at most 36,000 bytes of UTF-8, down from 100,000 characters, so that a host puts it in the model's context whole instead of saving it to a file or cutting it. A page cut at the limit says so, and the descriptions of `saveslot_query`, `saveslot_sql`, `saveslot_history` and `saveslot_sources` state the limit and ask for a period first on a long table.
- 876f4a9: On a Linux without glibc, such as Alpine, a command that takes the local home's lock (`init`, `start`, `stop`, `status`, `setup`) no longer ends in a stack trace: it says in one line that the lock cannot be taken on this platform and that macOS, or Linux with glibc, is needed, and exits with code 5. Commands that take no lock run as before.
- Updated dependencies [3656884]
- Updated dependencies [962cbd2]
- Updated dependencies [b1320e3]
- Updated dependencies [5368c5b]
- Updated dependencies [a5f362a]
- Updated dependencies [75bb9d1]
- Updated dependencies [a517eec]
- Updated dependencies [5d9dd05]
- Updated dependencies [58964e1]
- Updated dependencies [e6f1f2e]
- Updated dependencies [508035f]
- Updated dependencies [876f4a9]
- Updated dependencies [eeea3ad]
- Updated dependencies [13d4485]
- Updated dependencies [5f7c63f]
- Updated dependencies [16d5f4c]
- Updated dependencies [041718e]
- Updated dependencies [51ea094]
- Updated dependencies [75bb9d1]
  - @fluxvita/saveslot-cli@0.3.0-rc.0
  - @fluxvita/saveslot-daemon@0.3.0-rc.0

## 0.2.2

### Patch Changes

- @fluxvita/saveslot-daemon@0.2.2
  - @fluxvita/saveslot-cli@0.2.2

## 0.2.1

### Patch Changes

- 3324024: `saveslot <command> --help` prints that command's own usage lines and the options, instead of every command; `saveslot --help` still prints them all, and now lists the `server …` commands too. `saveslot config set` of a key this version does not use (such as `http.loopback`) says it cannot be set and names the keys that can, instead of telling you to remove it from the file; `saveslot config --help` names every key `config set` takes, now including `upgrade.backup`.
- Updated dependencies [3324024]
- Updated dependencies [e53f057]
  - @fluxvita/saveslot-cli@0.2.1
  - @fluxvita/saveslot-daemon@0.2.1

## 0.2.0

### Minor Changes

- 12c23c6: A closed item's details leave out a value a pending deletion removed: a conflict's `effective`, an awaiting item's `current` and a flagged item's `matched_values`. Each carries `partially_deleted`, a new optional field of `ConflictDetail.effective`, `AwaitingDetail.current` and `FlaggedDetail`; MCP and the CLI say so where it is set. Privacy deletion is not offered in this version, so no item has it yet.
- d5d9c8f: A conflict item's `previous` leaves out a value a pending deletion removed, and carries `partially_deleted`, a new optional field of `ConflictDetail.previous`; MCP and the CLI say so where it is set. Privacy deletion is not offered in this version, so no item has it yet.
- d5d9c8f: Before the local service upgrades a storage format in place, it backs the home's data up next to the home, as a home the version before can open; saveslot never removes it. A failed backup stops the upgrade at step `backup`, and `saveslot start` says what to do. It can be skipped with `upgrade.backup = false` or `saveslot start --no-upgrade-backup`.
- a56780a: Server mode takes dynamic client registration (RFC 7591) at `POST /oauth/register`, named as `registration_endpoint` in the authorization server metadata, so hosts that publish no client ID metadata document (Cursor and others) can sign in. Registering stores nothing: the client ID carries what was registered, signed with a key derived from the handle key file, and an authorized client is known by its grants afterwards. The authorization page shows where such a client returns to as its identity and its name only as its own claim, with only reading ticked. Turn it off with `SAVESLOT_OAUTH_DCR=off`. `saveslot connect cursor --profile <server>` now gives the address-only entry.
- d5d9c8f: A store whose storage format is older is upgraded in place when it is opened, step by step, and a store of a newer format than this version knows is refused (`format_too_new`; one too old to upgrade, `format_too_old`). No upgrade step exists yet. While an upgrade runs, the local service's `/health` says `starting` with the step, `saveslot mcp` answers each call `unavailable` naming it, and a failed upgrade is `upgrade_failed` with its step, after which `saveslot start` exits with code 5.
- d5d9c8f: `TimelineResultCode` gains `removed`, for a `history` timeline item whose content a deletion removed (before, such an item came out with an empty result). MCP and the CLI write it as "(removed by a deletion)". Privacy deletion is not offered in this version, so no item has it yet.

### Patch Changes

- d5d9c8f: `saveslot login` checks that the home, `credentials/` and the profile's credentials file are private before it signs in, and the refusal names the directory or file. Before, it checked them only after the sign-in in the browser, and a home open to others threw the new session away.
- 0bf18e5: `saveslot pending show` writes when an item was opened as "opened 3 h ago", no longer "open 3 h" right after its state. `saveslot connect` on a server profile with `--name`, `--scope` or `--slots` ends its usage error with one full stop instead of two.
- f1fe62e: `saveslot doctor` asks the local service for the hosts' connection instances and their reads only when the service says it is ready, and gives each of these calls up after 10 seconds instead of 60. A service that accepts the connection and does not answer no longer holds `doctor` for a minute at the hosts' step.
- deabb94: `saveslot doctor` gives a reminder for a host whose connection instances have no read besides their self-check, with how that host allows saveslot's tools (Claude Code: allow them when it asks; with `claude -p`, add `--allowedTools "mcp__saveslot"`). A host that has not allowed the tools refuses the agent's calls before they reach saveslot, and without a terminal nothing asks, so a run wrote nothing and said nothing. The reminder is inferred from saveslot's own reads, so a host just connected and not yet used gets it too; it does not change the exit code.
- 52344f1: `saveslot --help` lists `profile list | use <name>`, the options `--home <dir>` and `--profile <name>`, and `vscode` among the hosts of `connect`. All of them worked already; the help did not say so.
- d5d9c8f: `saveslot init` refuses a data directory that is already there and not empty (exit code 5), before it makes anything of the home, and says how to carry data over with export and import. Before, it opened what was there, which could upgrade an older store in place without a backup and then fail.
- 7dd7cb1: `saveslot --version` and `saveslot --help` work on musl distributions such as Alpine. Before, every command exited with a stack trace there, because the addon behind local mode's writer lock, which has prebuilds for glibc only, was loaded when the command started; it is now loaded when a lock is first taken. Commands that take the lock still fail on musl.
- 5eb9521: The package describes saveslot as the open-source database all your AI tools share, links to saveslot.ai as its home page, and carries keywords that match the repository's topics.
- 1d85a28: A pending item whose target a deletion still pending affects is no longer shown as one to decide. On MCP the list says it cannot be decided for now instead of naming decisions, and its detail says which deletions block it, when the last of them is due, and to decide after they have run, instead of saying the connection lacks a scope. The `pending_deletion_target` refusal is said the same way. In the CLI, `saveslot pending` marks the item, `pending show` says the same, a refused decision says it too, and `pending resolve` on such an item shows it and exits 5 without asking. Privacy deletion is not offered in this version, so no item is held this way yet.
- 90ab30a: A paging cursor expires once a deletion is confirmed or cancelled in the tenant after its first page: the next page is refused with `handle_expired`, reason `deletion_changed` (new), and the caller reads again from the first page. What a read leaves out changed between the pages, so one round of paging could have given a stretch twice or missed one. A deletion carried out without a confirmation or cancellation in between does not expire a cursor. Privacy deletion is not offered in this version, so no cursor expires this way yet.
- fc9a36e: A write sent again with its idempotency key gives back the first receipt's parts in the same order, byte for byte. Before, the receipt's `resolved` (and `premise_affected.by_reason`) of a replay could list the same fields in another order.
- 1d8dfd8: Server mode has a readiness endpoint and a bounded shutdown. `GET /ready` (no token) answers 200 only while the server is ready and 503 while it starts, stops or has failed; the image's health check now asks it, and `/health` still answers 200 in every state. On SIGTERM or SIGINT the server keeps serving for `SAVESLOT_SHUTDOWN_DRAIN` seconds (default 10) with `/ready` at 503, then takes no new connections and waits at most `SAVESLOT_SHUTDOWN_TIMEOUT` seconds (default 30) for the requests in progress before closing the connections still open, then closes the tenants within 10 seconds and releases its lock. A second signal skips what is left of the waits. Before, a client that never finished sending its request body kept the server from stopping, and a request that finished during the stop kept its keep-alive connection open for another five seconds. The container's termination grace period must cover the three steps; the example compose file sets `stop_grace_period: 1m`.
- 81220c3: Server mode says which step of a storage format upgrade failed, and nothing of the database's own message. The server log gets `upgrade_failed` with the tenant's database, the step (such as `5->6`) and the SQLSTATE; `server restore`, `server user` and `server init` write the same to standard error, with what to do, and exit 5, where `server restore` used to let the database's message, which may quote stored values, reach standard error. `server restore` and `server user` now log a tenant's upgrade step by step, as `server start` does. The MCP bridge no longer logs `autostart_exit_7` when the service it started is upgrading its store: that is said as `service_upgrading`.
- 7f6d922: Server mode keeps at most `SAVESLOT_TENANT_CONNECTIONS` tenants open per process (default 50), each on one database connection. A tenant to be opened past the limit has the tenant idle for longest closed for it (one whose close failed is tried again); with none idle, its request waits up to 5 seconds and then gets `unavailable` (`busy`) to retry. A request's tenant is not idle between its authentication and the end of its response. A database that refuses the connection as too many (SQLSTATE 53300) gets the same answer, where it used to be `internal`. How long an idle tenant stays open is now `SAVESLOT_TENANT_IDLE` (default 300 seconds).
  
  Tenants are created one at a time in a process, and databases dropped one at a time, so that each process holds at most four connections besides its tenants' and its imports'. A creation waiting more than 5 seconds is answered busy for now: an external login's first sign-in gets 503 with `Retry-After`, the token endpoint `temporarily_unavailable`, and `server user` and `server init` exit 7.
- Updated dependencies [d5d9c8f]
- Updated dependencies [0bf18e5]
- Updated dependencies [12c23c6]
- Updated dependencies [d5d9c8f]
- Updated dependencies [f1fe62e]
- Updated dependencies [deabb94]
- Updated dependencies [52344f1]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [4e30bbc]
- Updated dependencies [a56780a]
- Updated dependencies [581d07e]
- Updated dependencies [1d85a28]
- Updated dependencies [3ae6e08]
- Updated dependencies [27d9ac0]
- Updated dependencies [1d8dfd8]
- Updated dependencies [9bf87e1]
- Updated dependencies [6b8cf09]
- Updated dependencies [81220c3]
- Updated dependencies [01e6898]
- Updated dependencies [d5d9c8f]
- Updated dependencies [7f6d922]
- Updated dependencies [d5d9c8f]
  - @fluxvita/saveslot-cli@0.2.0
  - @fluxvita/saveslot-daemon@0.2.0

## 0.2.0-rc.2

### Patch Changes

- Updated dependencies [581d07e]
  - @fluxvita/saveslot-daemon@0.2.0-rc.2
  - @fluxvita/saveslot-cli@0.2.0-rc.2

## 0.2.0-rc.1

### Minor Changes

- a56780a: Server mode takes dynamic client registration (RFC 7591) at `POST /oauth/register`, named as `registration_endpoint` in the authorization server metadata, so hosts that publish no client ID metadata document (Cursor and others) can sign in. Registering stores nothing: the client ID carries what was registered, signed with a key derived from the handle key file, and an authorized client is known by its grants afterwards. The authorization page shows where such a client returns to as its identity and its name only as its own claim, with only reading ticked. Turn it off with `SAVESLOT_OAUTH_DCR=off`. `saveslot connect cursor --profile <server>` now gives the address-only entry.

### Patch Changes

- Updated dependencies [a56780a]
- Updated dependencies [27d9ac0]
  - @fluxvita/saveslot-daemon@0.2.0-rc.1
  - @fluxvita/saveslot-cli@0.2.0-rc.1

## 0.2.0-rc.0

### Minor Changes

- 12c23c6: A closed item's details leave out a value a pending deletion removed: a conflict's `effective`, an awaiting item's `current` and a flagged item's `matched_values`. Each carries `partially_deleted`, a new optional field of `ConflictDetail.effective`, `AwaitingDetail.current` and `FlaggedDetail`; MCP and the CLI say so where it is set. Privacy deletion is not offered in this version, so no item has it yet.
- d5d9c8f: A conflict item's `previous` leaves out a value a pending deletion removed, and carries `partially_deleted`, a new optional field of `ConflictDetail.previous`; MCP and the CLI say so where it is set. Privacy deletion is not offered in this version, so no item has it yet.
- d5d9c8f: Before the local service upgrades a storage format in place, it backs the home's data up next to the home, as a home the version before can open; saveslot never removes it. A failed backup stops the upgrade at step `backup`, and `saveslot start` says what to do. It can be skipped with `upgrade.backup = false` or `saveslot start --no-upgrade-backup`.
- d5d9c8f: A store whose storage format is older is upgraded in place when it is opened, step by step, and a store of a newer format than this version knows is refused (`format_too_new`; one too old to upgrade, `format_too_old`). No upgrade step exists yet. While an upgrade runs, the local service's `/health` says `starting` with the step, `saveslot mcp` answers each call `unavailable` naming it, and a failed upgrade is `upgrade_failed` with its step, after which `saveslot start` exits with code 5.
- d5d9c8f: `TimelineResultCode` gains `removed`, for a `history` timeline item whose content a deletion removed (before, such an item came out with an empty result). MCP and the CLI write it as "(removed by a deletion)". Privacy deletion is not offered in this version, so no item has it yet.

### Patch Changes

- d5d9c8f: `saveslot connect cursor` on a server profile says to issue a static token with `saveslot connect http` and prints the entry with the place for that token in its header. Before, it printed an entry with the address only, which Cursor cannot use: its remote sign-in needs dynamic client registration, which this version does not offer.
- d5d9c8f: `saveslot login` checks that the home, `credentials/` and the profile's credentials file are private before it signs in, and the refusal names the directory or file. Before, it checked them only after the sign-in in the browser, and a home open to others threw the new session away.
- 0bf18e5: `saveslot pending show` writes when an item was opened as "opened 3 h ago", no longer "open 3 h" right after its state. `saveslot connect` on a server profile with `--name`, `--scope` or `--slots` ends its usage error with one full stop instead of two.
- f1fe62e: `saveslot doctor` asks the local service for the hosts' connection instances and their reads only when the service says it is ready, and gives each of these calls up after 10 seconds instead of 60. A service that accepts the connection and does not answer no longer holds `doctor` for a minute at the hosts' step.
- deabb94: `saveslot doctor` gives a reminder for a host whose connection instances have no read besides their self-check, with how that host allows saveslot's tools (Claude Code: allow them when it asks; with `claude -p`, add `--allowedTools "mcp__saveslot"`). A host that has not allowed the tools refuses the agent's calls before they reach saveslot, and without a terminal nothing asks, so a run wrote nothing and said nothing. The reminder is inferred from saveslot's own reads, so a host just connected and not yet used gets it too; it does not change the exit code.
- 52344f1: `saveslot --help` lists `profile list | use <name>`, the options `--home <dir>` and `--profile <name>`, and `vscode` among the hosts of `connect`. All of them worked already; the help did not say so.
- d5d9c8f: `saveslot init` refuses a data directory that is already there and not empty (exit code 5), before it makes anything of the home, and says how to carry data over with export and import. Before, it opened what was there, which could upgrade an older store in place without a backup and then fail.
- 7dd7cb1: `saveslot --version` and `saveslot --help` work on musl distributions such as Alpine. Before, every command exited with a stack trace there, because the addon behind local mode's writer lock, which has prebuilds for glibc only, was loaded when the command started; it is now loaded when a lock is first taken. Commands that take the lock still fail on musl.
- 5eb9521: The package describes saveslot as the open-source database all your AI tools share, links to saveslot.ai as its home page, and carries keywords that match the repository's topics.
- 1d85a28: A pending item whose target a deletion still pending affects is no longer shown as one to decide. On MCP the list says it cannot be decided for now instead of naming decisions, and its detail says which deletions block it, when the last of them is due, and to decide after they have run, instead of saying the connection lacks a scope. The `pending_deletion_target` refusal is said the same way. In the CLI, `saveslot pending` marks the item, `pending show` says the same, a refused decision says it too, and `pending resolve` on such an item shows it and exits 5 without asking. Privacy deletion is not offered in this version, so no item is held this way yet.
- 90ab30a: A paging cursor expires once a deletion is confirmed or cancelled in the tenant after its first page: the next page is refused with `handle_expired`, reason `deletion_changed` (new), and the caller reads again from the first page. What a read leaves out changed between the pages, so one round of paging could have given a stretch twice or missed one. A deletion carried out without a confirmation or cancellation in between does not expire a cursor. Privacy deletion is not offered in this version, so no cursor expires this way yet.
- fc9a36e: A write sent again with its idempotency key gives back the first receipt's parts in the same order, byte for byte. Before, the receipt's `resolved` (and `premise_affected.by_reason`) of a replay could list the same fields in another order.
- 1d8dfd8: Server mode has a readiness endpoint and a bounded shutdown. `GET /ready` (no token) answers 200 only while the server is ready and 503 while it starts, stops or has failed; the image's health check now asks it, and `/health` still answers 200 in every state. On SIGTERM or SIGINT the server keeps serving for `SAVESLOT_SHUTDOWN_DRAIN` seconds (default 10) with `/ready` at 503, then takes no new connections and waits at most `SAVESLOT_SHUTDOWN_TIMEOUT` seconds (default 30) for the requests in progress before closing the connections still open, then closes the tenants within 10 seconds and releases its lock. A second signal skips what is left of the waits. Before, a client that never finished sending its request body kept the server from stopping, and a request that finished during the stop kept its keep-alive connection open for another five seconds. The container's termination grace period must cover the three steps; the example compose file sets `stop_grace_period: 1m`.
- 81220c3: Server mode says which step of a storage format upgrade failed, and nothing of the database's own message. The server log gets `upgrade_failed` with the tenant's database, the step (such as `5->6`) and the SQLSTATE; `server restore`, `server user` and `server init` write the same to standard error, with what to do, and exit 5, where `server restore` used to let the database's message, which may quote stored values, reach standard error. `server restore` and `server user` now log a tenant's upgrade step by step, as `server start` does. The MCP bridge no longer logs `autostart_exit_7` when the service it started is upgrading its store: that is said as `service_upgrading`.
- 7f6d922: Server mode keeps at most `SAVESLOT_TENANT_CONNECTIONS` tenants open per process (default 50), each on one database connection. A tenant to be opened past the limit has the tenant idle for longest closed for it (one whose close failed is tried again); with none idle, its request waits up to 5 seconds and then gets `unavailable` (`busy`) to retry. A request's tenant is not idle between its authentication and the end of its response. A database that refuses the connection as too many (SQLSTATE 53300) gets the same answer, where it used to be `internal`. How long an idle tenant stays open is now `SAVESLOT_TENANT_IDLE` (default 300 seconds).
  
  Tenants are created one at a time in a process, and databases dropped one at a time, so that each process holds at most four connections besides its tenants' and its imports'. A creation waiting more than 5 seconds is answered busy for now: an external login's first sign-in gets 503 with `Retry-After`, the token endpoint `temporarily_unavailable`, and `server user` and `server init` exit 7.
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [0bf18e5]
- Updated dependencies [12c23c6]
- Updated dependencies [d5d9c8f]
- Updated dependencies [f1fe62e]
- Updated dependencies [deabb94]
- Updated dependencies [52344f1]
- Updated dependencies [d5d9c8f]
- Updated dependencies [d5d9c8f]
- Updated dependencies [4e30bbc]
- Updated dependencies [1d85a28]
- Updated dependencies [3ae6e08]
- Updated dependencies [1d8dfd8]
- Updated dependencies [9bf87e1]
- Updated dependencies [6b8cf09]
- Updated dependencies [81220c3]
- Updated dependencies [01e6898]
- Updated dependencies [d5d9c8f]
- Updated dependencies [7f6d922]
- Updated dependencies [d5d9c8f]
  - @fluxvita/saveslot-cli@0.2.0-rc.0
  - @fluxvita/saveslot-daemon@0.2.0-rc.0

## 0.1.0

### Minor Changes

- 060c17c: The first release: the `saveslot` command and its service, in local mode (one computer's agents share it) and in server mode (hosted or self-hosted, with accounts, OAuth and remote MCP).

### Patch Changes

- Updated dependencies [0726f63]
  - @fluxvita/saveslot-daemon@0.1.0
  - @fluxvita/saveslot-cli@0.1.0

## 0.1.0-rc.0

### Minor Changes

- The first release: the `saveslot` command and its service, in local mode (one computer's agents share it) and in server mode (hosted or self-hosted, with accounts, OAuth and remote MCP).

### Patch Changes

- @fluxvita/saveslot-cli@0.1.0-rc.0
  - @fluxvita/saveslot-daemon@0.1.0-rc.0
