---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A tenant whose deletion register has a deletion held past its due time, as a later release may write it (`heldUntil`), opens and serves. That deletion is carried out once `heldUntil` has passed, at most 7 days after its due time, and the tenant's other deletions, reads and writes go on as usual. 0.7.3 and earlier refuse such a tenant as written by a newer release. This version never holds a deletion itself.
