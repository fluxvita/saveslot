---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
---

A slot's policy has a new key, `undo_revoke_others`: `apply`, the default, or `user_confirms`. `policy.get` and the catalog's schema level give it. The event format reads its shapes: `slot.policy_set` at `v` = 3 holds the key, present only as `user_confirms`; `item.created` and `item.refreshed` at `v` = 2 carry the cause `other_writer`, `target.other_writer`, and an impact segment on a whole row (`existence`). Nothing writes the item shapes yet, and the service does not take the key on `policy.set` yet. A slot that never sets the key writes the same bytes as before.
