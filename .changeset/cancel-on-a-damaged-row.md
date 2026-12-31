---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

A deletion waiting to be carried out could not be cancelled when part of the version history of a row it touches was lost or damaged in the storage: each try ended in an internal error, and what it deletes was erased when its grace period ended. The cancellation now puts such rows right from the log and goes through; the service log says so (`rows_settled_again`). Where that is not possible, the refusal says when the deletion is carried out.
