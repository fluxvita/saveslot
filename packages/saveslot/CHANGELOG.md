# @fluxvita/saveslot

## 0.6.0-rc.0

### Minor Changes

- 7ab7f05: `saveslot activity list` and `saveslot activity tables <slot>` read `activity` from the command line: the operations after a position (who, when, which tables), and which of a slot's tables changed after one. `activity list --follow` reads on as operations come, with long polls; with `--json` it writes one NDJSON line per entry, carrying the position to read on from after a break. A position a restore or an import invalidated ends it with exit code 3, and an error that can be retried is waited out. `saveslot connection list` shows when a connection last called `activity`. The client has `activity` and `activityTables`.
- 8e98aca: `activity` over HTTP, with long polling. `GET /v1/activity` reads the operation feed and `GET /v1/slots/{slot}/activity/tables` the tables of a slot changed after a position; a position in the query string is written `<seq>:<restore_count>`, and `after` also takes `end`. With `wait_ms` above 0 (up to 30,000), a feed that finds nothing new waits for an operation that gives it an entry, or the timeout, holding no lock and no database connection meanwhile; each read after a wake-up authenticates again. Waits are bounded per process: two a connection, four for the user's sessions together, eight a tenant, with room kept for the user's own; one more is answered `rate_limited` (`busy`) with `Retry-After: 1`. In server mode the bounds are set with `SAVESLOT_ACTIVITY_WAITERS_PER_CONNECTION`, `SAVESLOT_ACTIVITY_WAITERS_PER_USER` and `SAVESLOT_ACTIVITY_WAITERS_MAX`, and a wait checks again every `SAVESLOT_ACTIVITY_RECHECK_SECONDS` (default 2; 0 turns it off for a single process) for commits made by other processes. When the service starts to stop, each waiting call is answered at once. `activity`'s `next_position` is now given in its answers as it is, not dropped. A tenant store can tell listeners the head events each write appended once it commits (`listen`).
- 2b37113: A new read operation, `activity`, tells which operations happened after a position, by whom and touching which tables, without reading any row or value: its `feed` mode reads on from a position that never expires (`{seq, restore_count}`), and its `tables` mode lists which tables of one slot changed after a position. A connection sees only the slots in its range and its own range changes; a whole slot's deletion and a removed slot show as the contract says. It needs `saveslot.read` and is not recorded in the read records. `catalog` at the list level now says who the caller is (`caller`), and `connections.list` gives each connection's `last_activity_at`, the moment it last called `activity`. The storage format goes to 8: a store is upgraded in place when it is opened, filling the new tables from the log. Waiting for new operations (`wait_ms` above 0) and the HTTP endpoints come later.
- d2cac66: `artifact.get` refuses parameters (`params` other than an empty object) given without `evaluate` with `invalid_argument` (`malformed`, `param: "params"`), before anything is read, instead of ignoring them. Callers that sent `params` without `evaluate` (MCP `artifact_get`, HTTP `GET /v1/artifacts/{id}?params=…`) are now refused: drop the parameters, or add `evaluate`. Over MCP, the note that the parameters were not applied is gone with it. The CLI already refused `--param` without `--eval`.
- 0824d6e: An Artifact's summary now carries `slot_name`, the name its slot has now, filled when it is read and not stored, so it follows a rename. `artifact_list`, `artifact_get` and `saveslot artifact list` write the slot by name beside its ID. An Artifact whose slot was removed has no `slot_name` and is shown by the slot's ID, as before.
- 765d384: `catalog` at the list level takes `counts`: with `true`, each slot gets `counts: {rows, pending}`, the rows of its base tables as the table level's profile counts them and the pending items the caller can see as `pending`'s default list counts them; `GET /v1/slots` and `GET /v1/slots/{slot}` take it too. Each table of the list, and of the table level, carries its `table_id`. `query` takes `row` (event and timeless tables) or `entity` (state tables) to read that one row or entity, with `where` and the other conditions; one that does not exist, is in another table or is revoked gives empty rows, and giving both is `invalid_argument` (`mutually_exclusive`). A derived or linked table refuses them. The MCP tools do not take these parameters.
- 4a2fe2f: `connections.list` gives each connection's `last_used_at`: the later of the recorded instant of its last operation in the log and the instant of its last read record (reads made for an Artifact, its evaluation and trial run, included), worked out when listed; nothing is written when a request is authenticated. The self-check of `saveslot connect`, a connection's revocation of itself, requests refused, calls that read no data (such as MCP's `tools/list`) and `activity` do not count; a revoked or disabled connection keeps its last use. Only read records still kept count, so after a whole slot's deletion or an import a connection that was used can be listed without it. In local mode a read counts once the read buffer is flushed, so it can lag by up to one flush interval. `saveslot connection list` shows it as "last used". Storage format 8 adds an index of the log's head events by actor for it, built from the log when a store of format 7 is upgraded.
- 36156ed: A `sql` result column that is a declared field taken as it is now carries that field's display name, `columns[].label`, and so does an Artifact query's outcome: a plain reference under the field's own name, a column of `*`, or one passed out of a subquery or CTE unchanged. Expressions, aggregates, renamed columns, set operations, system columns and linked tables' fields have none.
- 3473ff6: Display names show where people and agents read a schema. MCP `slot_describe` and `saveslot slot describe` write each table's and field's `label` after its aliases, every language, inside the untrusted boundary; `slot_list` and `record_sql` do not. The built-in guide on writing a schema document says what a display name is and that it is handed back as it is (left out, it is removed), and `slot_change`'s parameter says to keep it. A `label_invalid` refusal says which rule was broken, over MCP and in the CLI. The CLI's starter templates carry Chinese and English display names, so an export holding a slot made with `saveslot slot create --template` cannot be imported by 0.5.x; a slot made from a document without `label` is not affected. An Artifact owner's `etag` now covers the referenced slot's schema version, so that a change of display names alone is never answered "not modified" whatever the write position comes to cover (today the log's end already moves with it); every owner `etag` changes once, and the first check after the upgrade evaluates.
- 4a6bd37: Tables and fields can carry a display name, `label`: a name for people to read, one per language, such as `{"zh-CN": "跑步记录", "en": "Runs"}`, apart from `aliases`. It is written in the schema document on base, derived and linked tables and on base and derived fields (a linked table's fields have none yet), checked at compile time (at most 4 languages of the form language, script, region; at most 40 code points each; unique in a slot's tables or a table's fields as a reader of each language picks them), refused with `label_invalid` otherwise, and changed with the new change code `change_labels`, which takes effect at once under the default policy like `change_aliases`; a program that knows the change codes by a fixed list has to allow for it. It is not a name and takes no part in matching words: a request that writes one is refused as an unknown table or field. `catalog` gives it back at every level. A definition with one is compiler 5 and its `schema.compiled` is at `v` = 5, which belongs to event format version 4: an export holding one cannot be imported by 0.5.x. Slots without display names keep their bytes.
- 3fcf2c6: An `internal` error now says when the call certainly changed nothing: `reason: "not_applied"`. It is given to a read, a `write` or a `schema_draft` that committed no write to its tenant's storage before the error, none of them with its COMMIT's outcome unknown. Over MCP such an error says the call changed nothing, instead of asking the agent to read the state back before sending it again. Without the reason, whether the call took effect is still not known: a COMMIT that went unanswered, a write committed before the error, or an operation that also writes outside the tenant's storage.
- 8ee4f58: A query of a linked event table now refuses `valid_at` as a base event table does (`event_table_valid_at`), with an example to read instead: a date as that day's `valid_during`; on a linked table a moment too is given as the day holding it in the slot's time zone, since a condition on the occurrence time alone reads only the default window. On a base event table whose occurrence time is a date, a moment is now given the same way: its condition on the date with a moment was itself refused. Before, a linked event table took `valid_at` as one day, so the same question was answered on one kind of event table and refused on the other. An event has no interval in effect; ask for a day with `valid_during` (over MCP, `valid_from` and `valid_to`).
- 1398447: A user session that creates a slot with the name of a slot whose whole deletion is in its grace period, renames a slot to it, or confirms such a rename, is now told so: `invalid_argument` (`name_pending_deletion`) with the deletion that holds the name and when it is due, so that it can cancel the deletion or wait. Any other caller gets the answer for a name in use, as before. The check comes after the request key and before the document is compiled. The CLI writes which deletion keeps the name and when it is due.
- 49a981c: `pending` takes `summary` at the list level (`GET /v1/pending?summary=true`): each item, closed ones too, gets a line without any field value: the fields involved by their names in the item's version and in the table's order (an awaiting item's proposal and a conflict item's unit, none when a whole row is revoked; a flagged item's `duplicate_keys` group, always), a schema change's number of changes, or a deletion's totals. It does not count as reading the item; the MCP tool still does not take it. A deletion item's details name what it deletes by IDs: its `sources` in the order of its confirmation and its `rows` in the order the confirmation lists them (`k` as a number), at most 50 of each, also once executed or cancelled. A privacy deletion's preview gives `grace_until`, worked out when the preview is given (by its handle too) and not bound by the handle. A schema change's renames carry `from`, the name in the version the draft was written on, in the `schema_draft` receipt and the item's details; MCP and the command line show a rename as "old → new". `sources` (`get`) lists at most 50 entries of `produced`, the earliest by operation, with `produced_total` counting the tables the caller sees; MCP and the command line say how many more were not listed. The contract's `PendingListItem` gives `sv`, and its `SchemaChange`, `DeletionDetail`, `DeletionPreviewResult`, `SourcesGetResult` and `PendingParams` the new fields.
- ea77697: Write receipts and schema draft receipts carry an optional `link` to the viewer's page of what they touched: `slot_create` and `slot_change` link to the slot; `record_write`, `record_undo` and `record_upsert` link to the record when they touched one row or entity, otherwise to the table, otherwise to the slot. MCP and the CLI write it on one line after the first, outside the untrusted boundary, and in local mode, which gives no `link` but the page's address as `path`, write `saveslot open <path>`. A link is built from the configuration and IDs only, never from a name or stored text. A new setting, `SAVESLOT_VIEWER_URL`, checked at start against the shape the surfaces take, gives the base of the viewer's page addresses for a front end of the deployment's own; without it, links use `SAVESLOT_WEB_ORIGIN` when the viewer is on, and there are none when it is off. It is one of the settings every process shares.
- 273fcf4: A moment of record time written without an offset (`2026-11-03T21:05:00`) is now read in the slot's time zone, as writes read one, with a `timezone_assumed` notice: in `history`'s `as_of`, `since` and `until` (`history_as_of`, `history_changes` over MCP; `saveslot history` on the CLI), and in `sources`' `from` and `to` when `slot` is given (`source_find`, `saveslot source find`). Before, such a moment was refused as `malformed`. `sources` without `slot` has no time zone to read it in and still refuses it.
- 9c83dae: A schema draft whose document would not fit `slot_definition`'s result over MCP is refused with `too_large` (`schema_document`, with `limit_bytes` and `actual_bytes`), from every entry alike, when the slot's document now does fit, or the draft creates the slot: an Agent with only MCP could not read such a slot's document back, nor change it. A slot already past the budget is not held to it: tables can still be added to it, and it can be trimmed. The measure is the document as MCP writes it plus a fixed allowance for the lines around it, never less than the text MCP gives. The writing of JSON as written moved from the MCP server to contract-core, unchanged.
- 6a3285d: The outer layer of carrying out a whole slot's deletion: `saveslot slot delete <slot>` shows the slot's deletion preview and asks for the slot's name to confirm it, `--now` with no grace period (`immediate`), `--preview` for the preview and its handle only; `saveslot deletion apply <dc_…>` asks for the slot's name for a whole slot's handle and takes `--now`; the receipt says whether it was deleted and executed, or confirmed with its execution left to due execution. `GET /v1/deletions/overdue` (`deletions.overdue`, the user session's, read without a read record) gives the deletions overdue for physical erasure, either kind, and `saveslot status` and `saveslot doctor` show them with the home's user session, each its kind, its ID, its due time and how long past it, with no slot name; `/health`, which any caller may read, says nothing of them. The client has `deletions.overdue()`. `saveslot deletion apply <dc_…> --now` with a privacy deletion's handle is refused before asking.
- 1390a00: The outer layer of cancelling, reading and listing a whole slot's deletion: `POST /v1/deletions/{id}/cancellation` (`slots.cancel_deletion`) and `GET /v1/deletions?kind=slot` (`slots.list_deletions`), user sessions only; `GET /v1/deletions/{id}` dispatched by the kind of the ID, a whole slot's for user sessions only (any other caller gets the answer of an ID that is no deletion); the client's `slots.cancelDeletion` and `slots.listDeletions`; and `saveslot deletion cancel`, `deletion status` and the new `deletion list` (a user session's), which dispatch by the kind the service gives the ID and name the slot and its ID when asking. `not_found` gains the reason `deletion`, with `use: "resolve_cancel"` when given a privacy deletion's ID. With the user session, `saveslot deletion cancel` now reads the deletion before asking, a privacy deletion's too; with a connection's token it reads nothing first, as before.
- 2471c46: The contract types now describe deleting a whole slot: `deletion_preview` takes `{ kind: "slot", slot_id }` and answers a `SlotDeletionPreviewResult`, `delete` takes `immediate` and answers a `SlotDeleteResult`, and `preview_outdated` carries the new preview typed by its kind. A replayed whole-slot receipt gives what the log records and lists the rest in `omitted`. The error code `migration_in_progress` is new.
- 15d3c43: A web session may call `activity`, its feed and tables modes, read only, and its long poll through `/web/activity` and `/web/slots/{slot}/activity/tables`, so the viewer's open Artifact pages can refresh when the data changes instead of querying again at a fixed interval. Its waiter counts among the user's sessions, as the command line's `--follow` does. An Artifact's evaluation now gives `tables`: the IDs of the tables its queries that succeeded read, as their analysis bound them, linked tables included, each once; the viewer compares them with an `activity` entry's tables to tell whether a write concerns the Artifact, and a renamed table still matches. Connections are given `tables` too: they say which tables the Artifact's own queries read, and nothing of when writes happen.
- caf3d80: The viewer's Artifact pages refresh with the data instead of checking at a fixed interval: the pages open in one browser share one long poll of `activity`, made by one of them and handed to the others (when that page closes, another takes over), so however many are open they hold one waiter. A page evaluates again only for an operation in its Artifact's slot that touches a table its last evaluation read (any write of the slot when that evaluation named no tables), or for a schema change, a slot change or a deletion there. Entries are joined for 2 seconds, and the evaluation sends the `etag` and keeps 30 seconds after the page's last one, so a change shows at most about 30 seconds after it was written. Pages of one browser showing the same Artifact with the same parameters make one evaluation between them and share its result, and a result of another revision makes the page read the Artifact again, keeping the parameters chosen and refusing an edit made on the revision before. Pages of different users share nothing, and in server mode a tab that signs in as another user turns the pages still open into that user's: the viewer sends its CSRF token with its GETs too, and the server refuses with `csrf_mismatch` a GET on `/web/…` whose token is not of the cookie's session (one without the token is answered as before). A page in the background evaluates nothing, and on its return makes one evaluation for what arrived meanwhile; the hourly check for a date that rolled over is skipped in the background too. A restore or an import makes every open page evaluate again, and an expired session ends the poll of its own page only. The auto-refresh menu is gone; the refresh button stays.
- 1d89965: A web session may browse and take the steps that need a person: `catalog`, `query`, `history`, `sources`, `pending`, `reads.list`, `connections.list`, `resolve`, `deletion_preview` and `delete` on `/web`. It is refused, as an operation outside its set and before any idempotency record is looked up, a decision in an item's `user_session_only` (which its `decisions` do not list) and a whole slot's deletion. In server mode an item's details read by a web session carry `confirm_url` when `user_session_only` is not empty, the viewer recorded as its issuer. A web session's reads leave no read record and are no basis for any fallback: a write or a resolution without `ver`, `sv` or `item_ver`, and `since: "my_last_read"`, answer `read_first`; a write it makes does not count as having read the items it meets; and it is given no `schema_updated`. The read audit, a timeline's readers and history's `as_of` by read or task read the read records as before. Reads over `/v1`, MCP and the confirmation page are recorded whatever a request carries.
- d861536: The web viewer adds read-only data browsing, pending item review, and source-based privacy deletion pages:
  
  - **Table records and row details**: read-only record tables with declared-field filters (`where`), column sorting (`order`), cursor pagination, all 13 `Marks` and 5 `InputMarks` badges linked to `/pending/{item_id}`, single-record pages (`/slots/{slot_id}/tables/{table_id}/rows/{id}`) with `history.timeline` and `history.as_of` snapshots, a source detail drawer (`/web/sources/{id}`), and manual-refresh activity banners backed by `/web/activity` long polling.
  - **Pending items and human steps**: `/pending` lists items using value-free summaries (`summary: true`) without inline resolve actions; `/pending/{item_id}` renders full details for `awaiting_confirmation`, `conflict`, `flagged`, `schema_change`, and `deletion` items, submits viewer-eligible decisions with `item_ver` binding (handling `confirmation_mismatch`, `item_closed`, `insufficient_scope`, and non-switching schema migrations), and directs `user_session_only` decisions to the confirmation page (server mode) or the CLI command (local mode).
  - **Privacy deletion by source**: the source detail drawer opens an unpaged privacy deletion preview showing affected rows, Artifacts, and downstream effects (including writes taking effect, rows removing other writers' data, and cleared summary groups) with an informational grace-period countdown, explicit re-confirmation after `preview_outdated`, clear handling of `preview_refused` and unsupported deletion shapes, and cancellation during the grace period.
- 591bc7f: A whole slot can be deleted with everything recorded of it. `saveslot slot delete <slot>` shows what goes and asks for the slot's name; the deletion can be cancelled within its grace period (`saveslot deletion cancel`), or carried out at once with `--now`; `saveslot deletion list` and `saveslot deletion status` show whole-slot deletions, and `saveslot status` and `saveslot doctor` show deletions overdue for physical erasure. Over HTTP: `deletion_preview` with `kind: "slot"`, for any caller with `saveslot.delete`; and, for user sessions only, `delete` of its handle (with `immediate`), `slots.cancel_deletion`, `slots.list_deletions`, `slots.deletion_status` and `deletions.overdue`. Over MCP, `deletion_preview` takes `slot_id` to preview a whole slot's deletion; only the user confirms it. The deletion register keeps whole-slot entries, a restore makes such deletions up in the log, and an import takes them. Tenants write whole-slot deletions only at storage format 8.
  
  Read records written before 0.6.0 of a `pending` list or of `sources`, when a whole slot is deleted, stay, with the parts of that slot taken out: they hold no content of the slot; `task` is a label the caller gave itself and stays as it was. A restricted SQL read that also read other slots keeps its structural fingerprint as it was: it still holds the opaque IDs of the deleted slot and its tables, no names and no content (07-scope-v1 §7).
  
  An export that holds a whole slot's deletion, whether pending, cancelled or carried out, says event format 4 in its manifest, so 0.4 and 0.5 refuse to import it, as written by a newer version, and the home it was to go into stays empty.
  
  A connection's slot range changed while one of its slots is being deleted takes that slot out for good: it no longer comes back when the deletion is cancelled. `saveslot connection slots` with a list of slots sends it also when it is the range as listed.

### Patch Changes

- c1ad751: An Artifact read with evaluation or a check across its slot's freezing or removal answers as one whole, as a call a moment later would: `artifact.get` with `evaluate` and/or `check` gives the evaluation, the health and the summary all of a slot gone (the summary without the slot's name, its health `source_removed`), the evaluation given again when the slot went only during the check; and an evaluation, or a check, that writes no health (other than the default parameters, an older revision, a conclusion short of complete) answers by the slot read again after its queries, as one that writes it does: `source_removed` to the user session, `not_found` (`artifact`) to a connection. An Artifact's summary answers its health `source_removed` whenever its slot is frozen or removed, in `artifact.get`, `artifact.list` and the receipts alike, whether or not the freezing's marking of the stored health has landed; once a cancellation makes the slot live again, the stored health. A health write that fails reads the slot again rather than counting it as still there.
- ec51059: An Artifact whose slot is frozen by a whole slot's deletion or removed while a call is under way is answered as such: a health check or evaluation that read the slot before it went and then failed on it stores `source_removed`, as the freezing or removal wrote, not `broken`, and answers as a call a moment later would (`source_removed` to the user session, `not_found` (`artifact`) to a connection); a connection that sends again a request it made on the Artifact before its slot went gets `not_found` (`artifact`), as every read of it does, not the Artifact back; and a create, update or restore whose slot is frozen or removed after its trial run saves nothing, answered `not_found` (`slot` for a create, `artifact` otherwise), so no revision is added on a frozen slot, while a request sent twice at once still gets one answer; and a connection's delete whose slot goes meanwhile deletes nothing and answers `not_found` (`artifact`), the user session's still deletes.
- 8a60b26: An Artifact evaluation or health check under way while its slot is frozen by a whole slot's deletion and that deletion is cancelled no longer stores or answers what it worked out on the frozen slot (`broken`, or `source_removed`): it is run again on the slot live again, and answers as a call made after the cancellation would. The deletion's own marking of the health stored (`source_removed`) is left out when the cancellation came first.
- a514343: A deletion that clears a conflict while several of its candidates, from different writes, stay high-impact now opens an awaiting-confirmation item for each of those writes, each with its own proposal, and its preview and receipt list each of them under `now_awaiting`. Before, it opened one item, for the earliest write only, and the later writes were awaiting confirmation with no item and were not listed. Logs written before this change keep that shape: such a deletion can be cancelled during its grace period; after it is carried out, the writes left without an item never take effect, so what is read does not change.
- b45848f: A deletion that took some of the fields of a conflict's candidate can be cancelled. On a table with a field group (`together`), deleting the words behind one field of an undecided candidate and not the others left a deletion whose cancellation always failed with an internal error, so the words were erased when its grace period ended. The candidate now comes back whole, also for a deletion that was already pending before the upgrade, and when several such deletions on the row are cancelled one after another.
  
  A candidate deleted whole also comes back when a later deletion closed its conflict and the two are cancelled in the order they were made. Before, both cancellations succeeded and the candidate was left in no conflict. A candidate an earlier version left so is not put back by the upgrade.
  
  As before in this version, once a cancellation has put a candidate back, writes to that row and decisions on its conflict are refused.
- ba1826e: Cancelling a deletion no longer fails with an internal error when, on the same entity of a state table, another pending deletion took a revoke away and an earlier one had moved the revoke's end. Before, the deletion could not be cancelled and was carried out when its 24 hours were over, with the content the user wanted back.
- dc991f3: When a deletion cannot be cancelled because later deletions of the same row are still pending (`cancellation_opens_item`, `items_restored`), the error now names them (`deletions`) in the order in which to cancel them first, and says that the cancellation may then go through and that what they deleted comes back, to be deleted again if it should still go. It names none where that way is not known to work: once an earlier deletion of the row was cancelled before a later one, or where a deletion confirmed under an earlier version left a write awaiting confirmation in no item.
- d528f56: A cancelled deletion of a whole slot is still found after a backup older than it is restored and a later deletion of the slot was carried out: it is in `deletion list`, `deletion status` gives it without the instants the log does not have, and cancelling it again says it is already cancelled. It was missing from the list, and cancelling it again failed with `internal`.
- 57cfade: `slot_list` and `slot_definition` (and `saveslot slot list`, `saveslot slot definition`, `GET /v1/slots/{slot}` and `GET /v1/slots/{slot}/schema`) now take a slot's ID (`sl_…`) as well as its name, as `source_find` and `pending_list` already do. A string of the shape of a slot ID is looked up as an ID, never as a name.
- 6a451c6: `slot_list`'s description, and `saveslot slot list --help`, now say what aliases are for: what the user calls tables and fields, to match their words, while requests use the names. The sentence was held back for a later phase though the aliases were already listed.
- 6c1ab3a: The command line says facts its MCP twin says: `saveslot pending resolve` gives the item's kind after its ID.
  
  `saveslot history show` says how each version came about (an undo of `#n`, resolving an item and with which decision, a whole-slot deletion, a schema switch), and `saveslot source find` / `source get` give a source pending deletion or removed by its state in place of its content, as MCP does.
  
  `saveslot record read`, `record sql` and `record lookup` on a linked table say, as MCP does, that its rows have no ver and may differ next time, and write a range with no end as "now and on".
- 236e2b3: `saveslot record read` and `saveslot record sql` now say what reading a linked table used, as `record_read` and `record_sql` do over MCP: the stretch asked of its provider, the default window when no time condition was given and the option for another range, and what the provider did not show to this caller, with its reason. `saveslot record lookup` says it in the same words.
  
  A disputed row's mark in `saveslot record read` now names its item only, in MCP's words; it no longer adds a `saveslot pending show` step that MCP's mark does not have.
- 3ca7051: Once a deletion is carried out, the days its write stated are no longer left in the log, and so in exports, by another deletion of the same entity confirmed before it. It happened on tables that hold a state over time, in two cases: on a table with no required field; and, on any of them, where a write with no end given had stopped at the deleted write's first day. No words and no values were left, only days. This holds for deletions confirmed from this version on: what a deletion confirmed by an earlier version recorded stays as it is, so days already left there stay, and those of a write deleted later can stay there too.
- bf5fe99: A confirmation of a deletion that failed to commit while the process went on running no longer leaves its entry in the deletion register until the tenant is next opened: the next confirmation, or the next run of due deletions, corrects the register from the log first. Before, a restore made in between could bring back a deletion the user had been told failed beside the one confirmed after it. A deletion that did commit with its answer lost is taken as pending, and one whose process stopped right after the commit is carried out when due without waiting for the tenant to be opened again. Cancelling a deletion is unchanged. When the register holds what the log cannot have reached, a new confirmation is refused with `internal`.
- 24afd87: A `schema_draft` that changed a slot, sent again within its idempotency window once the slot is no longer in the caller's range (the connection's range narrowed since, or the slot removed), answers `not_found` (`slot`) as any slot outside the range does. It used to return the first receipt, the slot's document included. A web viewer's session that asks for a whole slot's deletion by its ID is refused as for the other operations outside its set.
- 64a1b65: In local mode, a service killed, or a machine that lost power, in the first moments of a start could leave an empty `postmaster.pid` in the data directory, and no start succeeded after that (`the saveslot service did not start (internal)`). No data was lost. The service now removes this file when it is empty, before the database starts and with the data directory's lock held, and records `empty_lock_file_removed` in its log. A file with content is not touched.
- ab1fdaf: After a privacy deletion or its cancellation, row history now follows a change from restored to revoked or back even when the same undo operation determines the row's status. Previously, history could retain the earlier status after the current row had changed, and a schema change that rebuilds the table stopped on such a row. This change does not repair a store whose version table already holds the earlier status. `reconcileLog` reports such a row in the table's version table (the physical table whose name ends in `__ver`) as two mismatches on `existence`: `different`, as the stored cell was never closed while a replay from empty closes it, and `missing`, as the replay opens a new, revoked cell there that the store does not hold.
- c6fdeb2: An export continued from right after the confirmation of a whole slot's deletion, still pending, no longer lists that deletion as pending in a segment that holds nothing of the slot. The import used to refuse the segments together (`incomplete`).
- 24dd25f: In local mode, the read records kept in memory are now written before every write transaction, in a transaction of their own. Before, only `write`, `resolve` and `reads.list` wrote them first: deletions, restores, imports, schema changes and the slot, policy and connection operations wrote their changes ahead of reads made before them. Server mode writes each read's record when it is made, and is unchanged.
- 849dd87: The request handlers now read a request's path and query the way the listener reads its target. A path that begins `//` stays a path, and what follows it is never read as a host. On the local socket, a request such as `//anything/v1/catalog` used to be served as `/v1/catalog`; it is now not found, as it already was on the HTTP listeners.
- 485a7ba: In the `common` line of a slot's hints (MCP `slot_list` and `saveslot slot list`), a value holding a comma or a double quote is written as a JSON string, such as `"Hema, Shanghai", rent`, so one value always reads as one item.
- 9d7a95a: `history_as_of` and `saveslot history as-of` take a `read:` or `task:` point with spaces around it, as they already took `#n`; before, the spaces made it read as a moment. `history_as_of` at a point before the first operation says `As of #0` with no moment, instead of an empty quoted one.
- 9d6160c: Over MCP, a slot's document (`slot_definition`), one item's detail (`pending_show`) and one source (`source_get`) larger than a result may be are refused, as before, but the refusal now says where to read them whole: the CLI command (`saveslot slot definition <slot>`, `saveslot pending show <pi_…> --json`, `saveslot source get <s_…> --json`) and the HTTP path, as 05 §3 says. A `slot_definition` with `draft` points to that draft's document, `GET /v1/drafts/<d_…>?slot=<slot>`, over HTTP only: no command reads it. None of the three takes a parameter that asks for less, so no way to narrow is given; `slot_definition` no longer points to `slot_describe`, whose output is not the document `slot_change` takes back.
- 8027344: Over MCP, three texts say what they left out: `slot_describe` gives a table's kind as base, derived or linked; `pending_resolve`'s `candidate` is the index of the one taken, as the detail lists it, from 0; `source_find`'s `kind` says what an `api_call` source is, and its `q` is declared non-empty (`minLength: 1`): no words to find is the list, asked for by leaving `q` out.
- 7af4cf7: The types of the `preview_outdated` error say what the service gives: `preview` without its handle, the new handle beside it as `confirm` and `confirm_expires_at`, and, when the deletion would be refused now, `preview_refused` with that error instead of the three. **Code that reads the new handle at `preview.confirm` no longer compiles: read `confirm`, beside `preview` in the error.** There was never a value at the old place, and what the service answers does not change.
- ac9e8e9: A whole slot's deletion is no longer carried out before its grace period ends when a tenant is restored twice: a restore from a backup older than the slot marks the deletion as not really carried out and keeps its due time, and a later restore that brings the slot back has it pending again until then, frozen and open to cancellation.
- bcb3257: Part of deleting a whole slot: a restore that makes such a deletion up again, from a backup taken after a schema change of the slot was confirmed and before it was built, first records that change's migration as failed, so that nothing is built in the slot while it is pending deletion and the deletion clears everything in it, the rows of its derived tables included. If the deletion is then cancelled, the slot is on its earlier version and the schema change has to be submitted again, with a new idempotency key.
- 48c7615: A tenant restored twice no longer has a deletion carried out before its grace period ends: a deletion the first restore found nothing of in the log is pending again when a later restore brings its content back, and it can still be cancelled until it is due.
- b942930: `saveslot server restore` no longer refuses a good backup (`positions_not_cleared`) after an earlier restore had confirmed one of its deletions again: it checks that deleted content is gone at the places the restored database lists, not those of the other restore, and corrects the deletion register from it. Content of a deletion carried out that is still in the backup is refused as before, now also where only the restored database lists its place; the message says how to go on.
- a965312: `saveslot server restore`, run again after it stopped partway and then refused, no longer says that nothing was changed: it says that the restore has begun and is not finished, that the tenant does not serve until it is, and what to do next. The exit code is 5 as before.
- d1ef340: Restoring a backup after a crash no longer deletes a sentence nobody deleted, or stops halfway with `positions_not_cleared`, where two backups have different sentences under one `seq`. The deletion register records the ID of each deleted sentence and a restore goes by it; a restore numbers on from the largest `seq` the register names; and the high-water mark is advanced after each deletion is confirmed, cancelled or carried out. A deletion an earlier version registered, found in a restored backup by its `seq` alone, is not carried out at once: its content is hidden, and it can be cancelled for 24 hours.
- ffb8d2e: `saveslot server restore` lists a whole slot's deletion it made up as `pi_… (whole slot sl_…)`, with when it is due again and how to cancel it, a backup older than the slot, and the privacy deletions carried out with it. A tenant that does not open for its deletion registry names each deletion's kind in the service log, and a whole slot's deletion's slot by ID there and in server mode's refusal: in local mode's log, an entry of `deletions` is now `pi_…:<registry>/<log>:privacy` or `pi_…:<registry>/<log>:slot:sl_…`, where it ended after the two states. `saveslot import` refused for a deletion's placeholders without their content gives a next step with the deletion's confirmation.
- 6c1ab3a: Sources and history reads say what is so:
  
  - `sources` `get` with an `id` not of a source ID's shape is refused with `invalid_argument` (`malformed`), as other IDs are; one of that shape that is not there or not visible is `not_found` (`source`) as before.
  - `source_find` and `saveslot source find` give the count on the first line with the total when it differs ("20 of 340 sources"), and ", latest first" when another page follows; never "the latest n", which a later page is not.
  - Over MCP, a page of which not even the first entry fits no longer names `limit` (it takes at least one); a `history_show`, `history_as_of` or `history_changes` left with nothing to narrow says to make the same read on the command line or over HTTP.
- 7e8ddf4: In local mode, when the backup made before a storage format upgrade could not be made, `saveslot start` said that this version cannot upgrade the store. It now says that the backup was not made, that nothing was upgraded and the data was not changed, why (not enough space, no permission, a symbolic link, or an earlier backup of other data, with its path, to be moved and not deleted), and to start again once that is dealt with. A backup that takes longer than a minute no longer makes `saveslot start` give up waiting, and `saveslot mcp` answers as during the rest of the upgrade meanwhile.
- 97b7e28: `saveslot verify` no longer counts the `seq` gap a restore leaves as a problem: the gap is still listed, and the command ends with "no problems found" and exit code 0 when nothing else is wrong. A gap no restore explains is still reported as a broken chain, with exit code 9.
- fda83d5: The viewer can link its brand to the page configured by `SAVESLOT_WEB_HOME_URL` and open an Artifact at its link on another origin. Artifact links can select declared choices and date presets through sign-in.
- 4a88d0a: The web viewer's layout editor now sends only a JSON Patch, never the whole Spec. An edit that would need more than 50 operations is not saved: the editor says so and asks for the edit to be saved in parts. It writes only the members it knows and moves blocks with `move`, so keys a newer version saved on a block or on the Spec are kept. It edits only when the viewer and the service are the same minor version; otherwise it is read-only and says which two versions differ. To tell, `WebSession` (`GET /web/session`, `POST /web/session`) now gives the service's `version`, the same as `/ready` gives.
- Updated dependencies [7ab7f05]
- Updated dependencies [36bb91e]
- Updated dependencies [5a522f9]
- Updated dependencies [0824d6e]
- Updated dependencies [ba1826e]
- Updated dependencies [6c1ab3a]
- Updated dependencies [236e2b3]
- Updated dependencies [c181717]
- Updated dependencies [4a2fe2f]
- Updated dependencies [ba96502]
- Updated dependencies [3ca7051]
- Updated dependencies [1b37163]
- Updated dependencies [3473ff6]
- Updated dependencies [64a1b65]
- Updated dependencies [3d896d8]
- Updated dependencies [849dd87]
- Updated dependencies [485a7ba]
- Updated dependencies [9d7a95a]
- Updated dependencies [a820791]
- Updated dependencies [e0b0069]
- Updated dependencies [3fcf2c6]
- Updated dependencies [1398447]
- Updated dependencies [49a981c]
- Updated dependencies [64923e3]
- Updated dependencies [47c379e]
- Updated dependencies [743f942]
- Updated dependencies [ea77697]
- Updated dependencies [a965312]
- Updated dependencies [d1ef340]
- Updated dependencies [57d8a3c]
- Updated dependencies [6a3285d]
- Updated dependencies [1390a00]
- Updated dependencies [ffb8d2e]
- Updated dependencies [6c1ab3a]
- Updated dependencies [7e8ddf4]
- Updated dependencies [97b7e28]
- Updated dependencies [fda83d5]
- Updated dependencies [a13c406]
- Updated dependencies [4a88d0a]
- Updated dependencies [591bc7f]
- Updated dependencies [a5bb2e7]
  - @fluxvita/saveslot-cli@0.6.0-rc.0
  - @fluxvita/saveslot-daemon@0.6.0-rc.0

## 0.5.4

### Patch Changes

- 60dc762: Restoring a backup taken before two privacy deletions of one row that were then both confirmed and carried out now goes through. Before, it was refused as a whole in every order (`deletion_again_not_implemented`, `executed_deletion_on_row`), changing nothing. For a deletion carried out whose confirmation the backup lacks, the restore makes the confirmation again and appends its tombstone as two steps: the tombstone right after the confirmation, as before, or, where that is refused, after the confirmations and withdrawals of the same rows, as live had them. A restore the registry's order already accepted appends the same events as before. Stopped between the two steps, the restore run again appends the tombstone where it left off. A tenant restored this way opens with 0.5.3. Not covered, as before this release: where the deletion registry lists a deletion before one of the same row that live confirmed before it, the confirmations are made again in the registry's order, and the items they open and close may differ from live's, or, in a case this version refuses, the restore is refused as a whole, changing nothing.
- @fluxvita/saveslot-daemon@0.5.4
  - @fluxvita/saveslot-cli@0.5.4

## 0.5.3

### Patch Changes

- bb4a1d7: A privacy deletion can now be cancelled during its grace period after it made a write leave the awaiting-confirmation item an earlier deletion had opened, by putting the write in effect or by deleting it. Before, the cancellation was refused (`not_in_this_version`, `cancellation_opens_item`), and the deletion was carried out at its expiry. The write goes back into that item, which is restored. A write left awaiting with no item, where a deletion opened one item for several writes, stays as it was when the cancellation would otherwise have had to open one for it. A cancellation that would need a new item for a write is still refused. Where a deletion opened one item for several writes (as 0.5.x does), a cancellation may leave such a write awaiting with no item only while no later deletion of the row has been confirmed, even one cancelled since; and once a deletion has been cancelled that way, an earlier deletion of the same row can no longer be cancelled.
- bb4a1d7: Restoring a backup no longer refuses a history only because the confirmations, cancellations and tombstones the backup lacks are put back in the deletion registry's order. When that order is refused, the restore tries other orders that live could have had, and follows the first one accepted. The steps are ordered in groups: deletions that touch no row in common, and share no source data, are each ordered alone, on their own steps, with at most 8 orders tried for each group, and the orders found are tried together once before they are made. A restore the registry's order accepts appends the same events as before. When no order tried is accepted, the restore is refused as a whole, as before; when the search stopped at its bound, `saveslot server restore` says so and prints how many orders were tried and the bound. Where a backup lacks a later confirmation and an earlier deletion was cancelled after the backup, the restored tenant's rows and open items read as live, but a write's status and the items already closed may still differ, as before this release, and the restored tenant may then accept a later cancellation that live would have refused; no data is deleted or kept wrongly by it. A restore takes about the steps it works out times the registry's entries, and the tenant does not serve meanwhile: on PGlite, with 300 other entries in the registry that are no steps, about 12 seconds when the registry's order is accepted and about 2 minutes when nine groups each have to be reordered; the time grows with the square of the steps a backup lacks, so restoring a large registry may take minutes. Cancelling a deletion now also gives an open item's contents again when they differ on the state after the cancellation, so they no longer depend on the order in which deletions were cancelled.
- @fluxvita/saveslot-daemon@0.5.3
  - @fluxvita/saveslot-cli@0.5.3

## 0.5.2

### Patch Changes

- 973f8d3: A request whose target is in absolute form (`GET https://host/… HTTP/1.1`) is now routed by the host in its target, which takes precedence over `Host`, as RFC 9112 requires. Before, it was routed by `Host`, so the target and `Host` could name two different origins. The host in the target is compared as written, as `Host` is. A target with a scheme other than `http` or `https`, with user information, with an empty host, or that is not a valid URL is refused with 400, as is a target of no form the service takes; a path that begins `//` is a path, not found, never read as a host. This holds in server mode and on the local viewer's listener.
  
  On HTTPS, the sign-in cookie of local accounts is now `__Host-saveslot_login`, as the spec already said, so a sibling host under the same domain cannot plant or shadow it. A browser signed in before the upgrade signs in once more: the old name is no longer read, and the next login or logout clears it; a logout from such a browser still ends its login. Logins from the command line are not affected.
- 3ddc7a4: The Artifact operations now check their parameters as every other operation does, whatever surface sends them (MCP, HTTP, the command line):
  
  - A parameter an operation requires and was not given (`slot`, `spec`, `artifact`, `base_rev`, `to_rev`) is refused as `invalid_argument` (`missing`), not as `malformed` or `not_found`. An update with neither `spec` nor `patch` is `missing` (`spec`); with both, it is still `mutually_exclusive`.
  - `slot` is matched by its name without ASCII case, as in every other operation, and an empty `slot` is `malformed` rather than `not_found`.
  - `idempotency_key` takes up to 256 characters, counted by code points, and refuses control characters and text that is not well-formed, as the kernel does. Before, it took up to 128 UTF-16 units and refused neither: a key with a control character (a line break, for one) that was accepted before is now refused as `invalid_argument` (`malformed`).
  - The request content is hashed in its canonical form (JCS), so the same request with the members of a patch written in another order is the same request. This changes the hash of nearly every request. A request recorded before the upgrade and sent again within its window (24 hours with an `idempotency_key`, the request-key window without one) is still found and replayed: neither refused as `idempotency_key_reuse` nor carried out a second time.
  - An unknown `block_type` gives the kinds of block there are (`allowed_values`), and the MCP text points to `artifact_blocks` without `block_type`. MCP and the command line write those kinds as saveslot's own codes, outside the boundary.
- 87e77d3: Over MCP, `artifact_list` and the revisions of `artifact_get` are pages kept to the result budget, as 05 §2 says (`limit` is not exposed; the next page follows by `cursor`). Before, a long list was refused as `too_large` with no way to narrow it but `slot`, and the revisions were never trimmed. The budget is measured as the text is written for the caller, so the local service's `saveslot open /artifacts/…` lines are counted. When an evaluation's rows are cut, the query largest in bytes is cut first, not the one with the most rows, and the hint no longer points to paging with `record_sql`, which MCP does not page: it says to add conditions to the query, or to read the evaluation's whole result through the CLI or HTTP.
- b56017a: An Artifact operation now takes the `task` it is given, whatever surface sends it (MCP, HTTP with `X-Task-Id`, the command line). Before, the service dropped it: the reads an Artifact made were recorded with no task, so a later write under that task that relied on them for the version last read was refused with `task_mismatch`; two creates of the same Spec under different tasks counted as one request; and a malformed `task` was not refused. It is now checked as every operation's is (`invalid_argument`, `malformed`).
- bb5c600: The Artifact texts, over MCP and on the command line, say what they mean:
  
  - A replayed save whose Artifact has moved on since gives the revision the request saved and, apart, the current revision with its token. Before, it put the saved revision next to the current revision's token.
  - A save gives its revision and token once, not on two lines. A deletion no longer prints the link of what it deleted, and one revision is written "its one revision".
  - `artifact_list` ends its page as every list does, with how many it shows and the next cursor.
  - `artifact_get` says which token a change carries (the current revision's), that a health check is of the current revision, whether each earlier revision has the current one's queries, the schema version an evaluation used, and when each insight was written and whether its data has changed since. A query that ran out of time shows `timeout` as saveslot's own code.
  - A block bound to a column its query does not give lists the columns the query gives.
  - On MCP, leftover boundary tags in an Artifact no longer mention a note, which MCP does not take; `artifact_update` reports `mutually_exclusive`, a malformed `base_rev` or `artifact_outdated` before checking for strings shown in part.
  
  Following the decisions on the Artifact tools' texts:
  
  - `artifact_list` over MCP says when each Artifact was last changed, and by whom.
  - `artifact_get` (MCP) and `saveslot artifact get` (CLI) say which revision's Spec they show: the one asked for, else the current one.
  - Over MCP, `artifact_get` with `params` but without `evaluate` now says that the parameters were not applied. In this version they are still accepted. The CLI already refuses `--param` without `--eval`.
  - The Returns lines of `artifact_list`, `artifact_create` and `artifact_update` now name everything the result carries: when and by whom last changed for the list, the link and the warnings for both writes.
- 087c7b1: Over HTTP, the nine Artifact operations (`artifact.catalog`, `list`, `get`, `evaluate`, `health`, `create`, `update`, `restore`, `delete`) now refuse a parameter they do not take with `invalid_argument` (`malformed`), naming it in `param`, as every other operation and the same operations over MCP already do. Before, they ignored it, so a misspelled optional parameter (a `slot` filter or a `limit`, say) gave a result that did not do what was asked. A caller that sent an extra key to one of them now gets that error instead of a result; drop the key. 04-contract states the rule for every operation.
- 73faf72: Over MCP, `channel_tables` and `channel_list` now fit the result budget. Before, a channel with many tables could give a result of any size, because neither tool takes a parameter that asks for less.
  
  - `channel_tables` first leaves out the fields' descriptions, aliases and values, then the fields themselves. Each table keeps its link, time field and structure version. If the tables still do not fit, it shows the first ones, says how many there are, and points to the HTTP route that gives all of them.
  - `channel_list` first leaves out each channel's tables (`channel_tables` gives them), then shows the first channels that fit and says how many there are.
- 0464552: `saveslot channel tables` now lists each field's aliases, the names the provider gives the field for people, as MCP `channel_tables` does.
- 2142835: `saveslot history changes` no longer writes the two ends of a stretch an executed deletion erased as "revoked" and "restored", nor says "no changes" over such a stretch. As over MCP, the entry where the stretch starts says the records after it were deleted and cannot be read, the entry where it ends says the deleted stretch ends there, and a result whose range meets such a stretch ends with a line saying part of the range was deleted and its changes cannot be read.
- 3ddca61: The command line now gives the next step MCP gives for refusals it left without one: an unknown field points to `saveslot slot describe`; a schema document refused points to how one is written (`saveslot skill read slot-document`), or, when the slot's name is taken, to another name or `saveslot slot change` on that slot (its document: `saveslot slot definition`); a slot not found points to `saveslot slot list`, a skill not found to `saveslot skill read` without an id, and a skill's file not found to that skill's guide (`saveslot skill read <id>`).
- 78c1d1e: `saveslot pending resolve <pi_…> confirm` (or `reject`) on a schema change item, asked on a terminal, now shows the item and asks, as for a change awaiting confirmation. It used to refuse with "this kind of item is not resolved by pending resolve in this version", though it is the command an agent hands the user when only the user may confirm a schema change.
- 2d87db1: Over MCP, the `cursor` parameter of the nine tools that page now says to pass the value after `cursor=` in a page, at the same length as before. Before, it named `next_cursor`, which the text of a page never shows.
- 03a9d4a: A privacy deletion is now confirmed when an item that leaves a field without a value reaches, after the deletion, from where the entity has no value into where it exists, as an undo's write-back can. Before, confirming it stopped with "the result is not what the row settles to": the deletion could not be confirmed, and the content it deletes stayed readable. Cancelling a deletion that brings back such a shape stopped the same way.
- 94c7c75: `slot_create` and `slot_change` over MCP:
  
  - A `document` that is not a JSON object is now refused as `malformed` `document`. Before, `slot_change` passed it on as a new slot's document, and a credential scoped to some slots was refused with `insufficient_scope`.
  - An error about a value inside the document now names its parameter as `document/<path>`, as the tools' own checks do. Before, errors from the service named only `slot` or `base_version`.
  - A new slot named like one that already exists now says what to do: pick another name, or add the tables to that slot with `slot_change`.
  - The slot document guide says a new slot's `base_version` can be `null` or left out. This matches what `slot_create` accepts.
- 32f2ca2: MCP refusals give one next step. A reason that has its own next step, such as `candidate_required` ("ask the user which one") or `insert_with_external_key` ("use record_upsert"), is no longer followed by the general "check the parameter named, and send the request again". `not_found` now says where to find what was not found, by what it was: `pending_list` for an item, `source_find` for a source, `slot_definition` for a draft, `channel_list`, `artifact_list` and `artifact_get` for a channel, an Artifact and a revision; a row or an entity is still located again with `record_read`. A tool called without a parameter it requires is refused with `invalid_argument` (`missing`) for every tool: `pending_show` without `id` used to list the open items instead.
- 1b29c0c: Over MCP, a value shown in part says "(fields can leave this column out)" only where the tool takes `fields`, which is `record_read`. Before, `history_as_of` rows, and long values in history entries, write receipts and pending items, said it too, pointing to a parameter those tools do not have.
- 56fb91b: A deletion no longer lists a high-impact write's entries because of a write that merely ends on the same day. The stretches a write awaiting confirmation would overwrite named, at an end that is not the write's edge, every write giving a stop point there: another field's ending on the same date, or an earlier write long covered on the field. Deleting such a write cleared the entry, for good on a closed item, though nothing in it came from that write. The ends are now worked out by what lies beyond them, by the rule removal entries use. Entries written by earlier releases are still listed that way.
- d06da17: Over MCP, a refusal of `history_as_of` about the point it was given as `read:…` or `task:…` now names the parameter `as_of`. Before, it named `as_ofread` or `as_oftask`, a parameter no tool has.
- c20bbf0: `history_changes` over MCP no longer writes the two ends of a stretch an executed deletion erased as "revoked" and "restored". The entry where the stretch starts says the records after it were deleted and cannot be read; the entry where it ends says the deleted stretch ends there, followed by the values after it. A result whose range meets such a stretch ends with a line saying part of the range was deleted and its changes cannot be read, and no longer says "No changes." when nothing is listed.
- 7976b94: `history_show` and `saveslot history show` now say what a deletion did to a record's history. An item a deletion's replay left no longer counting is marked "no longer in effect after a deletion", instead of its code being quoted as data. A write that also wrote fields dropped since says so, and that `history_as_of` at its operation shows them. When an executed deletion erased a stretch of the record's history, a line after the first says that the changes right after it do not show the value before.
- 3660195: When the server's `instructions` do not fit with the slot list's room, the Live boards paragraph is now given as its short line before any entry of the routing table is cut, and the short line is left out only once the whole routing table is gone. Before, the routing table was cut to nothing first: a connection with the Artifact tools and linked tables could keep the whole boards paragraph and no routing entry. Such connections now keep more of the routing table, which helps every choice of a tool; the boards paragraph only helps requests about boards.
- 2b60bbe: A query of a linked event table refuses a `valid_at` that is not a calendar day (such as `2026-02-31`) as `malformed`, as a base table does. Before, it was checked only for its shape and rolled over into the next month, so the read silently asked the provider for the wrong day.
- 693d995: `record_undo` over MCP is no longer told to pass a parameter it does not take. A `read_first` on it says to read the slot once with `slot_describe` or `record_read` (under the same task, when the read was under another), not to pass `sv`. A replayed `record_undo` no longer speaks of a new record: it says that to undo it once more (say, the undo was itself undone), it is submitted again with a new `idempotency_key`.
- d0796e9: A row's marks say all they carry, over MCP and on the command line: which fields a change awaiting confirmation covers, the stretches of a row a conflict or a change covers, and why a row is flagged. A read that leaves out rows a deletion erased says so under the rows. The line naming the columns says what each row starts with: its ID and ver, only its ID on a linked table, or its group key on a derived table. Over MCP, `record_read`'s `fields` takes at least one name, and `where` says what `is_null`'s value means.
- 4a2eecf: - `record_sql` and the lookup refuse a `task` with a control character (a line break, for one) as `malformed`, as every other read does. They had rules of their own that left that check out; every read now checks a `task` by the same rule.
  - Over MCP, `FOR SYSTEM_TIME` in `record_sql` is answered with how to read a business time (`FOR VALID_TIME AS OF …`) and that `history_as_of` reads what was recorded before. It used to point to `at`, which is the evaluation's moment, not a business time.
  - A single string shown in part is written "1 string below shows its first 2000 characters", not "1 strings below show".
  - A `record_sql` result cut at the result budget keeps as many rows as fit. It used to keep room for a next-page handle that `record_sql` never gives over MCP, so it showed fewer rows than it could.
- 77316ca: Over MCP, a refusal now holds to the result budget (36,000 bytes) like every other result. A refusal over it leaves out the example it gives first, then its later lines, says that the rest is left out, and keeps its first line and its next step. Before, only `preview_outdated` was measured, and a refusal with a long list (the nearest tables, the candidates) could exceed what a host shows the model whole.
- b309ebc: A schema change's receipt says what the result carries, over MCP and on the command line:
  
  - A draft that superseded one still awaiting confirmation says so: "Superseded the unconfirmed draft d_…; its item is closed".
  - A change taken as on a table never written to says that a write to that table before confirming outdates the draft.
  - Over MCP, a change awaiting confirmation says where to read the document it would make (`slot_definition` with `draft`), as 05 §6 says.
  - `saveslot slot change` now says, as MCP does, whether each change loses data and whether writes in the earlier version are still taken, which derived tables change, the item's version and the boards the change affects.
  - Over MCP, a receipt shortened to fit the result budget keeps the version it was written on in its first line.
- 85267e7: The slot list and a slot's tables say what the result carries, over MCP and on the command line:
  
  - A slot being migrated says which schema version it goes to, and a failed migration names the item that says why. Before, MCP said nothing, and the CLI said only "migrating".
  - Several tables of one slot no longer repeat the slot's line before each.
  - On the command line, `saveslot slot list` marks linked tables as it marks derived ones. `saveslot slot describe` gives what MCP's `slot_describe` does: a linked table's kind and its provider's facts, a table's entity key, source key, duplicate keys and field groups, and a field's rounding, range, values and the table it refers to.
- 67f1fb4: Over MCP, `slot_definition` gives the schema document alone as JSON, as 05 §6 says and as `saveslot slot definition` does. Then comes the slot's policy, read-only, as a paragraph of its own, and the result's warnings and notices, each a sentence. Before, the whole result went into one JSON block (level, slot, version, draft, document, policy, warnings, notices), so what was handed back to `slot_change` had to be cut out of it. A draft's document names the draft and the version it would make. `saveslot slot definition` gives its warnings and notices too: on stderr, so that standard output stays the document alone.
- a0ab89f: How a slot's schema document is written is now a built-in guide, `slot-document`, read on demand with `skill_read` (and `saveslot skill read slot-document`), instead of being given in `slot_create`'s `document` parameter to every agent before any work. `slot_create` says to read it first, `slot_change` points to it, and a schema document refused names it. The guide is released with the service itself: listed first among the skills, and no deployment hides it. With the default scopes the tool list is 300 tokens shorter.
- 5ea121e: `saveslot source find` now ends a page that has another after it with `next page: the same command with --cursor <handle>`, as the other list commands do. It used to say only "(more on the next page)", so the next page could not be fetched without `--json`.
- d748425: Over MCP, a call with a parameter the tool does not take on purpose now says why, in the tool's own words: for example, `record_sql` with `cursor` says there is no next page over MCP, and to narrow or aggregate instead. Before, it said only that the parameter was not taken.
- Updated dependencies [973f8d3]
- Updated dependencies [3ddc7a4]
- Updated dependencies [bb5c600]
- Updated dependencies [0464552]
- Updated dependencies [2142835]
- Updated dependencies [3ddca61]
- Updated dependencies [78c1d1e]
- Updated dependencies [b02761c]
- Updated dependencies [bbe6076]
- Updated dependencies [7976b94]
- Updated dependencies [91a2f04]
- Updated dependencies [d0796e9]
- Updated dependencies [b309ebc]
- Updated dependencies [85267e7]
- Updated dependencies [67f1fb4]
- Updated dependencies [5ea121e]
- Updated dependencies [980bd78]
  - @fluxvita/saveslot-daemon@0.5.2
  - @fluxvita/saveslot-cli@0.5.2

## 0.5.1

### Patch Changes

- d3a8d55: In local mode, an anchor file (`control/anchor.json`) of a format newer than this version reads is now refused as written by a newer saveslot, not as damaged: `saveslot start` reports `anchor_too_new` with exit code 5 and says to upgrade, nothing is changed, and `saveslot doctor` says the same and not to repair or delete the file, which holds the deletion register. A file that does not parse, or whose format is missing or not a positive whole number, is still reported as damaged.
- f11192c: In local mode, a flush of the read records whose `COMMIT` went through but was answered with an error no longer holds up every later write. Its reads were put back into the buffer though already written, so the next flush failed on their IDs, and so did every write after it, until the service restarted. A flush now skips, by its ID, a read already written, so each read is recorded once.
- 7e001a9: Deleting a high-impact write awaiting confirmation now takes its dates out of its item's entries too. The stretches the write would overwrite named who gave them, but not the write itself where they ended on its edge, so once the deletion was carried out the item still showed the deleted write's start and end. The entries now name the write's items there, and a deletion works the same out for entries written by earlier releases.
- 8c290d6: Carrying out a deletion no longer leaves the deleted write's dates in an awaiting item's impact. Where a revoke or an undo would remove another principal's values, the item lists the stretches it would take away; a stretch cut by another write ended or started at that write's dates, and only the stretch's own writer was recorded as its source. Deleting the cutting write left those dates readable in the item's entries and in exports, though the item's details and the rows were clean.
  
  The same held for an awaiting undo's range (`scope_valid`) where a later write stopped its write-back.
  
  These entries and ranges now record every contribution their ends come from. A deletion also lists those written by earlier versions (0.4.0 to 0.5.0) when it takes away or restates the contribution one of their ends came from, worked out from the log by the same rule, not from dates that match: an end comes from the range's edge, from the writer's own item, or from a later write in effect on the same field that cuts it, and an undo's range from the later writes that keep part of it out. A write on another field, an earlier write or a candidate that merely ends on the same date is not a source, so deleting it no longer clears such an entry. An undo's gaps are now listed as one stretch where adjacent pieces are, as its values are; an item's `impact.filled_gaps` now name their `field`, one per field and stretch, and the agent's and the command line's item views name the field on each gap line.
  
  Deletions already carried out are not undone: dates they left in these entries stay in the log.
  
  After the upgrade, an open revoke or undo awaiting confirmation may be refreshed once, the next time it is judged again (a write to its row): its entries now name more sources, and an undo's gaps are merged. Every open revoke of another principal's values is refreshed this way, since its entries now name the revoke at its range's ends; an undo whose stretches nothing cut is not. A confirmation obtained before that refresh, the confirmation page included, is answered with `confirmation_mismatch`: look at the item again and confirm it.
- 6084440: `saveslot verify` and `log.verify` now report the blocks that deletions carried out before 0.5.0 left in awaiting items' entries: a value or a date the deletion should have cleared, still readable and exported. They are listed by position and item, never by content, in two kinds:
  - **to clear**: the original the entry copied was cleared. The deletion that cleared it is named. This release cannot tell the entries that will not be clearable, so the count is an upper bound on what a later release clears.
  - **inconsistent**: the log cannot tell. Reported only, never cleared.
  
  They are not problems: `verify`'s exit code does not change. In local mode `saveslot doctor` reminds you of how many there are. The service works the count out in the background after it starts and after due deletions run, and skips this check until it is done. In server mode, `log.verify` gives the list per tenant.
  
  Nothing is cleared in this release. Exports made before a deletion was carried out still hold what it deleted; discard them.
- 8feea43: When the local service fails to start, the record of why (`run/last-failure.json`, which `saveslot status` and `saveslot doctor` read) is now written before the service stops and releases the home. Before, a service that stopped right after a failed start could release the home first, so the record could be missing.
- Updated dependencies [d3a8d55]
- Updated dependencies [8c290d6]
- Updated dependencies [6084440]
- Updated dependencies [8feea43]
  - @fluxvita/saveslot-daemon@0.5.1
  - @fluxvita/saveslot-cli@0.5.1

## 0.5.0

### Minor Changes

- 8d71a1b: `catalog` at the `list` level gives each slot `hints`, worked out when read from its data: `common`, its common values (at most 8, from the latest 1,000 rows of each visible base table: every `enum` field, and a `text` field whose values repeat, such as a payee or a place); `latest`, the latest record not after today; and `rows_about`, the order of magnitude of its rows. Nothing is stored and no row version is read. The hints of a page total at most 6,000 characters, and `hints_omitted` counts the slots past that. MCP `slot_list` and `saveslot slot list` show them on a line under each slot; `slot_list`'s description says so.
- 774a1e1: `saveslot help agent` and `saveslot skill` print their output between a first and an end line (`[saveslot:start] <name> <version>: …` and `[saveslot:end] <name> <version>`), so an agent whose host cut the output to a preview knows it read only part and reads the whole again. The lines are not in `--json` output or in the skill's files. `saveslot skill --out <dir> [--host <host>]` writes the files `skill install` installs, without the manifest, into a directory that does not exist or is empty, for plugin repositories to take in their build.
- 55624f4: The CLI's commands are named "group action" and correspond one to one with the MCP tools: `saveslot record read` and `record sql` (were `query` and `sql`), `history show` (was `history <table> <row>`) and `history as-of <table> [<row or entity>] <point>` (was `history <table> <row> --as-of`), `source find [<words>]` and `source get` (were `sources …`), `slot describe` (was `slot show`), `slot templates` (was `schema templates`), `slot definition [-o <file>]`, `slot change <file>`, `deletion preview`, `deletion apply` and `deletion cancel` (were `delete …`), `channel list` and `channel tables`, and `connection list`, `revoke`, `rename` and `slots` (were `connections …`).
  
  **The old spellings still work in 0.5.x**: each runs as its new command and says the new spelling on standard error. The next minor version removes them, so scripts that use them break then: `query`, `sql`, `sources`, `history <table> <row>`, `slot show`, `schema templates`, `schema get`, `schema draft` (as `slot change` when the document carries a slot ID, `slot create` otherwise), `connections …` and `delete …`.
  
  - `saveslot record write`, `record undo` and `record upsert` take the MCP tool's JSON arguments (`--args '<json>'`, or `--args -` from standard input), turned into the contract's `write` by the same code as the tool's, and send it over HTTP; the receipt is written in the CLI's words with its next steps as commands, and `--json` gives the contract's receipt. They run only with a connection instance's token in `SAVESLOT_TOKEN`; without it they exit 6 and say to run `saveslot connect shell`.
  - `saveslot connect shell --name <name> [--scope …] [--slots …]` issues a connection instance for an Agent that has a shell, prints its token once, and says to set it as that Agent's `SAVESLOT_TOKEN` in the environment the host gives the Agent, not in the user's own login shell.
  - The commands only the user session runs (`connect`, `connect shell`, `connection …`, `slot remove`, `policy set`, `reads`, `verify`, `export`, `import`) refuse while `SAVESLOT_TOKEN` is set (exit 6) and say to unset it.
  - `saveslot <group> --help` (and `saveslot <group> <action> --help`) gives, after the group's usage lines, what each of its commands that is an MCP tool's does, in the fixed lines of that tool's description (`Use for:`, `Not for:`, `Effect:`, `Precondition:`, `Returns:`), the tools named as commands.
  - `saveslot help agent` prints the glossary, the routing table and the numbered rules, from the same source as the server's `instructions`, with the commands written in the CLI's form.
  - `--yes` is taken by `setup`, `connect`, `slot remove`, `connection slots`, `connection revoke`, `policy set`, `pending resolve`, `deletion apply`, `deletion cancel`, `export` and `import` only; any other command given it is a usage error.
  
  The client has `write`, `channels` and `channelTables`. The contract package has the write tools' argument conversion and refusals (`writeToolCall`), which the server's MCP tools use too.
- 524df28: Connecting Claude Code or Codex now ends with saveslot's text and skill in place. `saveslot setup` and `saveslot connect <host>` show, in the one consent of connecting, the host's user-level instruction file (`~/.claude/CLAUDE.md`, or `AGENTS.md` in `$CODEX_HOME` or `~/.codex`) with the whole `## saveslot` section, and the skill directory (`~/.claude/skills/saveslot/`, or `skills/saveslot/` in Codex's home, never `~/.agents/skills/`) with its files, and write them once agreed; `--yes` agrees where no one can be asked. An existing `## saveslot` section is replaced in place, up to the next heading of the same or a higher level (a `#` in a code block is not a heading), and the rest of the file is left as it is; a section saveslot did not write, or one edited since, is shown whole as what would be replaced, and answering no keeps it. saveslot keeps the path and hash of what it last wrote to each file in `host-files.json` under the home. The file is written through a temporary file and a rename, through a symbolic link to the file it points to; a write that fails does not fail connecting, and the connecting message is printed as before.
  
  The `## saveslot` section is rendered from the rules' one source in the contract package, in the user's voice: the two lines before the rules, then every numbered rule, with no tool name. It follows the connection's scopes and slot range: a read-only connection's has no write rules, and one without `saveslot.schema` or limited to some slots none of the sentences on creating a slot. `saveslot snippet` prints the default connection's, and its Chinese edition has the rules in English, as their source has them. The contract package gives `TOOL_SCOPES` and `toolsOfScopes`, the tools the server lists to a set of scopes.
  
  New commands: `saveslot snippet <host> --write` and `--remove` (only a section that is what saveslot last wrote; otherwise the difference is shown and nothing removed); `saveslot skill [--path]`; `saveslot skill install <host>` and `saveslot skill uninstall <host> [--force]`. The skill's single source is `skills/saveslot/` in the repository, its rules rendered from the contract package word for word as the server's `instructions` has them, and it is published with the `@fluxvita/saveslot` package. An installed skill carries a manifest (every entry's path and hash, and the installing version, which is also in its `SKILL.md` header); only a directory that has saveslot's manifest and matches it exactly is replaced or removed, the replacement leaving either the old directory or the new one; symbolic links inside it are never followed, and a skill directory that is itself a link is refused. `saveslot status` and `saveslot doctor` say when an installed skill is older than this saveslot.
- 0fe0a7f: A schema draft whose linked table names a provider the deployment does not configure, while it configures another, is refused with `validation_failed` and the new detail code `link_provider_unknown` at `tables/<i>/link/provider`, carrying `providers`, the names configured (`channels` in this version). Before, it was answered `unavailable` `linked_not_configured`, which read as a service not ready and gave no `path`. A deployment with no provider at all still answers `unavailable` `linked_not_configured`, and so does a registered linked table whose provider is no longer configured, read or refreshed. The MCP text of the new detail names the configured names and says to copy each table's `link` as `channel_tables` gives it; `linked_not_configured` now says the provider needed is not configured (none at all, or a registered table's gone), and that it is for whoever runs the saveslot to set it up. `LinkedProviders`, which a deployment gives the kernel, carries the names configured (built with `linkedProviders`).
- 240f579: Two warnings say how a local time without an offset was read when its zone's clock skips it or shows it twice: `local_time_shifted` (taken later by the length of the gap) and `local_time_ambiguous` (the earlier taken), each with `from`, the text as written, and `to`, the value taken. They are given for a `zoned_datetime` value written with a zone name only or with neither zone nor offset, for a write's time points (`valid_from`, `valid_to`, a premise's `valid_at` and `valid_during`), and for a query's time points and comparison values; on a table with day granularity a skipped time is said only when the shift moves it to another day. The rule itself is unchanged, and a time written with an offset gives neither. Over MCP and in the CLI each is a line of its own.
- 4e24988: MCP has the six Artifact tools: `artifact_blocks`, `artifact_list`, `artifact_get`, `artifact_create`, `artifact_update` and `artifact_delete`. They are listed only to a connection with `saveslot.artifact`, the three reads too. The scope is issued as any scope is: on the command line when asked for, and over OAuth when a client asks for it or for no scope, the authorization page preselecting it, labelled "Make, change and delete live boards and reports". The six tools' descriptions and input schemas take at most 1,000 tokens together. A Spec, a JSON Patch and an evaluation's parameters are given as JSON text, and a Spec's text is stored as it was sent. `artifact_get` gives the Spec whole inside one untrusted boundary, and an evaluation's queries as `record_sql` gives its rows, cut one by one at the result limit. A deletion's preview and receipt, and a schema change's receipt, name the boards they touch. With `saveslot.artifact` the server's instructions say when to make a board, in one short line where the paragraph would not fit, and not at all only where that would not fit either. `artifact_list` and `artifact_get` take no `limit`, `artifact_update` and `artifact_delete` no `idempotency_key`, and `artifact_create` and `artifact_update` no `note` over MCP. `saveslot <command> --help` shows the Artifact commands' lines.
- 7476da4: The rows `record_read` reads and the rows of `history_as_of` put one untrusted boundary around each row's values instead of one around each string: the cells are written as JSON, as in `record_sql`'s table (strings quoted, `null`, numbers and `true` / `false` as they are, a quantity as `"5 km"`), so a bar or a line end in a value cannot make a cell or a row, and an empty value and the string `"—"` are told apart. The row's ID, `ver`, a state table's interval and saveslot's flags stay outside the boundary; an untrusted fragment of a flag (a proposed value, the name after `last changed by`) has a boundary of its own beside the row's; a value shown in part has its note after the row's closing tag, naming the column. Boundary numbers are 64-bit (16 hex digits), still one per result. The CLI's piped output follows the same rules for `saveslot record read` and `saveslot history as-of`, with a line naming the columns; its terminal output is unchanged.
- 273b659: An agent does what the user clearly asks for and tells them afterwards. Asked for a slot, or to keep records of a kind of thing no slot fits (an empty slot, one from a template or one the agent drafts), it creates the slot and then says what it created: the slot, its tables and its fields with their units, so the user can ask for changes. When the user states something to record and no table fits, it adds the table in the same turn and records it there. A structural change the user asks for that loses no data, such as a rename, it submits and confirms itself, then says so. It asks first only for a change of its own, for dropping a table that has records (saying which table and how many records it has, which then no longer appear in current reads), and when the user asks to see a plan first; a remark, a question or a supposition creates no slot and no table. A source the user has connected that fits a slot goes in at once, in a draft that only adds linked tables (it holds no data, and dropping it loses none), and the user is told afterwards what was added.
  
  R2 and R3 of the server's `instructions`, the `Precondition:` of `slot_create` and `slot_change`, the line for a user with no slots, the receipt and the detail of a schema change that waits, the help of `saveslot slot create` and `saveslot slot change`, the `## saveslot` host text and saveslot's skill say so.

### Patch Changes

- 9c79fc9: `record_lookup` is not offered in this version: it waits for a stronger matching of the user's words. MCP lists no `record_lookup` to any credential and the `instructions`' routing table starts from `slot_list` again; HTTP `POST /v1/lookup` answers `not_in_this_version`; the command line has no `saveslot record lookup`, and `saveslot help agent` and saveslot's skill no longer name it. The operation stays in the kernel, and the hints of `slot_list` are given as before.
- 9d301b4: A deletion no longer lists blocks it has nothing to do with, and no longer misses blocks it must clear, after a cancellation made while another deletion was pending on the same row. Before, such a later deletion compared its own replay with blocks that cancellation gave, made with the other deletion in effect:
  - carrying it out could erase the row's point-in-time history: `history` as of a moment before the deleted write returned no rows;
  - in the mirror case it left blocks resting on what it deleted.
  
  An awaiting item's proposal entries now name every contribution their value and interval ends come from, and a deletion lists them by that. Entries written by earlier versions name only the proposal itself: a deletion lists such an entry when any entry ever given for its item rests on what it deletes, including entries given under a deletion that was later cancelled. Before, an entry an earlier deletion had refreshed could keep a deleted value or interval end readable after the deletion was carried out.
  
  Current values were not affected.
  
  What this release cannot undo:
  - **Deletions already carried out.** Their effects stay: point-in-time history they erased stays erased, and content they left in an item's entries stays in the log.
  - **Deletions confirmed before this release.** A deletion confirmed in the 24 hours before the upgrade, on a row that had a cancellation while another deletion was pending, keeps the list of positions its confirmation recorded. To get the new list, cancel it and confirm it again. That restarts its 24-hour grace period, and its content is readable in between. The cancellation can be refused, and the recorded list is then carried out, when:
    - another deletion on the row was carried out;
    - the row was written or decided on during the grace period;
    - the grace period is over.
- 6e035d8: `record_read`'s `clip` and `coalesce` now say in the tool list that they apply only to a state table read with `valid_from`. Agents often sent `coalesce: false` without an interval, which the server refuses; what the server accepts and refuses is unchanged.
- b2f61c0: The tool list the server gives an agent is shorter: with the default scopes, 6,821 tokens instead of 6,933. A parameter that several write tools share is now described in full once, on `record_write` or `slot_create`, and the other tools point to it when that tool is listed; this covers `idempotency_key`, `sv` and `evidence`. Two parameter descriptions say the same in fewer words. The server's `instructions` no longer explain `task` in their glossary, since every tool's `task` parameter does; the room this frees brings back the last entry of the routing table for the default scopes. The skill and `saveslot help agent` are unchanged.
- 8e16a54: Three tool descriptions now say a rule agents often missed: `record_read`'s `where` gives `op` in every condition, `=` included; `entity` and `entity_key` are for state tables (other tables are named by `row`); and a write's `premises` are other records, not the op's own. What the server accepts and refuses is unchanged.
- Updated dependencies [9743982]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [8d71a1b]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [0b91bc8]
- Updated dependencies [bafb091]
- Updated dependencies [774a1e1]
- Updated dependencies [55624f4]
- Updated dependencies [524df28]
- Updated dependencies [fcfcfe9]
- Updated dependencies [4e24988]
- Updated dependencies [385cf79]
- Updated dependencies [ccb0421]
- Updated dependencies [aec92ff]
- Updated dependencies [9d301b4]
- Updated dependencies [aec92ff]
- Updated dependencies [73e8aba]
- Updated dependencies [edebc0b]
- Updated dependencies [0fe0a7f]
- Updated dependencies [240f579]
- Updated dependencies [eb50964]
- Updated dependencies [4e24988]
- Updated dependencies [bb70025]
- Updated dependencies [49e22b3]
- Updated dependencies [010baa2]
- Updated dependencies [4e24988]
- Updated dependencies [6dc0f2f]
- Updated dependencies [ee105e4]
- Updated dependencies [44ac473]
- Updated dependencies [5afc428]
- Updated dependencies [61d2923]
- Updated dependencies [4e24988]
- Updated dependencies [7476da4]
- Updated dependencies [904ae7d]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [273b659]
  - @fluxvita/saveslot-daemon@0.5.0
  - @fluxvita/saveslot-cli@0.5.0

## 0.5.0-rc.2

### Patch Changes

- 9d301b4: A deletion no longer lists blocks it has nothing to do with, and no longer misses blocks it must clear, after a cancellation made while another deletion was pending on the same row. Before, such a later deletion compared its own replay with blocks that cancellation gave, made with the other deletion in effect:
  - carrying it out could erase the row's point-in-time history: `history` as of a moment before the deleted write returned no rows;
  - in the mirror case it left blocks resting on what it deleted.
  
  An awaiting item's proposal entries now name every contribution their value and interval ends come from, and a deletion lists them by that. Entries written by earlier versions name only the proposal itself: a deletion lists such an entry when any entry ever given for its item rests on what it deletes, including entries given under a deletion that was later cancelled. Before, an entry an earlier deletion had refreshed could keep a deleted value or interval end readable after the deletion was carried out.
  
  Current values were not affected.
  
  What this release cannot undo:
  - **Deletions already carried out.** Their effects stay: point-in-time history they erased stays erased, and content they left in an item's entries stays in the log.
  - **Deletions confirmed before this release.** A deletion confirmed in the 24 hours before the upgrade, on a row that had a cancellation while another deletion was pending, keeps the list of positions its confirmation recorded. To get the new list, cancel it and confirm it again. That restarts its 24-hour grace period, and its content is readable in between. The cancellation can be refused, and the recorded list is then carried out, when:
    - another deletion on the row was carried out;
    - the row was written or decided on during the grace period;
    - the grace period is over.
- 6e035d8: `record_read`'s `clip` and `coalesce` now say in the tool list that they apply only to a state table read with `valid_from`. Agents often sent `coalesce: false` without an interval, which the server refuses; what the server accepts and refuses is unchanged.
- 8e16a54: Three tool descriptions now say a rule agents often missed: `record_read`'s `where` gives `op` in every condition, `=` included; `entity` and `entity_key` are for state tables (other tables are named by `row`); and a write's `premises` are other records, not the op's own. What the server accepts and refuses is unchanged.
- Updated dependencies [9d301b4]
  - @fluxvita/saveslot-daemon@0.5.0-rc.2
  - @fluxvita/saveslot-cli@0.5.0-rc.2

## 0.5.0-rc.1

### Patch Changes

- b2f61c0: The tool list the server gives an agent is shorter: with the default scopes, 6,821 tokens instead of 6,933. A parameter that several write tools share is now described in full once, on `record_write` or `slot_create`, and the other tools point to it when that tool is listed; this covers `idempotency_key`, `sv` and `evidence`. Two parameter descriptions say the same in fewer words. The server's `instructions` no longer explain `task` in their glossary, since every tool's `task` parameter does; the room this frees brings back the last entry of the routing table for the default scopes. The skill and `saveslot help agent` are unchanged.
- Updated dependencies [0b91bc8]
  - @fluxvita/saveslot-cli@0.5.0-rc.1
  - @fluxvita/saveslot-daemon@0.5.0-rc.1

## 0.5.0-rc.0

### Minor Changes

- 8d71a1b: `catalog` at the `list` level gives each slot `hints`, worked out when read from its data: `common`, its common values (at most 8, from the latest 1,000 rows of each visible base table: every `enum` field, and a `text` field whose values repeat, such as a payee or a place); `latest`, the latest record not after today; and `rows_about`, the order of magnitude of its rows. Nothing is stored and no row version is read. The hints of a page total at most 6,000 characters, and `hints_omitted` counts the slots past that. MCP `slot_list` and `saveslot slot list` show them on a line under each slot; `slot_list`'s description says so.
  
  `lookup` matches words against the values of those counted `text` fields too (`text_value`): a value matches when it appears whole in `about`, and gives a condition as an `enum` value does. A payee or a place the user names now finds the table it is in.
- 774a1e1: `saveslot help agent` and `saveslot skill` print their output between a first and an end line (`[saveslot:start] <name> <version>: …` and `[saveslot:end] <name> <version>`), so an agent whose host cut the output to a preview knows it read only part and reads the whole again. The lines are not in `--json` output or in the skill's files. `saveslot skill --out <dir> [--host <host>]` writes the files `skill install` installs, without the manifest, into a directory that does not exist or is empty, for plugin repositories to take in their build.
- 55624f4: The CLI's commands are named "group action" and correspond one to one with the MCP tools: `saveslot record read` and `record sql` (were `query` and `sql`), `history show` (was `history <table> <row>`) and `history as-of <table> [<row or entity>] <point>` (was `history <table> <row> --as-of`), `source find [<words>]` and `source get` (were `sources …`), `slot describe` (was `slot show`), `slot templates` (was `schema templates`), `slot definition [-o <file>]`, `slot change <file>`, `deletion preview`, `deletion apply` and `deletion cancel` (were `delete …`), `channel list` and `channel tables`, and `connection list`, `revoke`, `rename` and `slots` (were `connections …`).
  
  **The old spellings still work in 0.5.x**: each runs as its new command and says the new spelling on standard error. The next minor version removes them, so scripts that use them break then: `query`, `sql`, `sources`, `history <table> <row>`, `slot show`, `schema templates`, `schema get`, `schema draft` (as `slot change` when the document carries a slot ID, `slot create` otherwise), `connections …` and `delete …`.
  
  - `saveslot record write`, `record undo` and `record upsert` take the MCP tool's JSON arguments (`--args '<json>'`, or `--args -` from standard input), turned into the contract's `write` by the same code as the tool's, and send it over HTTP; the receipt is written in the CLI's words with its next steps as commands, and `--json` gives the contract's receipt. They run only with a connection instance's token in `SAVESLOT_TOKEN`; without it they exit 6 and say to run `saveslot connect shell`.
  - `saveslot connect shell --name <name> [--scope …] [--slots …]` issues a connection instance for an Agent that has a shell, prints its token once, and says to set it as that Agent's `SAVESLOT_TOKEN` in the environment the host gives the Agent, not in the user's own login shell.
  - The commands only the user session runs (`connect`, `connect shell`, `connection …`, `slot remove`, `policy set`, `reads`, `verify`, `export`, `import`) refuse while `SAVESLOT_TOKEN` is set (exit 6) and say to unset it.
  - `saveslot <group> --help` (and `saveslot <group> <action> --help`) gives, after the group's usage lines, what each of its commands that is an MCP tool's does, in the fixed lines of that tool's description (`Use for:`, `Not for:`, `Effect:`, `Precondition:`, `Returns:`), the tools named as commands.
  - `saveslot help agent` prints the glossary, the routing table and the numbered rules, from the same source as the server's `instructions`, with the commands written in the CLI's form.
  - `--yes` is taken by `setup`, `connect`, `slot remove`, `connection slots`, `connection revoke`, `policy set`, `pending resolve`, `deletion apply`, `deletion cancel`, `export` and `import` only; any other command given it is a usage error.
  
  The client has `write`, `channels` and `channelTables`. The contract package has the write tools' argument conversion and refusals (`writeToolCall`), which the server's MCP tools use too.
- 524df28: Connecting Claude Code or Codex now ends with saveslot's text and skill in place. `saveslot setup` and `saveslot connect <host>` show, in the one consent of connecting, the host's user-level instruction file (`~/.claude/CLAUDE.md`, or `AGENTS.md` in `$CODEX_HOME` or `~/.codex`) with the whole `## saveslot` section, and the skill directory (`~/.claude/skills/saveslot/`, or `skills/saveslot/` in Codex's home, never `~/.agents/skills/`) with its files, and write them once agreed; `--yes` agrees where no one can be asked. An existing `## saveslot` section is replaced in place, up to the next heading of the same or a higher level (a `#` in a code block is not a heading), and the rest of the file is left as it is; a section saveslot did not write, or one edited since, is shown whole as what would be replaced, and answering no keeps it. saveslot keeps the path and hash of what it last wrote to each file in `host-files.json` under the home. The file is written through a temporary file and a rename, through a symbolic link to the file it points to; a write that fails does not fail connecting, and the connecting message is printed as before.
  
  The `## saveslot` section is rendered from the rules' one source in the contract package, in the user's voice: the two lines before the rules, then every numbered rule, with no tool name. It follows the connection's scopes and slot range: a read-only connection's has no write rules, and one without `saveslot.schema` or limited to some slots none of the sentences on creating a slot. `saveslot snippet` prints the default connection's, and its Chinese edition has the rules in English, as their source has them. The contract package gives `TOOL_SCOPES` and `toolsOfScopes`, the tools the server lists to a set of scopes.
  
  New commands: `saveslot snippet <host> --write` and `--remove` (only a section that is what saveslot last wrote; otherwise the difference is shown and nothing removed); `saveslot skill [--path]`; `saveslot skill install <host>` and `saveslot skill uninstall <host> [--force]`. The skill's single source is `skills/saveslot/` in the repository, its rules rendered from the contract package word for word as the server's `instructions` has them, and it is published with the `@fluxvita/saveslot` package. An installed skill carries a manifest (every entry's path and hash, and the installing version, which is also in its `SKILL.md` header); only a directory that has saveslot's manifest and matches it exactly is replaced or removed, the replacement leaving either the old directory or the new one; symbolic links inside it are never followed, and a skill directory that is itself a link is refused. `saveslot status` and `saveslot doctor` say when an installed skill is older than this saveslot.
- 0fe0a7f: A schema draft whose linked table names a provider the deployment does not configure, while it configures another, is refused with `validation_failed` and the new detail code `link_provider_unknown` at `tables/<i>/link/provider`, carrying `providers`, the names configured (`channels` in this version). Before, it was answered `unavailable` `linked_not_configured`, which read as a service not ready and gave no `path`. A deployment with no provider at all still answers `unavailable` `linked_not_configured`, and so does a registered linked table whose provider is no longer configured, read or refreshed. The MCP text of the new detail names the configured names and says to copy each table's `link` as `channel_tables` gives it; `linked_not_configured` now says the provider needed is not configured (none at all, or a registered table's gone), and that it is for whoever runs the saveslot to set it up. `LinkedProviders`, which a deployment gives the kernel, carries the names configured (built with `linkedProviders`).
- 240f579: Two warnings say how a local time without an offset was read when its zone's clock skips it or shows it twice: `local_time_shifted` (taken later by the length of the gap) and `local_time_ambiguous` (the earlier taken), each with `from`, the text as written, and `to`, the value taken. They are given for a `zoned_datetime` value written with a zone name only or with neither zone nor offset, for a write's time points (`valid_from`, `valid_to`, a premise's `valid_at` and `valid_during`), and for a query's time points and comparison values; on a table with day granularity a skipped time is said only when the shift moves it to another day. The rule itself is unchanged, and a time written with an offset gives neither. Over MCP and in the CLI each is a line of its own.
- eb50964: A new read operation, `lookup` (MCP `record_lookup`, `POST /v1/lookup`, `saveslot record lookup <about>`): a few of the user's words in `about` and a period in `period` (`this month`, `last 14 days`, `2026-11`, …) give, in one call, the table they name, the count and the sum, average, minimum and maximum of its numeric fields, optionally grouped by day, week, month or year, and the latest rows. Words are folded as `keymatch@1` folds them (NFKC and simple case folding; the new `foldCase` in `schema-core`) and matched only against table names, aliases, field names and `enum` values (a field or slot name alone never answers), with no model: the same data and parameters give the same result. Tables tied on score come back as `ambiguous`, nothing matched as `no_match` with the closest tables or the slots in range; neither is an error. A matched value gives a condition only when its word matched values of one field and not the table's name or an alias, at most one condition per word. The result says which table, fields and conditions were used and gives the SQL it ran; handed to `sql`, each statement gives the same rows. Each statement runs and is recorded as `sql` runs and records it. A linked table is read as `sql` reads one: `period` becomes its `FOR VALID_TIME FROM … TO …`, without one its default window, said in `linked`. Two new warnings: `period_not_applied` and `group_by_unavailable`.
  
  The server's `instructions` now point a number, a total or the latest few at `record_lookup`, which takes "(start here)" from `slot_list`'s title; `record_read`'s title is now "Read this user's records row by row".
- 4e24988: MCP has the six Artifact tools: `artifact_blocks`, `artifact_list`, `artifact_get`, `artifact_create`, `artifact_update` and `artifact_delete`. They are listed only to a connection with `saveslot.artifact`, the three reads too. The scope is issued as any scope is: on the command line when asked for, and over OAuth when a client asks for it or for no scope, the authorization page preselecting it, labelled "Make, change and delete live boards and reports". The six tools' descriptions and input schemas take at most 1,000 tokens together. A Spec, a JSON Patch and an evaluation's parameters are given as JSON text, and a Spec's text is stored as it was sent. `artifact_get` gives the Spec whole inside one untrusted boundary, and an evaluation's queries as `record_sql` gives its rows, cut one by one at the result limit. A deletion's preview and receipt, and a schema change's receipt, name the boards they touch. With `saveslot.artifact` the server's instructions say when to make a board, in one short line where the paragraph would not fit, and not at all only where that would not fit either. `artifact_list` and `artifact_get` take no `limit`, `artifact_update` and `artifact_delete` no `idempotency_key`, and `artifact_create` and `artifact_update` no `note` over MCP. `saveslot <command> --help` shows the Artifact commands' lines.
- 7476da4: The rows `record_read` reads and the rows of `history_as_of` put one untrusted boundary around each row's values instead of one around each string: the cells are written as JSON, as in `record_sql`'s table (strings quoted, `null`, numbers and `true` / `false` as they are, a quantity as `"5 km"`), so a bar or a line end in a value cannot make a cell or a row, and an empty value and the string `"—"` are told apart. The row's ID, `ver`, a state table's interval and saveslot's flags stay outside the boundary; an untrusted fragment of a flag (a proposed value, the name after `last changed by`) has a boundary of its own beside the row's; a value shown in part has its note after the row's closing tag, naming the column. Boundary numbers are 64-bit (16 hex digits), still one per result. The CLI's piped output follows the same rules for `saveslot record read` and `saveslot history as-of`, with a line naming the columns; its terminal output is unchanged.
- 273b659: An agent does what the user clearly asks for and tells them afterwards. Asked for a slot, or to keep records of a kind of thing no slot fits (an empty slot, one from a template or one the agent drafts), it creates the slot and then says what it created: the slot, its tables and its fields with their units, so the user can ask for changes. When the user states something to record and no table fits, it adds the table in the same turn and records it there. A structural change the user asks for that loses no data, such as a rename, it submits and confirms itself, then says so. It asks first only for a change of its own, for dropping a table that has records (saying which table and how many records it has, which then no longer appear in current reads), and when the user asks to see a plan first; a remark, a question or a supposition creates no slot and no table. A source the user has connected that fits a slot goes in at once, in a draft that only adds linked tables (it holds no data, and dropping it loses none), and the user is told afterwards what was added.
  
  R2 and R3 of the server's `instructions`, the `Precondition:` of `slot_create` and `slot_change`, the line for a user with no slots, the receipt and the detail of a schema change that waits, the help of `saveslot slot create` and `saveslot slot change`, the `## saveslot` host text and saveslot's skill say so.

### Patch Changes

- Updated dependencies [9743982]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [8d71a1b]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [bafb091]
- Updated dependencies [774a1e1]
- Updated dependencies [55624f4]
- Updated dependencies [524df28]
- Updated dependencies [fcfcfe9]
- Updated dependencies [4e24988]
- Updated dependencies [385cf79]
- Updated dependencies [ccb0421]
- Updated dependencies [aec92ff]
- Updated dependencies [aec92ff]
- Updated dependencies [73e8aba]
- Updated dependencies [edebc0b]
- Updated dependencies [0fe0a7f]
- Updated dependencies [240f579]
- Updated dependencies [eb50964]
- Updated dependencies [4e24988]
- Updated dependencies [bb70025]
- Updated dependencies [49e22b3]
- Updated dependencies [010baa2]
- Updated dependencies [4e24988]
- Updated dependencies [6dc0f2f]
- Updated dependencies [ee105e4]
- Updated dependencies [44ac473]
- Updated dependencies [5afc428]
- Updated dependencies [61d2923]
- Updated dependencies [4e24988]
- Updated dependencies [7476da4]
- Updated dependencies [904ae7d]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [273b659]
  - @fluxvita/saveslot-daemon@0.5.0-rc.0
  - @fluxvita/saveslot-cli@0.5.0-rc.0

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
