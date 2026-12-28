---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

`history`'s timeline no longer shows an undo as deleted when it still stands. After a write was deleted by its source, a later undo whose value had passed through that write was shown as `removed`, without its value, though the current value was right and still came from that undo. It is now shown with its result, its value and its interval, as the deletion gave them again; so is a change that waits for a confirmation.

One more result changes: an item that no longer counts after a deletion while its own content is still there, such as the undo of a change that was deleted, is shown as `dropped`, where it was shown as `applied`. Cancelling the deletion brings both back as they were.

A copy of a deleted value that a deletion confirmed by an earlier version left in a later undo is no longer shown in the timeline either, once that deletion gave the undo again without it. The copy itself stays in the log and in exports.
