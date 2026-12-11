---
"@fluxvita/saveslot-kernel": patch
---

Cancelling a deletion is refused as a whole (`not_in_this_version`, `reason` `not_implemented`, `kind` `cancellation_opens_item`), nothing recorded, when it would make a write a candidate or awaiting confirmation again whose item an earlier cancellation superseded. It was accepted, and the write was then neither in effect nor among the pending items: this version puts no such item back and opens none in its place. A candidate whose item an ordinary write, a deletion or a schema switch closed still closes with it, as before.
