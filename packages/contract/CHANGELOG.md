# @fluxvita/saveslot-contract

## 0.3.0

### Minor Changes

- aded1b6: An event of a known type at a format version newer than this one knows now stops `apply` with `unknown_version`, as an unknown version string does, instead of `invalid`: it is a log a newer saveslot wrote, not a malformed one. `parseEvent` gives it as its own kind, and `headerCheck` tells the two apart for a header alone. An import refused as `unsupported_format` gives `kind` in its details: `newer_version` for a manifest, an event or a version string newer than this version knows, `unrecognized` otherwise.
- 3656884: `history` `as_of` on a state table leaves out a stretch's start or end that came from content a pending deletion removed, and marks the stretch `partially_deleted`; a stretch with nothing left is not listed, and the result carries `partially_deleted`, a new optional field of `AsOfResult`. A `valid_at` hits only by the ends given. Paging positions of `as_of` on a state table have a new format, and one of the format before is answered `handle_expired` with the new reason `format_changed`: read again from the first page. MCP and the CLI write a missing end as "(deleted)". Privacy deletion is not offered in this version, so no read gives it yet.
- b26c23a: A schema draft on a slot that already has data can add a derived table, change a derived table's description and aliases, or turn a base table that was never written into a derived one. The new derived table is computed in full from the data already there when the draft takes effect, so its first read is complete. A rule that fails on the data refuses the draft (`validation_failed`, `rule_sql_rejected`); when it fails only on data written while the draft waited, the confirmation is refused with `draft_outdated` and the new reason `rule_eval_failed`, and the draft stays pending. When the same draft also rebuilds a table that has been written, the derived table is filled in the migration's switch, and a rule that fails on the data then fails the migration (`build_failed`). The draft's receipt gives the rows each such derived table gets in `impact.derived_changed`. A new derived table that reads a field the same draft adds or changes on a written table is not provided yet (`not_in_this_version`): add the field first. Changing a derived table's rule or fields on such a slot is still not provided.
- cf42915: Server mode: a process older than a tenant's storage format, during a rolling update, now answers `unavailable` with the reason `outdated` (no longer `stopping`, which again means only that the service is stopping), `retry_after` 1, and closes the connection (`Connection: close`, on `/v1` and on `/mcp` when a tool call of the request answered so), so that a retry behind a load balancer forwarding by connection may reach a newer process. A client retries after `retry_after`; still `outdated` after a while, an older version is still deployed or the service was rolled back, which is for the operator. The MCP wording says the server is older than the data's storage format and is being replaced. `outdated` is added to the contract's `unavailable` reasons.
- eeea3ad: `policy.set` is reachable: `PUT /v1/slots/{slot}/policy` with `{"auto_apply": [...]}` changes which schema changes a slot applies without a confirmation, for a user session only (a connection gets `insufficient_scope`); the slot by name only. The client has `slots.setPolicy`, and the command line `saveslot policy set <slot> --allow <class> --deny <class>`, which works out the whole set from the policy as it is, shows the change and asks first, and sends it by the slot's name. Given a name that no slot has but that is a slot's ID, the command line uses that slot; a name that looks like another slot's ID names its own slot. An `Idempotency-Key` is refused, as for `slots.remove`.
- 1e6fe07: `sql` reads common date forms it used to refuse instead of refusing them, and says so in a new `sql_rewritten` warning, one for each expression read as another form: `CURRENT_DATE`, `CURRENT_TIMESTAMP` and `now()` are read as `saveslot_today()` and `saveslot_now()`; `date_trunc('month', d)` on a date as `date_trunc('month', d::timestamp)::date`; a date plus or minus `INTERVAL 'n days|weeks|months|years'` as days added or months moved; `saveslot_now()` plus or minus hours, days or weeks as the instant saveslot works out; and a `zoned_datetime` column compared with a date or a local date-time as a comparison with the instants they stand for in the column's slot time zone. Derived rules and conversion expressions take exactly what they took before, and still record `rsql@1`; `sql` runs with `rsql@2`. A date form that stays refused says, in one line, the form that is taken, with the caller's own column, and no refusal points at `saveslot_date` any more.

### Patch Changes

- c4280d9: `pending` gives each item the schema version its values, units and field names are in (`sv`): the current one for an open item, and for a closed one the version current when it was last open. A closed item keeps that version's units and names after a schema switch that rebuilt its table, a dropped field's name included.
- Updated dependencies [aded1b6]
- Updated dependencies [b26c23a]
- Updated dependencies [00e072f]
  - @fluxvita/saveslot-contract-core@0.3.0

## 0.3.0-rc.1

### Minor Changes

- 1e6fe07: `sql` reads common date forms it used to refuse instead of refusing them, and says so in a new `sql_rewritten` warning, one for each expression read as another form: `CURRENT_DATE`, `CURRENT_TIMESTAMP` and `now()` are read as `saveslot_today()` and `saveslot_now()`; `date_trunc('month', d)` on a date as `date_trunc('month', d::timestamp)::date`; a date plus or minus `INTERVAL 'n days|weeks|months|years'` as days added or months moved; `saveslot_now()` plus or minus hours, days or weeks as the instant saveslot works out; and a `zoned_datetime` column compared with a date or a local date-time as a comparison with the instants they stand for in the column's slot time zone. Derived rules and conversion expressions take exactly what they took before, and still record `rsql@1`; `sql` runs with `rsql@2`. A date form that stays refused says, in one line, the form that is taken, with the caller's own column, and no refusal points at `saveslot_date` any more.

### Patch Changes

- @fluxvita/saveslot-contract-core@0.3.0-rc.1

## 0.3.0-rc.0

### Minor Changes

- 3656884: `history` `as_of` on a state table leaves out a stretch's start or end that came from content a pending deletion removed, and marks the stretch `partially_deleted`; a stretch with nothing left is not listed, and the result carries `partially_deleted`, a new optional field of `AsOfResult`. A `valid_at` hits only by the ends given. Paging positions of `as_of` on a state table have a new format, and one of the format before is answered `handle_expired` with the new reason `format_changed`: read again from the first page. MCP and the CLI write a missing end as "(deleted)". Privacy deletion is not offered in this version, so no read gives it yet.
- b26c23a: A schema draft on a slot that already has data can add a derived table, change a derived table's description and aliases, or turn a base table that was never written into a derived one. The new derived table is computed in full from the data already there when the draft takes effect, so its first read is complete. A rule that fails on the data refuses the draft (`validation_failed`, `rule_sql_rejected`); when it fails only on data written while the draft waited, the confirmation is refused with `draft_outdated` and the new reason `rule_eval_failed`, and the draft stays pending. When the same draft also rebuilds a table that has been written, the derived table is filled in the migration's switch, and a rule that fails on the data then fails the migration (`build_failed`). The draft's receipt gives the rows each such derived table gets in `impact.derived_changed`. A new derived table that reads a field the same draft adds or changes on a written table is not provided yet (`not_in_this_version`): add the field first. Changing a derived table's rule or fields on such a slot is still not provided.
- cf42915: Server mode: a process older than a tenant's storage format, during a rolling update, now answers `unavailable` with the reason `outdated` (no longer `stopping`, which again means only that the service is stopping), `retry_after` 1, and closes the connection (`Connection: close`, on `/v1` and on `/mcp` when a tool call of the request answered so), so that a retry behind a load balancer forwarding by connection may reach a newer process. A client retries after `retry_after`; still `outdated` after a while, an older version is still deployed or the service was rolled back, which is for the operator. The MCP wording says the server is older than the data's storage format and is being replaced. `outdated` is added to the contract's `unavailable` reasons.
- eeea3ad: `policy.set` is reachable: `PUT /v1/slots/{slot}/policy` with `{"auto_apply": [...]}` changes which schema changes a slot applies without a confirmation, for a user session only (a connection gets `insufficient_scope`); the slot by name only. The client has `slots.setPolicy`, and the command line `saveslot policy set <slot> --allow <class> --deny <class>`, which works out the whole set from the policy as it is, shows the change and asks first, and sends it by the slot's name. Given a name that no slot has but that is a slot's ID, the command line uses that slot; a name that looks like another slot's ID names its own slot. An `Idempotency-Key` is refused, as for `slots.remove`.

### Patch Changes

- c4280d9: `pending` gives each item the schema version its values, units and field names are in (`sv`): the current one for an open item, and for a closed one the version current when it was last open. A closed item keeps that version's units and names after a schema switch that rebuilt its table, a dropped field's name included.
- Updated dependencies [b26c23a]
- Updated dependencies [00e072f]
  - @fluxvita/saveslot-contract-core@0.3.0-rc.0

## 0.2.2

### Patch Changes

- @fluxvita/saveslot-contract-core@0.2.2

## 0.2.1

### Patch Changes

- @fluxvita/saveslot-contract-core@0.2.1

## 0.2.0

### Minor Changes

- 12c23c6: A closed item's details leave out a value a pending deletion removed: a conflict's `effective`, an awaiting item's `current` and a flagged item's `matched_values`. Each carries `partially_deleted`, a new optional field of `ConflictDetail.effective`, `AwaitingDetail.current` and `FlaggedDetail`; MCP and the CLI say so where it is set. Privacy deletion is not offered in this version, so no item has it yet.
- d5d9c8f: A conflict item's `previous` leaves out a value a pending deletion removed, and carries `partially_deleted`, a new optional field of `ConflictDetail.previous`; MCP and the CLI say so where it is set. Privacy deletion is not offered in this version, so no item has it yet.
- d5d9c8f: The `sources` reads give `total`: for a list, every source the filters take; for a search, every match, when every source the filters take fits in one call's scan (past that, no `total` is given and the next position says more may follow).
- d5d9c8f: `TimelineResultCode` gains `removed`, for a `history` timeline item whose content a deletion removed (before, such an item came out with an empty result). MCP and the CLI write it as "(removed by a deletion)". Privacy deletion is not offered in this version, so no item has it yet.

### Patch Changes

- 90ab30a: A paging cursor expires once a deletion is confirmed or cancelled in the tenant after its first page: the next page is refused with `handle_expired`, reason `deletion_changed` (new), and the caller reads again from the first page. What a read leaves out changed between the pages, so one round of paging could have given a stretch twice or missed one. A deletion carried out without a confirmation or cancellation in between does not expire a cursor. Privacy deletion is not offered in this version, so no cursor expires this way yet.
- Updated dependencies [90ab30a]
  - @fluxvita/saveslot-contract-core@0.2.0

## 0.2.0-rc.2

### Patch Changes

- @fluxvita/saveslot-contract-core@0.2.0-rc.2

## 0.2.0-rc.1

### Patch Changes

- @fluxvita/saveslot-contract-core@0.2.0-rc.1

## 0.2.0-rc.0

### Minor Changes

- 12c23c6: A closed item's details leave out a value a pending deletion removed: a conflict's `effective`, an awaiting item's `current` and a flagged item's `matched_values`. Each carries `partially_deleted`, a new optional field of `ConflictDetail.effective`, `AwaitingDetail.current` and `FlaggedDetail`; MCP and the CLI say so where it is set. Privacy deletion is not offered in this version, so no item has it yet.
- d5d9c8f: A conflict item's `previous` leaves out a value a pending deletion removed, and carries `partially_deleted`, a new optional field of `ConflictDetail.previous`; MCP and the CLI say so where it is set. Privacy deletion is not offered in this version, so no item has it yet.
- d5d9c8f: The `sources` reads give `total`: for a list, every source the filters take; for a search, every match, when every source the filters take fits in one call's scan (past that, no `total` is given and the next position says more may follow).
- d5d9c8f: `TimelineResultCode` gains `removed`, for a `history` timeline item whose content a deletion removed (before, such an item came out with an empty result). MCP and the CLI write it as "(removed by a deletion)". Privacy deletion is not offered in this version, so no item has it yet.

### Patch Changes

- 90ab30a: A paging cursor expires once a deletion is confirmed or cancelled in the tenant after its first page: the next page is refused with `handle_expired`, reason `deletion_changed` (new), and the caller reads again from the first page. What a read leaves out changed between the pages, so one round of paging could have given a stretch twice or missed one. A deletion carried out without a confirmation or cancellation in between does not expire a cursor. Privacy deletion is not offered in this version, so no cursor expires this way yet.
- Updated dependencies [90ab30a]
  - @fluxvita/saveslot-contract-core@0.2.0-rc.0

## 0.1.0

### Patch Changes

- @fluxvita/saveslot-contract-core@0.1.0

## 0.1.0-rc.0

### Patch Changes

- @fluxvita/saveslot-contract-core@0.1.0-rc.0
