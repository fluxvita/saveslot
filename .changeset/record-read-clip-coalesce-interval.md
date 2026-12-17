---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

`record_read`'s `clip` and `coalesce` now say in the tool list that they apply only to a state table read with `valid_from`. Agents often sent `coalesce: false` without an interval, which the server refuses; what the server accepts and refuses is unchanged.
