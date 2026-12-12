---
"@fluxvita/saveslot-kernel": patch
---

A privacy deletion or a cancellation of one is refused as a whole (`not_in_this_version`, `reason` `not_implemented`; `kind` `items_restored` for a deletion, `cancellation_opens_item` for a cancellation), nothing recorded, when it would leave a write a candidate or awaiting confirmation in an item an earlier cancellation superseded. It was accepted, and the write was then neither in effect nor among the pending items: this version does not restore such an item. A candidate whose item an ordinary write, a decision, a deletion (restored) or a schema switch closed is not affected.

A row a pre-release or development build already left in that state has its later deletions and cancellations refused the same way; putting back the backup made before that build was run clears it.
