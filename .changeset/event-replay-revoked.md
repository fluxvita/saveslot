---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

After a privacy deletion or its cancellation, row history now follows a change from restored to revoked or back even when the same undo operation determines the row's status. Previously, history could retain the earlier status after the current row had changed, and a schema change that rebuilds the table stopped on such a row. This change does not repair a store whose version table already holds the earlier status: `reconcileLog` reports such a store as a mismatch on the version table's `existence` cell (`__ver`, `existence`, `different`).
