---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`record_lookup` is not offered in this version: it waits for a stronger matching of the user's words. MCP lists no `record_lookup` to any credential and the `instructions`' routing table starts from `slot_list` again; HTTP `POST /v1/lookup` answers `not_in_this_version`; the command line has no `saveslot record lookup`, and `saveslot help agent` and SaveSlot's skill no longer name it. The operation stays in the kernel, and the hints of `slot_list` are given as before.
