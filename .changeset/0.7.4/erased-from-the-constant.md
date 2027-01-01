---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

Carrying out a deletion also removes the history a constant left behind. When a constant a schema change had filled in goes with the deletion, and the schema change came before every write the deletion takes something from, the row's history now goes from the schema change on. Before, the constant could still be read as of a past moment, its days included, and `reconcile` reported the table as different from its log.
