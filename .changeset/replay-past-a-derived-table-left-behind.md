---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

A log can be replayed, and an export imported, where an earlier version had carried out or confirmed a deletion by source on a table whose derived table a schema change had left as it was (a constant `backfill` filled into a field its rule reads). Both stopped at that deletion. They now go past a group, and leave it out, only where the schema change left it behind as far as the log still shows; the result of an import and of `log.reconcile` lists each by its IDs (`derived_groups_passed`), as the service log does, and says where content deleted since leaves open whether the schema change left it behind (`cannot_tell`). Anything else a derived write says that the rule does not still stops them. The derived table may still be behind, in the data the log is of and after an import: `saveslot verify` names what differs, and `saveslot verify --repair` puts it right.
