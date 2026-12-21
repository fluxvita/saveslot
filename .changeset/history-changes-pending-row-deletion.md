---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

`history` in `changes` mode no longer fails with `internal` on an event or timeless table where a deletion in its grace period takes a whole row away. The confirmation's entry gives `"*"` with `before` only, as at the start of a stretch an executed deletion erased, and `{}` for each field that had a value; the insert's entry gives its values as not shown. Over MCP and in `saveslot history changes`, such an entry, and a state table's stretch a deletion's entry leaves with `before` only, read "removed by a deletion from here on; if that deletion is still pending it can be cancelled", instead of saying the records after it were deleted and cannot be read, which was wrong for a deletion still in its grace period.
