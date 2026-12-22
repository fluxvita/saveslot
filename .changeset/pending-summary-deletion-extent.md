---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

`pending` takes `summary` at the list level (`GET /v1/pending?summary=true`): each item, closed ones too, gets a line without any field value: the fields involved by their names in the item's version and in the table's order (an awaiting item's proposal and a conflict item's unit, none when a whole row is revoked; a flagged item's `duplicate_keys` group, always), a schema change's number of changes, or a deletion's totals. It does not count as reading the item; the MCP tool still does not take it. A deletion item's details name what it deletes by IDs: its `sources` in the order of its confirmation and its `rows` in the order the confirmation lists them (`k` as a number), at most 50 of each, also once executed or cancelled. A privacy deletion's preview gives `grace_until`, worked out when the preview is given (by its handle too) and not bound by the handle. A schema change's renames carry `from`, the name in the version the draft was written on, in the `schema_draft` receipt and the item's details; MCP and the command line show a rename as "old → new". `sources` (`get`) lists at most 50 entries of `produced`, the earliest by operation, with `produced_total` counting the tables the caller sees; MCP and the command line say how many more were not listed. The contract's `PendingListItem` gives `sv`, and its `SchemaChange`, `DeletionDetail`, `DeletionPreviewResult`, `SourcesGetResult` and `PendingParams` the new fields.
