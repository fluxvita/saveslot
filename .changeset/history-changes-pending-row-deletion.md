---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

`history` in `changes` mode no longer fails with `internal` on an event or timeless table where a deletion in its grace period takes a whole row away. The confirmation's entry gives `"*"` with `before` only, as at the start of a stretch an executed deletion erased, with each field's value before it, or `{}` where that value came from the deleted content; the insert's entry gives its values as not shown. A cancellation that brings such a row back has an entry even when none of its fields holds a value, and a window holding only the confirmation of a deletion carried out since, which took a row away whole, is marked `partially_deleted`. Over MCP and in `saveslot history changes`, such an entry, and a state table's stretch a deletion's entry leaves with `before` only, read "removed by a deletion from here on; if that deletion is still pending it can be cancelled", instead of saying the records after it were deleted and cannot be read, which was wrong for a deletion still in its grace period; a field's side after such an entry reads `—`, not "not shown". A state table's stretch with `before` only in any other entry reads "no longer recorded" (or "not shown"), not "revoked".
