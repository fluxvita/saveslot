---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

While a deletion is pending, an open item, and `history` as of a moment after the deletion was confirmed, no longer leave out a value that is still in effect. It could be shown as partly deleted where an undo had written the value back, or an earlier deletion had put it in effect, over a stretch with a day the deleted source gave.
