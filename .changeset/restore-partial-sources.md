---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

A good backup is no longer refused at every restore with `positions_not_cleared` when it has only a part of what a deletion deleted, and another backup gave the same places to other content. The positions that are then not checked are counted in the log, `restore_positions_not_checked`.
