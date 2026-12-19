---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

`record_undo` over MCP is no longer told to pass a parameter it does not take. A `read_first` on it says to read the slot once with `slot_describe` or `record_read` (under the same task, when the read was under another), not to pass `sv`. A replayed `record_undo` no longer speaks of a new record: it says that to undo it once more (say, the undo was itself undone), it is submitted again with a new `idempotency_key`.
