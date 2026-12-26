---
"@fluxvita/saveslot-kernel": patch
---

`acknowledge: ["overwrite"]` no longer puts a write or an undo into effect when its `ver` is not the current version. After a deletion had been carried out, this could happen where the row had since only gained a candidate of a conflict: the event recorded the version as not current, and the write took effect all the same. It now waits for confirmation, as with any other version that is not current. No value was lost, and what is already in the log stays as it is.
