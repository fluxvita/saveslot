---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A source can now be deleted, and the deletion cancelled, when it wrote to a row that a schema change filled a constant `backfill` into. Until now such a deletion was refused whole. On a table that keeps values over time, a filled stretch is removed with any source that stated one of its ends, and comes back when the deletion is cancelled; on the other tables the constant stays for as long as the row does.

One case is still refused (`not_in_this_version`, `kind` `item_numbered_anew`): a write was undone after the schema change while a filled constant lay over it, and the deletion would take that constant away, leaving the undo more to put back. Nothing is deleted then. The error names the undone operation in `undone`: deleting every source of that operation together with the others may go through. Cancelling a deletion can be refused for the same reason while a later deletion of the same rows is pending; the error then names in `deletions` those to cancel first.

Releases before 0.7.0 did not always record who stated the day a filled stretch begins or ends on. A deletion finds those days in the log and clears them with the source. Should it meet one it cannot clear, it is refused whole (`kind` `day_without_source`), and nothing is deleted.

`source_deletion_lost`, which listed the tables whose earlier sources a schema change made undeletable, is no longer given; it stays in the contract's types until a later minor version removes it.

A deletion previewed before a schema change is no longer carried out as previewed: the confirmation gives `preview_outdated` with the preview as it is now, since the change may have altered what the deletion does to the rows.
