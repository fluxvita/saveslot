---
"@fluxvita/saveslot-contract-core": patch
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
---

The kernel judges the slot policy key `undo_revoke_others`. Under `user_confirms`, a connection's undo or revoke that would remove values another principal wrote waits as an item with the cause `other_writer`, whatever `acknowledge` says, and its impact lists the values it would remove; an item that comes to hold this on a later write records it once (`target.other_writer`). Only a user session can confirm such an item, or take a revoke candidate, go back to the merge base or revoke a flagged record when that would remove someone else's values: a connection gets `insufficient_scope`, and the item's detail lists these in `user_session_only` and leaves them out of a connection's `decisions`. Not reachable yet: the service does not take the key on `policy.set` until a deletion replays it too. With the default, `apply`, nothing changes.
