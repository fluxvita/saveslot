---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-store-postgres": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

Server mode: a short break of the control database's connection no longer stops the server at once. The server cuts every tenant connection it has open, so that it writes to no tenant while it holds no lock, and takes no new work (`/health` `starting` with `reason: "control_database_lost"`, `/ready` 503, `/v1` requests `unavailable` (`starting`)); a request that was writing gets a retryable error. It reconnects for 30 seconds at most, each try bounded by the time left, takes the "server is running" lock shared again and compares the server generation with the one it kept, then serves on (`control_database_reconnected`). Not back within 30 seconds, another session holding the lock alone, or the generation changed: it gives up (`control_database_given_up`, with why) and exits 7 as before.

The server generation is a new row of `control_meta` (`server_generation`), added by control format 4 (the step 3 → 4) and raised each time a session gets the lock alone: `server start` when it gets it alone, `server restore`, `server init` when it gets it alone. A version before this one refuses a control database of format 4. `raiseServerGeneration`, `serverGeneration`, `TenantPool.severAll` and an optional `TenantStore.sever` are added.
