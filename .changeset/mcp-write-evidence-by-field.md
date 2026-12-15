---
"@fluxvita/saveslot-server": minor
---

`record_write` over MCP takes an op's `as` (a name for a row inserted in the request, which a `ref` value or premise later in it writes as `"@name"`) and `evidence_by_field` (which evidence each field comes from, needed for a value said again unchanged to count), and `pending_resolve` takes `evidence_by_field`, as HTTP and the command line do. An op's own evidence is not nested in `ops` over MCP, which would be an array of objects within one: it is written as the request's `evidence`, named by the op's `evidence_refs`, which says the same. The tool list stays within its budget: a write tool's effect is said in fewer words, the `entity_key` example is kept on `record_write` only, and `idempotency_key` no longer warns ahead of the refusal its error states.
