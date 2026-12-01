---
"@fluxvita/saveslot-kernel": patch
---

A write sent again after a schema switch that rebuilt its table gets its first receipt back, in the version it was made in: a value read from the table for the receipt, such as the next change of a state table's interval, is no longer converted to the current version.
