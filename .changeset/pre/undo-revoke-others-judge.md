---
"@fluxvita/saveslot-contract-core": patch
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
---

The kernel judges the slot policy key `undo_revoke_others`. Under `user_confirms`, a connection's undo or revoke that would remove values another principal wrote waits as an item with the cause `other_writer`, whatever `acknowledge` says, and its impact lists the values it would remove; a write the user or another Agent confirmed counts as the confirmer's, so an Agent undoing it waits too; an item that comes to hold this on a later write records it once (`target.other_writer`). Only a user session can confirm such an item, or take a revoke candidate, go back to the merge base or revoke a flagged record when that would remove someone else's values: a connection gets `insufficient_scope`. The item's detail lists in `user_session_only` what no connection could take (`confirm` as above; a resolution whose removed values have more than one writer, or one that is not a connection), the same for every viewer, and leaves out of a connection's `decisions` whatever it cannot take. With the default, `apply`, nothing changes.
