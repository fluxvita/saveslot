---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-contract": patch
---

A deletion's texts no longer say what is not so. A repeated or shortened `deletion_apply` receipt no longer reports a kept row as "stays revoked": without the row's details it says only that its sources change. The preview and the receipt now list the undos, revokes and resolutions a connection made that remove other writers' values once the deletion is carried out (`now_removes_others`), and `saveslot deletion apply` repeats their count before asking. The receipt writes each place's state, and `pending_show` on a deletion item now gives its detail (totals, until when it can be cancelled, each place's state, how it ended) instead of pointing to the command line. Cancelling a deletion is named only as the user's to ask for: `pending_list` no longer says "decide with cancel" for it, and a preview says an item "will be superseded" rather than that it no longer applies.
