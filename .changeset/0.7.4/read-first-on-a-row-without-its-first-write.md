---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A write given without a `ver` to a row whose first write was deleted answers `read_first` where the caller's own last write is inside what the deletion erased, as it does for any row. Before, it was judged by an older version the caller had read and became a candidate, or, on a state table, stopped with an internal error.
