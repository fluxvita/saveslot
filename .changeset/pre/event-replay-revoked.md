---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

After a privacy deletion or its cancellation, row history now follows a change from restored to revoked or back even when the same undo operation determines the row's status. Previously, history could retain the earlier status after the current row had changed, and a schema change that rebuilds the table stopped on such a row. This change does not repair a store whose version table already holds the earlier status. `reconcileLog` reports such a row in the table's version table (the physical table whose name ends in `__ver`) as two mismatches on `existence`: `different`, as the stored cell was never closed while a replay from empty closes it, and `missing`, as the replay opens a new, revoked cell there that the store does not hold.
