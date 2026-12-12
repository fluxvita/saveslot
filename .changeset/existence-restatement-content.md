---
"@fluxvita/saveslot-kernel": patch
---

Confirming a privacy deletion no longer fails with an internal error, deleting nothing, where the deletion turns an undo's write-back that brought a state entity's existence back into a revoke (the state before the undone operation no longer has the entity there). Applying the confirmation now reads such a write-back as the deletion restates it, a revoke, and keeps the revoke's gap, as the deletion's result says.
