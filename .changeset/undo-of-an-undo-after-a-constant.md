---
"@fluxvita/saveslot-kernel": patch
---

Undoing the undo of a revoke removes the row again also after a schema change filled one of its fields with a constant. Until now such an undo was recorded and answered as done, but the row, or on a state table the stretch of days, stayed as it was. Rows left there this way stay after the upgrade; to remove one, revoke it.
