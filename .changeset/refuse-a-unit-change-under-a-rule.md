---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

Changing the unit or the precision of a field that a derived table reads, on a table that had been written, went through, though it is not supported in this version. After it the derived table could not be read, and writes to the base table, deletions by source on it and `saveslot verify --repair` failed. Such a draft is now refused (`not_in_this_version`, `not_implemented`), as specified, also when one that an earlier version accepted is confirmed: reject it. No rows of the base table were lost. In a slot already in this state, remove the derived table and add it again, or change its rule.
