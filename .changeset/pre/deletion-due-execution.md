---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

A privacy deletion is carried out once its grace period is over. In local mode the service carries out the deletions that fell due when it opens the store and on a timer while it runs; in server mode a scan of the deletion registry finds the tenants with a deletion due and carries them out, once across processes. A deletion due that is not carried out stays pending and is tried again; the calls that involve its slot tell it with the `deletion_overdue` notice until its tombstone is recorded, and the service log records `deletion_overdue` (and `deletion_scan_failed` when the server's scan fails). The control database's format 4, not released before, also indexes the registry's pending entries by their due time.
