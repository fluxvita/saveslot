---
"@fluxvita/saveslot-server": patch
---

Over MCP, the way to change an existing slot's schema is complete: `saveslot_catalog` says, for a credential that can submit a draft, to get the slot's full document with `level: "schema"` and hand it changed to `saveslot_schema_draft`; the `level: "schema"` result says to edit the document and submit it without the tags; and `saveslot_catalog` takes `draft` (a `d_…` ID) to read a draft's document with the IDs it was given.
