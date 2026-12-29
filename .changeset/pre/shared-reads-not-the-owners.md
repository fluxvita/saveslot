---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
---

The read origin can hold `share` and `viewer`, for an evaluation made for an account an Artifact is shared with. Such a read is in the read record under the owner's user, and does not count as the owner having read: it gives no `sv`, `ver` or `item_ver` to a later write that leaves them out, does not move `my_last_read`, and is not among the reads `history` finds by `as_of: { task }`. Nothing makes such a read yet.
