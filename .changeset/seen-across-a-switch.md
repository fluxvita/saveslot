---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

A value a schema switch filled in counts as seen by the reads and premises of that row. Correcting such a value now marks the earlier reads of it on every kind of table, and `possibly_affected` and `premise_changed` go when it is written back. They stayed, and a premise declared after that was recorded as changed at once.
