---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

A refusal no longer puts saveslot's own words inside the untrusted-data boundary. Over MCP, the parameter a refusal names is written by its path (its numbers and names as they are), the scope a call needs as the scope, and allowed values that are saveslot's codes (field types, time dependencies, decisions, kinds of source) as they are. On the command line, an error's reason, a rule's SQL reason and those allowed values are written the same way. Anything else, such as the values of a user's enum field, stays inside the boundary.
