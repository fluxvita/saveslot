---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

Restoring a backup now carries out again a deletion the register has as carried out and the restored log has not, instead of refusing the tenant. When the restored log has its confirmation, `system` appends the tombstone (`restore_backfill`) without working the confirmation out again; when it has not even the confirmation and some of its source data is there, the confirmation is worked out again on the restored log (`restored_executed`, due at once) and its tombstone follows in the same transaction. Both are tried on the restored log, with the check that no content is left at their positions, before the restore writes anything. `saveslot server restore` lists the deletions carried out again. Still refused before anything changes (exit code 5): such a deletion of a whole slot (`deletion_backfill_not_implemented`).
