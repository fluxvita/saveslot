---
"@fluxvita/saveslot-kernel": patch
---

After a table is renamed, `catalog` (table level), `query`, `history` and the notices of a call accept the name the table had in the last 10 schema versions, as restricted SQL does: they read the table it names now and add a `renamed` warning. A table that has that name now still comes first.
