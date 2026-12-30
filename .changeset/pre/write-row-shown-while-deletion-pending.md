---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

A write to a row was refused as an internal error while a deletion was pending, when the deletion took the value of a required field of the row and that field was made optional afterwards. The write is accepted now. As with any row written while a deletion on it is pending, that deletion can then no longer be cancelled.
