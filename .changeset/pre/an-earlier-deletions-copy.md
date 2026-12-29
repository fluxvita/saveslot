---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Deleting what was said now also removes its value from the records of an earlier deletion on the same row. On a table without time or with an event date, where a value had been put back (by an undo, for example) and something else said about the row was deleted first, that first deletion's record, also when it had since been cancelled, could keep a copy of the value. On a state table the copy could be left only in the record of a conflict or a confirmation that was open on the row at the first deletion, over a shorter interval than the value's. The copy stayed in the log and in exports after the later deletion was carried out, and on the first two kinds of table the changes of the history could show it during its grace period. A deletion made from this version on covers what earlier versions wrote too. What a deletion already carried out left behind is not removed, and one confirmed before the upgrade and not yet carried out still removes only what it listed then.

Some cancellations that went through before are now refused, as state tables did already: cancelling a deletion that closed a conflict or a confirmation, while a later deletion that also covers the record of it is still pending. Cancel the later one first; the refusal names it.
