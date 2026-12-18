---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot": patch
---

`slot_create` and `slot_change` over MCP:

- A `document` that is not a JSON object is now refused as `malformed` `document`. Before, `slot_change` passed it on as a new slot's document, and a credential scoped to some slots was refused with `insufficient_scope`.
- An error about a value inside the document now names its parameter as `document/<path>`, as the tools' own checks do. Before, errors from the service named only `slot` or `base_version`.
- A new slot named like one that already exists now says what to do: pick another name, or add the tables to that slot with `slot_change`.
- The slot document guide says a new slot's `base_version` can be `null` or left out. This matches what `slot_create` accepts.
