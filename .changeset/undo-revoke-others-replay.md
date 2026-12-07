---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": minor
---

The slot policy key `undo_revoke_others` can be turned on: `saveslot policy set <slot> --undo-revoke-others user-confirms` (or `apply`), or `policy.set` and `PUT /v1/slots/{slot}/policy` with `undo_revoke_others`; `auto_apply` is optional there now, at least one of the two is given, and a key not given stays as it is. An import takes a log whose slot policy holds the key at `user_confirms`. A privacy deletion judges `other_writer` again on the state after it: an undo or revoke a connection proposed under `user_confirms` stays awaiting while it would still remove another principal's values; once it would not, a revoke takes effect at its own number, and an undo left with nothing to take back (the write it takes back deleted) closes with the deletion. An awaiting undo that would take effect is refused as before, now naming its item. Two shapes are refused as a whole with `not_in_this_version` (`not_implemented`): a revoke that was a no-op when written and would then remove another principal's values (`revoke_noop_other_writer`), and, on a table that may be referred to, an awaiting revoke that would take effect (`revoke_awaiting_now_effective`, naming its item: reject it, or confirm it in a user session, then delete again). The preview and the receipt list apart, in `now_removes_others`, what a connection did under `user_confirms` that removes another principal's values only after the deletion. Slots that never turned the key on are unchanged.
