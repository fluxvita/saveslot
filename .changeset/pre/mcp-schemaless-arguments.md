---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot": minor
---

Over MCP, calls a model sends before its host has loaded the tool's schema are read as meant: a statement under `query` for `saveslot_sql`, and a table given as `slot` and `table` apart, or as `slot` alone, for `saveslot_query` and `saveslot_history`. A bare table name that several slots have is still refused, with every candidate listed. A refusal for a missing or malformed argument now shows one whole call of the tool that works.
