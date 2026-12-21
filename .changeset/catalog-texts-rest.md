---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

`slot_list`'s description, and `saveslot slot list --help`, now say what aliases are for: what the user calls tables and fields, to match their words, while requests use the names. The sentence was held back for a later phase though the aliases were already listed.

A `slot_definition` result too large to show over MCP now says where to read the document whole: `saveslot slot definition <slot>` on the command line, or `GET /v1/slots/<slot>/schema`. It used to suggest `slot_describe`, which does not give the document `slot_change` takes back.
