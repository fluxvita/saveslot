---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-store-postgres": minor
"@fluxvita/saveslot-service": minor
---

Server mode with more than one process: a read whose snapshot still saw a slot another process removed, and that found one of the slot's physical tables gone, is no longer answered `internal`; any other table not there still is, its relation named in the log. It is done once more on a new snapshot when nothing has been given yet, and answered by the slot removed (for a query on its table, `unknown_table`); meeting it again, `unavailable` (`busy`). Removing a slot waits at most 5 seconds in all to drop its tables while reads on other processes use them, each statement bounded by what is left; past that the removal is given up with nothing changed, and answered `unavailable` (`busy`, `retry_after` 1). Logged as `tenant_table_gone` (with the relation) and `tenant_drop_waited`. The store times the bound (`Tx.execBounded`, PostgreSQL's), not the kernel; a replay or an import drops as it always did.
