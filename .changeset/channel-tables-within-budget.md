---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

Over MCP, `channel_tables` and `channel_list` now fit the result budget. Before, a channel with many tables could give a result of any size, because neither tool takes a parameter that asks for less.

- `channel_tables` first leaves out the fields' descriptions, aliases and values, then the fields themselves. Each table keeps its link, time field and structure version. If the tables still do not fit, it shows the first ones, says how many there are, and points to the HTTP route that gives all of them.
- `channel_list` first leaves out each channel's tables (`channel_tables` gives them), then shows the first channels that fit and says how many there are.
