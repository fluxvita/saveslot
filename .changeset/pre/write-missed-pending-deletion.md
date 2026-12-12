---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": patch
---

A write whose `ver` was followed by privacy deletions that are still pending, or cancelled, is no longer refused with `not_implemented`: those deletions' confirmations and cancellations are judged as changes it did not see, by the intervals they recorded as changing the value, and the write takes effect or becomes a candidate as with any other change it missed. Four cases are still refused as before (`not_implemented`, `deletions` naming them): a deletion it missed that changed the row has been carried out; an operation on the row was judged again by a deletion's replay (a candidate or a corroboration that now gives the value), whatever the missed deletions' outcome, and this for a revoke too; a missed event's change can no longer be told, its record time erased or a block of its record cleared by a deletion carried out; and a revoke past an event whose record of the row's existence a pending deletion lists. Read the row again and write with the `ver` read.
