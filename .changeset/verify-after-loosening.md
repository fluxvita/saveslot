---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`saveslot verify` no longer reports wrong values in a sound store after a required field was made optional. A row that a deletion had taken for want of that field can have a value by the new definition, which shows the next time something changes the row; until then it was listed as wrong. Nothing was lost, and a value that is wrong is still found. For the same reason, a later deletion on such a row, in a table a schema change had rebuilt, listed that value among what it changes; it lists only its own changes now.
