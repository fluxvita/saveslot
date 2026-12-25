---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": minor
---

Display names show where people and agents read a schema. MCP `slot_describe` and `saveslot slot describe` write each table's and field's `label` after its aliases, every language, inside the untrusted boundary; `slot_list` and `record_sql` do not. The built-in guide on writing a schema document says what a display name is and that it is handed back as it is (left out, it is removed), and `slot_change`'s parameter says to keep it. A `label_invalid` refusal says which rule was broken, over MCP and in the CLI. The CLI's starter templates carry Chinese and English display names, so an export holding a slot made with `saveslot slot create --template` cannot be imported by 0.5.x; a slot made from a document without `label` is not affected. An Artifact owner's `etag` now covers the referenced slot's schema version, so that a change of display names alone is never answered "not modified" whatever the write position comes to cover (today the log's end already moves with it); every owner `etag` changes once, and the first check after the upgrade evaluates.
