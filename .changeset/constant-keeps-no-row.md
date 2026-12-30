---
"@fluxvita/saveslot-kernel": patch
---

Deleting everything a row of a timeless table was written with takes the row away also where a schema change had filled a constant into it and the table requires no other field. The preview said that the row would stay with the constant alone, and confirming stopped with an internal error, so what the row was written with could not be deleted. A constant filled in keeps no row by itself. No released version is affected: they refuse such a deletion.
