---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
---

Server mode with more than one process: a read whose snapshot still saw a slot another process removed, and that found the slot's table gone, is no longer answered `internal`. It is done once more on a new snapshot when nothing has been given yet, and answered by the slot removed (for a query on its table, `unknown_table`); meeting it again, `unavailable` (`busy`). Removing a slot waits at most 5 seconds to drop its tables while reads on other processes use them; past that the removal is given up with nothing changed, and answered `unavailable` (`busy`, `retry_after` 1). Logged as `tenant_table_gone` and `tenant_drop_waited`.
