---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-store-pglite": patch
"@fluxvita/saveslot-store-postgres": patch
"@fluxvita/saveslot": patch
---

In local mode, the read records kept in memory are now written before every write transaction, in a transaction of their own. Before, only `write`, `resolve` and `reads.list` wrote them first: deletions, restores, imports, schema changes and the slot, policy and connection operations wrote their changes ahead of reads made before them. Server mode writes each read's record when it is made, and is unchanged.
