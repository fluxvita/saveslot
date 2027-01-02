---
"@fluxvita/saveslot-kernel": patch
---

After a required field was made optional, `undo` could take back the write that had created a row, and refuse an earlier one as if that had created it (`undo_target`). It now goes by the write the log records as the first creation, which a schema change does not alter.
