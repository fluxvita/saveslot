---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-store-pglite": patch
"@fluxvita/saveslot-store-postgres": patch
---

The internal operation `purgeResidue` hands the storage backend the tables to clean up for the tombstones after the residue progress, and moves the progress to the last of them only when the backend says the clean-up is done. A clean-up not done is kept for a reminder, with when to try again (1 minute, doubling, at most 1 hour); a missing grant is kept with no time to try again in place. The port's `purgeResidue` takes an optional signal: aborted, the step running finishes and no other runs (`stopped`), and the progress does not move. Nothing calls it yet: privacy deletion is not offered in this version.
