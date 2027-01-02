---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Going back no longer empties a row. An `undo`, the confirmation of an `undo` that had waited, and `take_previous` on a conflict are refused (`undo_target`) when they would leave an entity without a value on any day, or a required field without the value it had. This could happen once a deletion had taken the earlier values, or, for an `undo`, when the days left were all revoked. The refusal names the fields (`empty_fields`): to change a value, write it, and to have the row gone, revoke it. An item says beforehand which decision cannot be taken and why (`decisions_refused`), and the others stay. What was already undone is not changed.
