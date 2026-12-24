---
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

When `server restore` refuses a backup with `positions_not_cleared`, the error now says that the backup itself may be good, and which other backup to restore first to get past it.
