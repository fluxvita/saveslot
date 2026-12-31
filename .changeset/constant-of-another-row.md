---
"@fluxvita/saveslot-kernel": patch
---

Deleting a source that wrote to one row no longer clears records of other rows, of the same table or another, that the same schema change filled a constant into. The log names such a constant by the schema change and the field, not by the row, and the deletion took every record naming it for its own: the entries of another row's pending items were cleared for good, and in a log written by a pre-release of 0.7.0 so was a write's interval, after which the log no longer replayed. No released version is affected: they refuse such a deletion.
