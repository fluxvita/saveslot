---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

A schema change that drops a table can be confirmed while a deletion that affects its rows is in its grace period. Until now it was refused (`pending_deletion_target`) until the deletion had run or was cancelled. The deletion is carried out at its time as before, or can still be cancelled; the table stays dropped, and none of its items is opened again. A change that rebuilds such a table, or refers to it for the first time, still waits.
