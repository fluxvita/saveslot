---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-contract": minor
---

MCP `slot_describe` and `saveslot slot describe` lay a table out as a database describes one: a `Table` header with its kind, time, row count and range before its description; its columns as `name | type | rules | description`, what is checked of a value (required, bounds, values, reference) before the author's text, places written `2dp` and a rounding only when it is not the default; then its table rules (entity key, source key, duplicate keys, conflict units, a derived table's rule). A table's or field's aliases are written inside one boundary, as its display names are, an alias holding a comma or a double quote written as a JSON string so it reads back as one alias. The line on what dropping a table does is written only to a credential that may drop tables, and a derived table no longer gets it: it has no records of its own to lose. The tool's description names linked tables where a provider of them is configured. MCP lists `slot_definition` only with `saveslot.schema`, where `slot_change` is: its document is for changing a slot. Its scope stays `saveslot.read`: a connection without `saveslot.schema` that calls it by name still gets the document, without the hints on changing the schema, and HTTP and the CLI still give it to any reader.
