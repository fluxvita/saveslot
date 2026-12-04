# @fluxvita/saveslot-contract-core

## 0.3.0

### Minor Changes

- aded1b6: An event of a known type at a format version newer than this one knows now stops `apply` with `unknown_version`, as an unknown version string does, instead of `invalid`: it is a log a newer saveslot wrote, not a malformed one. `parseEvent` gives it as its own kind, and `headerCheck` tells the two apart for a header alone. An import refused as `unsupported_format` gives `kind` in its details: `newer_version` for a manifest, an event or a version string newer than this version knows, `unrecognized` otherwise.
- b26c23a: A schema draft on a slot that already has data can add a derived table, change a derived table's description and aliases, or turn a base table that was never written into a derived one. The new derived table is computed in full from the data already there when the draft takes effect, so its first read is complete. A rule that fails on the data refuses the draft (`validation_failed`, `rule_sql_rejected`); when it fails only on data written while the draft waited, the confirmation is refused with `draft_outdated` and the new reason `rule_eval_failed`, and the draft stays pending. When the same draft also rebuilds a table that has been written, the derived table is filled in the migration's switch, and a rule that fails on the data then fails the migration (`build_failed`). The draft's receipt gives the rows each such derived table gets in `impact.derived_changed`. A new derived table that reads a field the same draft adds or changes on a written table is not provided yet (`not_in_this_version`): add the field first. Changing a derived table's rule or fields on such a slot is still not provided.
- 00e072f: The event format knows each event type's format versions (`FORMAT_VERSIONS`): every type at 1, and `slot.policy_set` also at 2, a change of a slot's policy as a head event by a user. A `v` not listed for its type is refused where the event is parsed, so apply stops on it. The kernel's `policySet` changes a slot's `auto_apply` (the whole set after the change; the other policy keys cannot be changed), not retroactively: an open `schema_change` item stays pending, and drafts submitted after it are judged by the new policy. The same set as now records nothing. It is not reachable over HTTP or the command line yet.

## 0.3.0-rc.1

No changes in this release.

## 0.3.0-rc.0

### Minor Changes

- b26c23a: A schema draft on a slot that already has data can add a derived table, change a derived table's description and aliases, or turn a base table that was never written into a derived one. The new derived table is computed in full from the data already there when the draft takes effect, so its first read is complete. A rule that fails on the data refuses the draft (`validation_failed`, `rule_sql_rejected`); when it fails only on data written while the draft waited, the confirmation is refused with `draft_outdated` and the new reason `rule_eval_failed`, and the draft stays pending. When the same draft also rebuilds a table that has been written, the derived table is filled in the migration's switch, and a rule that fails on the data then fails the migration (`build_failed`). The draft's receipt gives the rows each such derived table gets in `impact.derived_changed`. A new derived table that reads a field the same draft adds or changes on a written table is not provided yet (`not_in_this_version`): add the field first. Changing a derived table's rule or fields on such a slot is still not provided.
- 00e072f: The event format knows each event type's format versions (`FORMAT_VERSIONS`): every type at 1, and `slot.policy_set` also at 2, a change of a slot's policy as a head event by a user. A `v` not listed for its type is refused where the event is parsed, so apply stops on it. The kernel's `policySet` changes a slot's `auto_apply` (the whole set after the change; the other policy keys cannot be changed), not retroactively: an open `schema_change` item stays pending, and drafts submitted after it are judged by the new policy. The same set as now records nothing. It is not reachable over HTTP or the command line yet.

## 0.2.2

No changes in this release.

## 0.2.1

No changes in this release.

## 0.2.0

### Patch Changes

- 90ab30a: A paging cursor expires once a deletion is confirmed or cancelled in the tenant after its first page: the next page is refused with `handle_expired`, reason `deletion_changed` (new), and the caller reads again from the first page. What a read leaves out changed between the pages, so one round of paging could have given a stretch twice or missed one. A deletion carried out without a confirmation or cancellation in between does not expire a cursor. Privacy deletion is not offered in this version, so no cursor expires this way yet.

## 0.2.0-rc.2

No changes in this release.

## 0.2.0-rc.1

No changes in this release.

## 0.2.0-rc.0

### Patch Changes

- 90ab30a: A paging cursor expires once a deletion is confirmed or cancelled in the tenant after its first page: the next page is refused with `handle_expired`, reason `deletion_changed` (new), and the caller reads again from the first page. What a read leaves out changed between the pages, so one round of paging could have given a stretch twice or missed one. A deletion carried out without a confirmation or cancellation in between does not expire a cursor. Privacy deletion is not offered in this version, so no cursor expires this way yet.

## 0.1.0

No changes in this release.

## 0.1.0-rc.0

No changes in this release.
