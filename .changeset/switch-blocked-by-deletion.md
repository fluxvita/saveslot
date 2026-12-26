---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot": patch
---

A schema change no longer takes away the cancellation of a privacy deletion in its grace period. Before, a draft that rebuilt or dropped a table a pending deletion had touched left that deletion with no way to be cancelled, and nothing said so; one that added the first `ref` to such a table could do the same, even while it only waited or after it was rejected. Such a draft now cannot be confirmed while the deletion is pending: `resolve` answers `invalid_argument` (`pending_deletion_target`) with the deletions and when the last of them is due. Its item carries `blocked`, in the list too, and can still be rejected. Once the deletion has run or is cancelled, the same draft can be confirmed. A draft with a first `ref` that would apply at once is refused by `schema_draft` with the same error, to be submitted again then. A draft that only waits, or was rejected, takes no cancellation away.

Rebuilding or dropping a table also means that a source that recorded something in it before can no longer be deleted, with anything it recorded in other tables, and neither can one that later changes those records; records added afterwards can. This is now said. The impact of a draft that waits, and the receipt of its confirmation, name these tables in a new optional member, `source_deletion_lost`; MCP, the command line and the web viewer say it before the confirmation, with what to do: delete first what is to go, and wait until that deletion has run.

A draft that only adds optional fields (other than a first `ref`), or changes other tables, names or descriptions, is confirmed as before.
