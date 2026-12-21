---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

A user session that creates a slot with the name of a slot whose whole deletion is in its grace period, renames a slot to it, or confirms such a rename, is now told so: `invalid_argument` (`name_pending_deletion`) with the deletion that holds the name and when it is due, so that it can cancel the deletion or wait. Any other caller gets the answer for a name in use, as before. The check comes after the request key and before the document is compiled. The CLI writes which deletion keeps the name, when it is due, and how to cancel it.
