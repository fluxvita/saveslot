---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`history_show` and `saveslot history show` now say what a deletion did to a record's history. An item a deletion's replay left no longer counting is marked "no longer in effect after a deletion", instead of its code being quoted as data. A write that also wrote fields dropped since says so, and that `history_as_of` at its operation shows them. When an executed deletion erased a stretch of the record's history, a line after the first says that the changes right after it do not show the value before.
