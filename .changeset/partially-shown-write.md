---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-schema-core": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
---

A write over MCP no longer cuts a long text value the model saw only in part. MCP shows the first 2,000 characters of a longer value; a `record_write` that gives such a `text` field a value of its own (an update or a correction, also by source key or by entity key) is now refused with the new error `partially_shown` (HTTP 409), which says how long the value is, how much was shown, and how to go on: read it whole through the CLI or HTTP, or, once the user agrees that the rest goes, write again with `acknowledge: ["discard_unseen"]` and the current `ver`. `record_write`'s ops take that `acknowledge`; `overwrite` stays unexposed. HTTP and the CLI show values whole and are not refused. An undo, resolving an item and an insert are not refused either. The operations' call context takes the surface's limit as `shown_chars`.
