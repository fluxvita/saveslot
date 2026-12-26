---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
---

`slot_change` now says what it already does: the document's slot level (`base_version`, `timezone`, `description`) is handed back whole, a description left out being removed, and `tables` lists only the tables to create or change; a table not listed stays as it is, so adding a table takes only the new one. A field left out of a listed table is still refused as `field_unmatched`. Before, its `document` note and the `slot-document` guide asked for the whole document, and an agent that could not read it back did not add the table. When `slot_definition` refuses a slot's document as too large over MCP, a connection that can change schemas is also given the document without its `tables`, with how to add a table on it through `slot_change`; changing an existing table still takes the whole document, read on the command line or over HTTP.
