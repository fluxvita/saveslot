---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
---

A deletion's states gain the place `residue`: the copies a physical deletion leaves in the database's files, `retained` from the confirmation until the residue clean-up after the execution (`due`, and `overdue` while a clean-up for it is not done), then `expired`. `DeletionState.since` is now optional: it is absent for the residue's `expired` only, since the progress records up to which tombstone, not when (code reading `since` must allow for it). Where the deployment cannot clean up in place, `retained` has no `due` and `missing` names what it lacks. The kernel's `residueStateOf` works it out; nothing puts states in a receipt yet. The service's `ResidueRunner` runs the clean-up after an execution of due deletions that put tombstones, again when one not done asks, and once more after a run under way; one run per tenant at a time, in server mode across processes by an advisory lock on the control database taken without waiting; an error is logged as `residue_cleanup_failed` with the store's code and the SQLSTATE only. The local service's `/health` can carry `residue`, and `saveslot status` and `saveslot doctor` show it (doctor as a reminder). Nothing calls the runner yet: it is wired to the execution of due deletions with the change that schedules that execution.
