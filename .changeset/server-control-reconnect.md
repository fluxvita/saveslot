---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

Server mode: a break of the control database's connection no longer stops the server at once. The server takes no new work (`/health` `starting` with `reason: "control_database_lost"`, `/ready` 503, requests `unavailable` (`starting`)), reconnects for up to 30 seconds, takes the "server is running" lock again and checks the server generation (`control_meta`'s `server_generation`, part of control format 2, raised each time the lock is taken alone: `server start`, `server restore`, `server init` upgrading), and serves on (`control_database_reconnected`). Not reachable within 30 seconds, the lock taken by another, or the generation changed: it gives up (`control_database_given_up`) and exits 7 as before. `raiseServerGeneration` and `serverGeneration` are added.
