---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
---

Large writes to a table with an external key no longer slow down as the number of keys grows: each row written looked through all of them. The upgrade to storage format 9 adds the missing database index.
