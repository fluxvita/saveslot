---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

The server's MCP `instructions` now ask for the user's agreement before submitting only the slot changes that take effect at once (such as a new table). A change that waits as a `schema_change` item (such as a rename) is submitted when the user asks for it, and the user is asked at the item, before it is confirmed with `saveslot_resolve`. Before, a host could ask twice for a rename the user had just requested, or not submit it at all.

The `revert` parameter of `saveslot_write` now says how to undo what others changed since: when the receipt says those changes were skipped and the user asks to undo them too, send the same `undo` again with `include_later: true`, which waits for confirmation.

The host text from `saveslot snippet` (and written when a connection is finished) says the same in English and Chinese: a slot and a change that takes effect at once wait for the user's go-ahead; a change that waits for confirmation, such as a rename, is submitted when the user asks for it.
