---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

`saveslot server restore`, run again after it stopped partway and then refused, no longer says that nothing was changed: it says that the restore has begun and is not finished, that the tenant does not serve until it is, and what to do next. The exit code is 5 as before.
