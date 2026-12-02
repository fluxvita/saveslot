---
"@fluxvita/saveslot-server": patch
---

The MCP read tools' descriptions say which tool takes which request: the records of a table (`saveslot_query`), totals and joins (`saveslot_sql`), how a record changed (`saveslot_history`), and the evidence such as the user's own words (`saveslot_sources`). The pending flow is linked from end to end: `saveslot_query` points a row awaiting confirmation or disputed to its item in `saveslot_pending`, `saveslot_resolve` says what `confirm` and `reject` do and which scope each kind of item needs, and `saveslot_pending` says where a resolved item and the values after it are read.
