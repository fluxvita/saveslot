---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

A source can now be deleted, and the deletion cancelled, when it wrote to a row that a schema change filled a constant `backfill` into. Until now such a deletion was refused whole. On a table that keeps values over time, a filled stretch is removed with any source that stated one of its ends, and comes back when the deletion is cancelled; on the other tables the constant stays for as long as the row does.

One case is still refused (`not_in_this_version`, `kind` `item_numbered_anew`): a write was undone after the schema change while a filled constant lay over it, and the deletion would take that constant away, leaving the undo more to put back. Nothing is deleted then. The error names the undone operation in `undone`: deleting every source of that operation together with the others may go through. Cancelling a deletion can be refused for the same reason while a later deletion of the same rows is pending; the error then names in `deletions` those to cancel first.

Releases before 0.7.0 did not always record who stated the day a filled stretch begins or ends on. A deletion finds those days in the log and clears them with the source. Should it meet one it cannot clear, it is refused whole (`kind` `day_without_source`), and nothing is deleted.

Incompatible: `source_deletion_lost` is removed from `SchemaImpact` and from the `schema` part of the result of `pending_resolve`, with the lines that the MCP server, the CLI and the web viewer wrote for it. It listed the tables whose earlier sources a schema change made undeletable, and there are none now. A client that reads it should stop; drafts and decisions made with 0.6.x read as before, without it.
