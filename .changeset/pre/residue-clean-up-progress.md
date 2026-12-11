---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-store-postgres": minor
"@fluxvita/saveslot-store-pglite": minor
---

The residue clean-up after a physical deletion can now be run and followed. The kernel's `runResidueCleanUp` cleans up the tombstones after the residue progress and moves the progress to the last of them only when the clean-up is done; not done, it is kept with its reason (and, for a wait that ran out, what held it) and tried again after a back-off of one minute, doubling, at most an hour, which `residueStatus` reads. The service's `cleanUpResidue` runs it and logs `residue_cleanup_not_done`. `purgeResidue` takes a `signal`: aborted, the step running finishes and the outcome is `stopped`. Both backends now clear the affected tables' statistics (`pg_clear_attribute_stats`) before `ANALYZE`, so that a table a deletion emptied keeps no old statistics. With a grant missing on PostgreSQL, no clean-up is done in place, and the documentation no longer says a rebuild takes its place.

Two changes to types `@fluxvita/saveslot-store-postgres` exports since 0.3.0, not compatible: `ResidueMode`, when the clean-up cannot be done in place, is now `{ inPlace: false, missing }` instead of `{ rebuild: true, missing }` (the type moved to the kernel's storage port, and store-postgres exports it still); test `mode !== "in_place"` or `mode.inPlace === false`, not `mode.rebuild`. A clean-up asked while another runs on the same store now throws `PurgeRunningError` (code `purge_running`, from the kernel) instead of a plain `Error`; catch it by its class or its code. A clean-up on a store whose `residueMode` is not in place is now refused at its start with `PurgePermissionError`, step `grants`, `missing` listing what is missing, before any table is rewritten.
