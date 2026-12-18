---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

Three tool descriptions now say a rule agents often missed: `record_read`'s `where` gives `op` in every condition, `=` included; `entity` and `entity_key` are for state tables (other tables are named by `row`); and a write's `premises` are other records, not the op's own. What the server accepts and refuses is unchanged.
