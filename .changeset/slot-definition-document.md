---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Over MCP, `slot_definition` gives the schema document alone as JSON, as 05 §6 says and as `saveslot slot definition` does. Then comes the slot's policy, read-only, as a paragraph of its own, and the result's warnings and notices, each a sentence. Before, the whole result went into one JSON block (level, slot, version, draft, document, policy, warnings, notices), so what was handed back to `slot_change` had to be cut out of it. A draft's document names the draft and the version it would make. `saveslot slot definition` gives its warnings and notices too: on stderr, so that standard output stays the document alone.
