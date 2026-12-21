---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

Restoring a backup no longer refuses a history only because the confirmations, cancellations and tombstones the backup lacks are put back in the deletion registry's order. When that order is refused, the restore tries other orders that live could have had, and follows the first one accepted. A restore the registry's order accepts appends the same events as before. When no order tried is accepted, the restore is refused as a whole, as before. Cancelling a deletion now also gives an open item's contents again when they differ on the state after the cancellation, so they no longer depend on the order in which deletions were cancelled.
