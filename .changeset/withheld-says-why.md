---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

Over MCP, a call with a parameter the tool does not take on purpose now says why, in the tool's own words: for example, `record_sql` with `cursor` says there is no next page over MCP, and to narrow or aggregate instead. Before, it said only that the parameter was not taken.
