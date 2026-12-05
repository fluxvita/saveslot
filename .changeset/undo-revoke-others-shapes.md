---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
---

A slot's policy has a new key, `undo_revoke_others`: `apply`, the default, or `user_confirms`. `policy.get` and the catalog's schema level give it. The event format reads its shapes: `slot.policy_set` at `v` = 3 holds the key, present only as `user_confirms`; `item.created` and `item.refreshed` at `v` = 2 carry the cause `other_writer`, `target.other_writer`, and an impact segment on a whole row (`existence`). The key is not effective yet: nothing judges by it, `policy.set` refuses it as `not_in_this_version`, nothing writes the item shapes, and a log whose `item.refreshed` carries `target.other_writer` is refused on import as a newer version. The release that judges a connection's undo or revoke by the key opens it. A slot that never sets the key writes the same bytes as before.
