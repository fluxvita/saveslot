---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

Restoring a backup taken after a schema change was confirmed and before it was built no longer leaves content behind in a slot whose whole deletion the restore makes up again. The restore froze the slot with the migration still started, the next opening built it, and what the build wrote (the rows of a derived table, which can hold what the user wrote) came after the point the deletion clears up to. The migration is now recorded as failed before the slot is frozen. If that deletion is then cancelled, the slot is on its earlier version and the schema change has to be submitted again, with a new idempotency key.
