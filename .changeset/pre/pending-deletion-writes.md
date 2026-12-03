---
"@fluxvita/saveslot-kernel": patch
---

While a deletion is pending: an `undo` whose row the deletion leaves as it was (only an operation's evidence deleted) is no longer refused with `pending_deletion_target`; an `undo` on a row the deletion removed whole answers `not_found` first; `not_found` names the pending deletions only when the row is there with them taken out; a write to an entity whose interval block the deletion lists, a value's interval or a revocation's, is refused as not implemented instead of failing with a `TypeError` or reading an interval revocation as a whole one. Privacy deletion is not offered in this version, so no user reaches these yet.
