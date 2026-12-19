---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

In local mode, a flush of the read records whose `COMMIT` went through but was answered with an error no longer holds up every later write. Its reads were put back into the buffer though already written, so the next flush failed on their IDs, and so did every write after it, until the service restarted. A flush now skips, by its ID, a read already written, so each read is recorded once.
