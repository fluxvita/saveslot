---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-store-postgres": minor
"@fluxvita/saveslot-store-pglite": minor
---

The residue clean-up after a physical deletion can now be run and followed. The kernel's `runResidueCleanUp` cleans up the tombstones after the residue progress and moves the progress to the last of them only when the clean-up is done; not done, it is kept with its reason (and, for a wait that ran out, what held it) and tried again after a back-off of one minute, doubling, at most an hour, which `residueStatus` reads. The service's `cleanUpResidue` runs it and logs `residue_cleanup_not_done`. `purgeResidue` takes a `signal`: aborted, the step running finishes and the outcome is `stopped`. Both backends now clear the affected tables' statistics (`pg_clear_attribute_stats`) before `ANALYZE`, so that a table a deletion emptied keeps no old statistics. With a grant missing on PostgreSQL, no clean-up is done in place, and the documentation no longer says a rebuild takes its place.
