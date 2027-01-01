---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

A log can be replayed, and an export imported, where an earlier version had carried out or confirmed a deletion by source on a table whose derived table a schema change had left as it was (a constant `backfill` filled into a field its rule reads). Both stopped at that deletion. From such a schema change until the derived table is computed whole again (`saveslot verify --repair`, or a later schema change that computes it), a replay goes past a group of it whose last derived write and rule differ on whether it has a row, takes the group to have none, and lists it. The data replayed or imported then differs from the original in that group, where the original still has the old row. The list: the result of an import and of `log.reconcile` gives each by its IDs (`derived_groups_passed`), as the service log does. Outside that stretch of the log such a difference still stops them. The derived table may still be behind, in the data the log is of and after an import: `saveslot verify` names what differs, and `saveslot verify --repair` puts it right.
