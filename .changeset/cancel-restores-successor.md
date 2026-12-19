---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A privacy deletion can now be cancelled during its grace period after it made a write leave the awaiting-confirmation item an earlier deletion had opened, by putting the write in effect or by deleting it. Before, the cancellation was refused (`not_in_this_version`, `cancellation_opens_item`), and the deletion was carried out at its expiry. The write goes back into that item, which is restored. A write left awaiting with no item by an earlier release stays as it was.
