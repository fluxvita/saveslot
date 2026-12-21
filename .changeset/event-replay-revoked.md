---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

After a privacy deletion or its cancellation, row history now follows a change from restored to revoked or back even when the same undo operation determines the row's status. Previously, history could retain the earlier status after the current row had changed.
