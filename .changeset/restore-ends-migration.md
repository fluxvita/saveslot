---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

Part of deleting a whole slot: a restore that makes such a deletion up again, from a backup taken after a schema change of the slot was confirmed and before it was built, first records that change's migration as failed, so that nothing is built in the slot while it is pending deletion and the deletion clears everything in it, the rows of its derived tables included. If the deletion is then cancelled, the slot is on its earlier version and the schema change has to be submitted again, with a new idempotency key.
