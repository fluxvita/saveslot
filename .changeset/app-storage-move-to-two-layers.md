---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

In server mode, a tenant whose application-layer schema was made with the first layer of isolation alone is moved to the second at an opening once the application-layer role can be used: when a deployer adds the role (or saveslot's role gets `CREATEROLE`) after the tenant's schema was made. The schema and its tables are given to the role in the opening's transaction, before the tenant serves, and saveslot's own role is left with no privilege on them, as for a schema made with the role. No step by hand is needed any longer. A move that waits more than two seconds for a lock (another process's read holding a table) or fails otherwise is undone: the tenant keeps the first layer, its Artifacts are served as before, and the next opening tries again. The service log's `app_storage_layer` says `moved` for a tenant moved, and `could` with `not_moved` for one that was not. A read that began just before another process moved the tenant is answered `unavailable` (`busy`), and succeeds when tried again.
