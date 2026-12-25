---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Deleting sources and cancelling some of those deletions now gives the same state whatever order it was done in. Before, where a conflict had been settled by taking a candidate that partly repeated the value already there, the order could change which write a day was recorded as coming from, and later writes to that row could be refused with an internal error. Such a row takes writes again after the upgrade.

One case is refused for a while instead: a deletion touching such a row that was confirmed before the upgrade and is still pending can make writes to the row fail with the same internal error, until that deletion is carried out or cancelled. That is at most 24 hours after it was confirmed; after a backup from before the upgrade is restored, a deletion the restore confirms again has seven days from then. Values are not affected, and nothing is lost.
