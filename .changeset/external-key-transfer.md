---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
---

An external key held by a revoked row that was created with it is transferred when another row without a key is given it (an `update` with `row`, `ver` and `external_key`), instead of `not_in_this_version`: a sync of the key then hits the row given it, judged against the revoked row's latest synced values on the fields it has not synced itself. A key a row was given is not transferred again (`external_key_not_transferable`, with the row holding it). The revoked row that gave its key up does not exist again: undoing its revoke, confirming a revert that would restore it, or taking a candidate that would, is refused with `external_key_transferred` and the row holding the key. Receipts of that row's earlier writes, replayed, still name the key it held then.
