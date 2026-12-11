---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-cli": minor
---

A slot name of the shape of a slot ID (`sl_` and 16 Crockford base32 characters, in any ASCII case) is refused when a slot is created or renamed, `validation_failed` with `reserved_name` at `slot`, so that a `slot` parameter taking a name or a `slot_id` tells them apart by shape: such a string is looked up as an ID only (`pending`, `sources`; `saveslot policy set` resolves its argument as an ID first). A slot named so before stays usable; `saveslot doctor` reminds to rename it.
