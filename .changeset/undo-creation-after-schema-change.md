---
"@fluxvita/saveslot-kernel": patch
---

Undoing the write that created a row or entity is now refused, with the hint to revoke it instead, after a schema change that filled a required field with a constant or dropped the only field that write gave. Until now such an undo went through and left the row with its required fields empty, or failed with `internal`; and the first later write that gave every field was taken for the creation and could not be undone. An undo already written is in the history, and the values it cleared can be written again from there.
