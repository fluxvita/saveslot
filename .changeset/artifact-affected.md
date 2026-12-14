---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-cli": patch
---

The receipts of `slots.remove` and `schema_draft` list the Artifacts they affect (`affected_artifacts`, their ID and title). Removing a slot lists the Artifacts that reference it and marks their health `source_removed`; `saveslot slot remove` lists them after the removal. A schema draft that drops or renames a table or a field lists the Artifacts whose current revision's queries refer to it, and one that renames the slot those whose queries write the slot's name before a table name. Each query is bound at the draft's base version, so the list is the same whether the draft took effect or awaits confirmation, and when it is sent again; a query that did not bind there is not counted. The kernel's SQL analysis can bind one slot at an earlier version and says which slots a statement names, and it reads a draft's name changes by ID. `derived_candidate` is not given yet.
