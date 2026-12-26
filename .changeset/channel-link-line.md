---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

`channel_tables` and `saveslot channel tables` write what a linked table's `link` takes as one line, `link: provider channels, target …`, with no JSON around it, so no boundary tag stands inside quotes to be copied into a draft with the target. `slot_change`'s parameter says to copy the provider and target without the tags; `link_provider_unknown` says the same, and `link_target_not_found` now says to look the table up again with `channel_tables` and copy only the text inside the tags. A linked table whose channel has a newer structure says to submit `"refresh": true` with `slot_change` (`saveslot slot change` on the command line). The command line explains both link refusals as MCP does.
