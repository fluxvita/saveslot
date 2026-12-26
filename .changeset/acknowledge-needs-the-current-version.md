---
"@fluxvita/saveslot-kernel": patch
---

`acknowledge: ["overwrite"]` no longer puts a write or an undo into effect when its `ver` is not the current version. There were two cases in which it did: a `ver` read before an import or a restore, even where nothing had changed the row since; and, after a deletion had been carried out, a row that had since only gained a candidate of a conflict. Such a write now waits for confirmation, as with any other version that is not current. To have it take effect at once, read the row again and send the write with the `ver` it returns. No value was lost, and what is already in the log stays as it is.
