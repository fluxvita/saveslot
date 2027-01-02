---
"@fluxvita/saveslot-kernel": patch
---

Mark a reference to a row that was deleted. Reading a row whose `ref` field names a row or entity deleted as a whole now gives `dangling_ref` with `state: "deleted"`, while the deletion is pending and after it is carried out. On an event or timeless table nothing was marked before; on a state table the target was given as `revoked` while the deletion was pending, and as nothing afterwards. Cancelling the deletion takes the mark away. A target with a revoke in effect stays `revoked`.
