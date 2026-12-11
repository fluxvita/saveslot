---
"@fluxvita/saveslot-kernel": patch
---

Cancelling a privacy deletion now restates an item it brings back when the block that last gave the item is one another pending deletion lists, even if the item's judgement is unchanged. Without it the item was read through that listed block: an interval whose end depended on what the cancellation brings back kept the end it had while the item was away.
