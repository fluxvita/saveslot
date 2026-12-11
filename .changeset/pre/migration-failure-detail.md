---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
---

A `schema_change` item whose migration failed on a recorded value that does not convert says where that value is: its detail's `migration.failure` gives the table and field by name, the row and the reason (`out_of_range` or `unit_dimension`), never the value. It is worked out again on the log as the item is read, so after a deletion it may name another value, or none. MCP and `saveslot pending` show it.
