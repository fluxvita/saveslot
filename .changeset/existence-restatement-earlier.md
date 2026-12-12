---
"@fluxvita/saveslot-kernel": patch
---

Confirming a privacy deletion no longer fails with an internal error, deleting nothing, where an earlier deletion still pending turned an undo's write-back that brought a state entity's existence back into a revoke, and this deletion touches the entity without restating that write-back. Applying it now reads the write-back as the earlier deletion restated it, a revoke.
