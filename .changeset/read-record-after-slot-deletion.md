---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-store-pglite": patch
"@fluxvita/saveslot-store-postgres": patch
---

In server mode, a read's record written after a slot it read was deleted whole no longer brings the slot's IDs, or the `task` of a read of that slot alone, back into the read records: what belongs to the slot is left out, as the deletion would have cleared it.
