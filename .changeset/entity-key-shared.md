---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract-core": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

A key written again in a deletion's grace period can be written after that deletion is cancelled. Two entities then hold the key, and every write, revoke or `history` by it was refused as `internal`, also after one of them was revoked; a premise took one of them silently. The key now locates the only one with a value, or the one with the latest version when none has one. While two or more have a value, the request is refused with `invalid_argument` (`entity_key_shared`) and their IDs, and the cancellation's receipt names the key and the entities (`cancelled.same_key`); MCP and the CLI say to revoke the one not wanted by its ID. A store that has two such entities already needs no step: once one of them is revoked, its key can be written again.
