---
"@fluxvita/saveslot-kernel": patch
---

A revoke whose version is before a deletion confirmation or cancellation, where a pending deletion lists that event's record of the row's existence, is judged against it (the existence unit counts as changed whole, so the revoke is a candidate) instead of refused as not implemented. Once that deletion is carried out and the record cleared, the revoke is refused as before.
