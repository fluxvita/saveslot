---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

A deletion's preview and receipt no longer say a revoked row is "kept, values unchanged". For a row of an event or timeless table that is revoked before and after the deletion, the row result (`sources_changed`) now gives no `after`, where it gave an empty `after.values`; the CLI and MCP say the row stays revoked and that what the deleted sources gave it is removed from its history. Over HTTP the JSON changes only for such rows, by that empty `after` left out: whether `after` is given tells them apart from a row that exists with every field empty, which still gives `after.values` empty.
