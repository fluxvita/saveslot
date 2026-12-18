---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot-contract": patch
---

A refusal now names everything in the tool's own terms. Before, only its top-level parameter was renamed: the paths in its details kept the operation's names (`ops/0/…` where `record_upsert` takes `records/0/…`), its message still named the parameter before renaming, and an example could name `valid_during` or `mode`, which the MCP tools refuse. Over MCP and in `saveslot record write`, `record undo` and `record upsert`, the details' paths are now named as the tool names them, a message naming the old parameter is left out, and an example is shown as a call of the tool (`valid_from` and `valid_to` for `valid_during`) or not at all.
