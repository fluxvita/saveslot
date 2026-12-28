---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Deleting what was said now also removes its value from the records of an earlier deletion on the same row. On a table without time or with an event date, where a value had been put back (by an undo, for example) and something else said about the row was deleted first, that first deletion's record, also when it had since been cancelled, could keep a copy of the value. The copy stayed in the log and in exports after the later deletion was carried out, and during its grace period the changes of the history could show it. A deletion made from this version on covers what earlier versions wrote too. What a deletion already carried out left behind is not removed, and one confirmed before the upgrade and not yet carried out still removes only what it listed then.
