---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

A deletion says until when it can really be cancelled. Once one deletion of a row is carried out, no other deletion of that row can be cancelled, but a later one was shown as cancellable until its own time. Its preview, its receipt, the details of its item and its source now also give the earlier time and the deletion carried out then (`cancellable_until`, `cancellable_until_by`). When a deletion still pending can no longer be cancelled, because that has happened or because a row it changes was written to, the details of its item say so and why (`uncancellable`) and no longer offer `cancel`. The deletions it says to cancel first (`cancel_first`) each say the same of themselves.
