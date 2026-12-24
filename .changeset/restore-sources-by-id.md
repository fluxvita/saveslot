---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Restoring a backup after a crash no longer deletes a sentence nobody deleted, or stops halfway with `positions_not_cleared`, where two backups have different sentences under one `seq`. The deletion register records the ID of each deleted sentence and a restore goes by it; a restore numbers on from the largest `seq` the register names; and the high-water mark is advanced after each deletion is confirmed, cancelled or carried out. A deletion an earlier version registered, found in a restored backup by its `seq` alone, is not carried out at once: its content is hidden, and it can be cancelled for 24 hours.
