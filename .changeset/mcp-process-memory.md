---
"@fluxvita/saveslot": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-store-pglite": patch
"@fluxvita/saveslot-store-postgres": patch
---

`saveslot mcp`, the process each MCP host starts, takes less than half the memory it took and answers sooner: it loads only what it needs to forward to the local service and to start it, no longer the whole command line with the kernel and the storage.
