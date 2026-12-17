---
"@fluxvita/saveslot-kernel": patch
---

`log.reconcile` reads the structure of every table (columns, primary key, indexes) in three queries for each store rather than three for each table, so comparing a store with many tables is faster; what it compares, and its result, are unchanged.
