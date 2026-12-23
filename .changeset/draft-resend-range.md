---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

A `schema_draft` that changed a slot, sent again within its idempotency window once the slot is no longer in the caller's range (the connection's range narrowed since, or the slot removed), answers `not_found` (`slot`) as any slot outside the range does. It used to return the first receipt, the slot's document included. A web viewer's session that asks for a whole slot's deletion by its ID is refused as for the other operations outside its set.
