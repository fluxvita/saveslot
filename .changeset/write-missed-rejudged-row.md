---
"@fluxvita/saveslot-kernel": patch
---

A write that missed a pending privacy deletion on a row an operation of which that deletion's replay judged again (a candidate or a corroboration that now gives the value) is refused with `not_implemented` and the deletions named, whichever side of the write's version that operation lies; read the row again and write with the `ver` read. Before, such a write could be taken as a no-op and dropped.
