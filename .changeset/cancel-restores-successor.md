---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A privacy deletion can now be cancelled during its grace period after it made a write leave the awaiting-confirmation item an earlier deletion had opened, by putting the write in effect or by deleting it. Before, the cancellation was refused (`not_in_this_version`, `cancellation_opens_item`), and the deletion was carried out at its expiry. The write goes back into that item, which is restored. A write left awaiting with no item, where a deletion opened one item for several writes, stays as it was when the cancellation would otherwise have had to open one for it. A cancellation that would need a new item for a write is still refused. Where a deletion opened one item for several writes (as 0.5.x does), a cancellation may leave such a write awaiting with no item only while no later deletion of the row has been confirmed, even one cancelled since; and once a deletion has been cancelled that way, an earlier deletion of the same row can no longer be cancelled.
