---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

Restoring a backup re-applies privacy deletions from the deletion register instead of refusing a tenant that has register entries. A confirmation the restored log lacks is worked out again by `system` over the source data still there (`restored_pending`, or `restored_unconfirmed` with a new grace period for an entry still at intent); a withdrawal it lacks is made again (`restore_cancel`); where the log is ahead of the register, the register follows it; a deletion none of whose source data the restored log has takes the "absent at restore" mark, with no event. Each step is re-entrant under the "restore in progress" mark. `saveslot server restore` lists the deletions confirmed and withdrawn again. Still refused before anything changes (exit code 5): a deletion the register has as carried out that the restored log has not carried out, and a combination no history leaves (cancelled in one, carried out in the other).
