---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
---

A deletion's states gain the place `residue` and the optional field `missing`: the copies a physical deletion leaves in the database's files, listed only while there are some, `retained` since the execution until the residue clean-up after it is done (`overdue`, `due` its next try, while a clean-up for it is not done); once a clean-up after it was refused for want of a grant, with `missing` and no `due`. Where the deployment cannot clean up in place at all, it is listed from the confirmation (`since` the confirmation, `missing`, no `due`), so the confirmation receipt says so. Cleaned up: not listed. The kernel's `residueStateOf` works it out; nothing puts states in a receipt yet. The service's `ResidueRunner` runs the clean-up after an execution of due deletions that put tombstones, again when one not done asks, and once more after a run under way; one run per tenant at a time, in server mode across processes by an advisory lock on the control database taken without waiting; an error is logged as `residue_cleanup_failed` with the store's code and the SQLSTATE only. The local service's `/health` can carry `residue`, and `saveslot status` and `saveslot doctor` show it (doctor as a reminder). Nothing calls the runner yet: it is wired to the execution of due deletions with the change that schedules that execution.
