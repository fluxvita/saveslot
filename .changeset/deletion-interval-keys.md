---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
---

Breaking for callers that read a deletion's preview or receipt as JSON, over HTTP or with `--json`: a deletion's preview and receipt give their periods with the field names the contract has always specified (04-contract-types §4.7). In `after.spans` and in the `valid` of `now_effective` and `now_awaiting`, `from` / `to` are now `valid_from` / `valid_to`, and on a date table with an end they also carry `valid_to_inclusive`. An open end is now given as `null` rather than left out, as in write receipts. Callers that read the old `from` / `to` names must read the new ones. The MCP and command-line texts are unchanged, except that a date table's period with an end is now written by its last day, as reads write it. `gaps_opened` is typed the same way, but the kernel does not produce it yet; only test data for it changed.
