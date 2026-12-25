---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`deletion_preview` over MCP now gives what the command line already did: the stretch a field goes back over, what confirming a write that becomes awaiting would change, and the local service's deferred erasure. A deletion's confirmation that expired, or that a restore voided, says to preview again with `deletion_preview` rather than to read from a first page, and one confirmed already names its deletion; the refusal names `confirm` as its parameter. `deletion_apply` with no `confirm` is refused as `missing`, not `malformed`. A receipt says the metadata kept once, on its own line, on MCP and on the command line, and a receipt shortened to fit may also cut its derived values, saying `derived` in `omitted` and counting the rest; it keeps whole the boards, cleared group keys and what is not deleted, which have no total to count by, and a cut `premise_affected` no longer also says `lists`.
