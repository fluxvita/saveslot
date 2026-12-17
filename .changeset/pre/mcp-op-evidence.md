---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
---

`record_write` over MCP (and `saveslot record write --args`, which takes the tool's arguments) takes `op_evidence`: an op's own evidence segments at the top level of the request, each with `op`, the index of its op, as `premises` are written. They become that op's own `evidence`, as over HTTP, while `evidence` stays the request's. An op with its own segments beside an op with no evidence now writes as over HTTP: the op without evidence gets an `api_call` source, and deleting the other op's words leaves it. `evidence_by_field` counts an op's own segments first. The default tool list stays within its cap; `record_write`'s own size is settled again at 1,165 tokens with `as`, `evidence_by_field` and `op_evidence`.
