---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

An entity that refused every write after a deletion was carried out takes writes again. In 0.5.4 and earlier, cancelling one of several deletions on the same entity could leave a revoke that another of them had taken away; the values read were right, but once that other deletion was carried out, each write failed with an internal error. Such entities are found and put right when the store is opened, also where a field was added to the table since; nothing needs to be done. The values, the history and the versions stay as they are. An entity with no value left once its deletions are carried out still refuses writes. One that cannot be put right is reported in the service's log as `row_not_repaired`, and the store opens all the same.
