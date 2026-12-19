---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

The slot list and a slot's tables say what the result carries, over MCP and on the command line:

- A slot being migrated says which schema version it goes to, and a failed migration names the item that says why. Before, MCP said nothing, and the CLI said only "migrating".
- Several tables of one slot no longer repeat the slot's line before each.
- On the command line, `saveslot slot list` marks linked tables as it marks derived ones. `saveslot slot describe` gives what MCP's `slot_describe` does: a linked table's kind and its provider's facts, a table's entity key, source key, duplicate keys and field groups, and a field's rounding, range, values and the table it refers to.
