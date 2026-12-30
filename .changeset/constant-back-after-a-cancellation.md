---
"@fluxvita/saveslot-kernel": patch
---

Cancelling a deletion gives back the constant a schema switch had filled into a field it added. Its cell was missing from the version table after the cancellation: `history` with `as_of` read the field as empty from then on, a field could no longer be added to the table, and nothing else could be deleted from the row. No released version is affected: they refuse such a deletion.
