---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

When a deletion cannot be cancelled because later deletions of the same row are still pending (`cancellation_opens_item`, `items_restored`), the error now names them (`deletions`) in the order in which to cancel them first, and says that the cancellation may then go through and that what they deleted comes back, to be deleted again if it should still go. It names none where that way is not known to work: once an earlier deletion of the row was cancelled before a later one, or where a deletion confirmed under an earlier version left a write awaiting confirmation in no item.
