---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

A log can be replayed, and an export imported, where an earlier version had carried out or confirmed a deletion by source on a table whose derived table a schema change had left as it was (a constant `backfill` filled into a field its rule reads). Both stopped at that deletion. They now go past a group only where the log shows that the schema change left it behind, and leave that group out; the service log names each by its IDs. Anything else a derived write says that the rule does not still stops them. The derived table may still be behind, in the data the log is of and after an import: `saveslot verify` names what differs, and `saveslot verify --repair` puts it right.
