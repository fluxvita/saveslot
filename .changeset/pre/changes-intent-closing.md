---
"@fluxvita/saveslot-kernel": patch
---

`history` with `mode: "changes"` gives a deletion that only closes cells, such as one that leaves an entity with no existence, the intent `deletion` instead of `update`; a cancelled deletion and a schema switch that only close cells likewise get theirs.
