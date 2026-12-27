---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

What was written to a table dropped since can be deleted by its source, and that deletion cancelled; a source that also wrote to other tables is deleted whole. Until now both were refused with `internal`, so that such a source could never be deleted. The preview, the receipts and the item's details name the table by the last name it had, with its ID in the new optional `dropped_table`, as another table may have that name now. The table stays dropped, and none of its items is opened again. A schema change that drops a table no longer names it in `source_deletion_lost`. A log with such a deletion can be replayed and imported by 0.7.0 or later only; an earlier version says that a newer one wrote it.
