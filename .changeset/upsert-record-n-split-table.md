---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

MCP: `record_upsert`'s receipts, notes and errors name a record as "record n", its index in `records`, the number its error path gives; `record_write` keeps "op n", and `saveslot record upsert` says the same. `record_undo` and `record_upsert` take a table given as `slot` and a `table` without its slot, as the read tools do; given only `slot`, they refuse it as a missing `table` and name that slot's tables.
