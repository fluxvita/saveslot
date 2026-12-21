---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`saveslot record read` and `saveslot record sql` now say what reading a linked table used, as `record_read` and `record_sql` do over MCP: the stretch asked of its provider, the default window when no time condition was given and the option for another range, and what the provider did not show to this caller, with its reason. `saveslot record lookup` says it in the same words.

A disputed row's mark in `saveslot record read` now names its item only, in MCP's words; it no longer adds a `saveslot pending show` step that MCP's mark does not have.
