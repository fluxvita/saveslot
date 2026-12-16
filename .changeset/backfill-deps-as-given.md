---
"@fluxvita/saveslot-kernel": patch
---

A schema switch that fills a field with a constant records, for an entity a deletion touched (carried out or pending), the contributions that resolve the stretches it fills as the entity stands after the deletion, rather than as its writes were first recorded; before, such a stretch could be recorded with no `deps`. Where a deletion left an entity in a state this version cannot read, the switch fails as before, and its message now names the table and the entity and suggests switching without the constant backfill. A migration's build reads the pending deletions once rather than once per entity.
