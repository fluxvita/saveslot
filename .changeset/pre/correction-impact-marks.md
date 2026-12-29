---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

A correction, a revoke, or a change of value on a state table now finds the earlier reads of other connections that saw the old value. Its receipt gives `affected_reads` (counted per read, and per reason in `by_reason`), and each of those connections sees `possibly_affected` with one reason on the rows it read (on a state table, on the stretch of business time that changed) until the value it read holds again; a write that changes many rows for many reads marks the whole table for each connection instead. `sql`'s `marks_summary` counts those rows too. A privacy deletion that brings back the value read sets the mark aside, and a cancellation of that deletion brings it back; carrying a deletion out keeps the marks left on what it touched, without their business time. The storage format goes to 9 with the rest of this release: a store is upgraded in place when it is opened, with a new, empty table for the marks in place of the old one.
