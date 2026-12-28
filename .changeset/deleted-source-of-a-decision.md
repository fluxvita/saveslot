---
"@fluxvita/saveslot-kernel": patch
---

Deleting a source now also clears the task label and the request key (or idempotency key) of decisions that cited it: a conflict settled, or a schema change rejected, with a reference to a message recorded earlier as its evidence. They used to stay in the log and in exports. Decisions already in a log are covered when the source is deleted from this version on; what an earlier deletion left is not cleared.
