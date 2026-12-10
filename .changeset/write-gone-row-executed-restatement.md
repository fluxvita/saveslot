---
"@fluxvita/saveslot-kernel": patch
---

A write to a row or entity that pending deletions have removed is refused as `not_in_this_version` (kind `executed_deletion_on_row`), with nothing written, when a deletion already carried out restated an item of it: whether it is there without the pending deletions depends on that restatement, which this version does not read. It was answered `not_found` without naming the pending deletions.
