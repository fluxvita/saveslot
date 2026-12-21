---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

`record_write`, and `saveslot record write` with it, take what MCP exposes and no more: an op's own `evidence` inside `ops` is refused (an op's own segments are `op_evidence`), a `source_ref` evidence segment is refused on the three write tools (MCP does not take it yet), and a premise's `valid_during` or `clear: false` is refused. Over MCP, the refusal says why. The op schema requires `intent`. The cross-slot premise hint is given for a premise named as the tool takes it (`premises/0/table`). Over MCP, `premise_ver_fallback`, `premise_already_changed` and `overwrote_corroborated` say what they carry, a premise's ver by where it came from; several fallbacks said at once no longer claim they all came from a read; `deletion_overdue` and `migration_progress` notices are sentences with the call that shows them instead of raw JSON. `record_write`'s description says what its receipt shows (fields not in effect are marked; a repeat gives the earlier receipt).
