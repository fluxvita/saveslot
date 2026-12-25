---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot": patch
---

A schema change no longer takes away the cancellation of a privacy deletion in its grace period. Before, confirming a draft that rebuilt or dropped a table a pending deletion had touched left that deletion with no way to be cancelled, and nothing said so. Such a draft now cannot be confirmed while the deletion is pending: `resolve` answers `invalid_argument` (`pending_deletion_target`) with the deletions and when the last of them is due. Its item carries `blocked`, in the list too, and can still be rejected. Once the deletion has run or is cancelled, the same draft can be confirmed.

A draft that only adds optional fields, or changes other tables, names or descriptions, is confirmed as before.
