---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

A backup taken before two deletions on a revoked row is restored, whichever was made first: the sentence that revoked the row, or the one that wrote it. Before, it was refused with `deletion_again_not_implemented` when the revoking sentence was deleted first. When a restore stops at its bound on the orders it tries, the error no longer says that deleted content is still in the backup.
