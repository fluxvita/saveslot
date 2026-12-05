---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
---

Reads after a deletion is carried out: a row or entity inside a stretch of record time the deletion erased is read as the spec has it. Read at a moment inside the stretch (`history` `as_of`, a later page of `query`), it is not listed and the result is marked `partially_deleted`. A ref target inside its stretch then is not revoked: no `dangling_ref`, and the referencing row is `partially_deleted`; a target in a table the caller cannot see marks nothing. An item's detail read inside the stretch gives that side no value and marks it. `timeline` gives no `before` for the operations in (o, c] and marks the result. `changes` lists nothing inside a stretch and one entry in a fixed shape at each end, and marks the result when the window shares an operation with a stretch. The contract gains `partially_deleted` on `QueryResult`, `TimelineResult`, `ChangesResult` and the `changes[]` entry.
