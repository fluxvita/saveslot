---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot": minor
---

`activity` over HTTP, with long polling. `GET /v1/activity` reads the operation feed and `GET /v1/slots/{slot}/activity/tables` the tables of a slot changed after a position; a position in the query string is written `<seq>:<restore_count>`, and `after` also takes `end`. With `wait_ms` above 0 (up to 30,000), a feed that finds nothing new waits for an operation that gives it an entry, or the timeout, holding no lock and no database connection meanwhile; each read after a wake-up authenticates again. Waits are bounded per process: two a connection, four for the user's sessions together, eight a tenant, with room kept for the user's own; one more is answered `rate_limited` (`busy`) with `Retry-After: 1`. In server mode the bounds are set with `SAVESLOT_ACTIVITY_WAITERS_PER_CONNECTION`, `SAVESLOT_ACTIVITY_WAITERS_PER_USER` and `SAVESLOT_ACTIVITY_WAITERS_MAX`, and a wait checks again every `SAVESLOT_ACTIVITY_RECHECK_SECONDS` (default 2; 0 turns it off for a single process) for commits made by other processes. When the service starts to stop, each waiting call is answered at once. `activity`'s `next_position` is now given in its answers as it is, not dropped. A tenant store can tell listeners the head events each write appended once it commits (`listen`).
