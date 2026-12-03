---
"@fluxvita/saveslot-server": patch
---

The slot list in the MCP `instructions` is capped at 1,020 characters instead of 1,500, so the whole `instructions` stays within 4,096 characters for every combination of scopes; a long list now ends a few slots earlier with "N more slots are not listed".
