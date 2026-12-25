---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Deleting sources and cancelling some of those deletions now gives the same state whatever order it was done in. Before, where a conflict had been settled by taking a candidate that partly repeated the value already there, the order could change which write a day was recorded as coming from, and later writes to that row could be refused with an internal error.

**When upgrading:** a deletion confirmed before the upgrade and still pending can make such a row wait. A write to it, or another deletion that touches it, is refused with `pending_deletion_target`, which names the deletion and says when it is due. Nothing has to be done: the row takes writes again once the deletion is carried out, at most 24 hours after it was confirmed, or once it is cancelled, which always works. Other rows are not affected. After a backup from before the upgrade is restored, a deletion the restore confirms again has seven days from then.
