---
"@fluxvita/saveslot-kernel": patch
---

Cancelling a privacy deletion now restates an item it brings back when another pending deletion, confirmed while the item was away, lists an earlier restatement of it, even if the item's judgement is the same as before that restatement. Without it the item was read through the listed restatement: an interval whose end depended on what the cancellation brings back kept the end it had while the item was away.
