---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

While a deletion is pending, an open item, a later page of `query`, and `history` (`as_of` a moment after the deletion was confirmed, and the `before` of `timeline`) no longer leave out a value that is still in effect, and `history` finds an entity by a key it still holds. It could be shown as partly deleted where an undo had written the value back, or an earlier deletion had put it in effect, over a stretch with a day the deleted source gave.
