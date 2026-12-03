---
"@fluxvita/saveslot-kernel": patch
---

A write whose `ver` was read before a deletion confirmation or a cancellation that changed its row or entity is refused as `not_in_this_version` (`reason: "not_implemented"`, `details.deletions` naming the deletions) instead of being judged as if the deletion had not happened; read the row again and write with the `ver` read. A deletion that only closes cells, such as one deleting the only write of one stretch of a state entity, now gives the entity its `ver`, where the deleted write's operation stayed before.
