---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

A deleted value that 0.6.0 left in the database is now removed. When 0.6.0 carried out a deletion confirmed by 0.6.1, on a row written before an optional field was added to its table, the value stayed in the tables of the version before the field. No read and no export gave it, but it was in the database and in backups made since. It is found and removed when the store is opened; nothing needs to be done. Backups already made keep it. What cannot be removed is reported in the service's log as `row_not_repaired`, and the store opens all the same. An empty cell that 0.6.0 could add to the record of a row, when it cancelled a deletion after a field had been added, is put right too; it held nothing and no read showed it.
