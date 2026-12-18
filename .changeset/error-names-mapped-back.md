---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

A refusal now names the tool's parameters throughout, not only in `param`. Over MCP and on the command line (`saveslot record write | undo | upsert`), the head of the message and each detail's `path` of a `validation_failed` use the tool's names (`undo`, `records/0/key/id`, `valid_from`) where they used the operation's (`ops/0/revert/undo`, `ops/0/external_key/id`, `valid_during`). Over MCP, the example a refusal gives is written as the tool is called: a `valid_during` as `valid_from` and `valid_to`, without the `mode` the tool sets itself; an example the tool cannot take is replaced by one of the tool's own. On every surface, a refused page position says `cursor` in its message too, as in `param`.
