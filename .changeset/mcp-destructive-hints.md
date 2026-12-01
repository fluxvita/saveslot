---
"@fluxvita/saveslot-server": patch
---

Every MCP tool states `readOnlyHint`, `destructiveHint` and `openWorldHint`, and the tools that change data (`saveslot_write`, `saveslot_resolve`, `saveslot_schema_draft`) are marked `destructiveHint: true`, so a host asks before calling them.
