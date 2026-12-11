---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": patch
---

A write whose `ver` was followed by privacy deletions that are still pending, or cancelled, is no longer refused with `not_implemented`: those deletions' confirmations and cancellations are judged as changes it did not see, by the intervals they recorded as changing the value, and the write takes effect or becomes a candidate as with any other change it missed. A write that a deletion's replay judged again (for example a corroboration that now gives the value) counts the same way. A write that missed a deletion already carried out is still refused as before (`deletions` names them), as is one whose seen state includes an item a pending deletion's replay judged again, and one that missed a deletion event whose change can no longer be told because its record time was erased or a block of its record was cleared by a deletion carried out (`deletions` names that event's deletion); read the row again and write with the `ver` read.
