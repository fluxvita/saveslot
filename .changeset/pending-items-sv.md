---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
---

`pending` gives each item the schema version its values, units and field names are in (`sv`): the current one for an open item, and for a closed one the version current when it was last open. A closed item keeps that version's units and names after a schema switch that rebuilt its table, a dropped field's name included.
