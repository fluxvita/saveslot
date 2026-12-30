---
"@fluxvita/saveslot-kernel": minor
---

A source can now be deleted, and the deletion cancelled, when it wrote rows before a schema change that rebuilt their table: a unit or a precision changed, a field removed or its bounds tightened. Until now such a deletion was refused whole, with everything else the source had written. The row comes out as it would have been had the source never been given: what was written before the change is judged on the values as written, and the result is converted as the change converted it. An older value that shows again is given as it was written, also where it is outside bounds set since. A row the change filled a constant `backfill` into still cannot be deleted by its source, and `source_deletion_lost` now lists only the tables a draft gives such a constant for. The deletion and cancellation events of such rows have a higher `v`: a log with one is not read by 0.6.x, which stops at it and says so.
