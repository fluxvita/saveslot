---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Confirming an `undo` that had waited could empty a row: when a deletion had meanwhile made the write it undoes the one that creates the row, the confirmation was carried out, though the item showed no impact. It is now refused, as the `undo` itself would be, and the item says so when it is read (`decisions_refused`). It can still be rejected. If you confirmed one before, undo that confirmation to have the values back; in a table that keeps values over time, a record with no other value is gone, so write it again.
