---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
---

Server mode: the service log (02-architecture §9 "Service log"). Each request has an ID in `X-Request-Id`, taken from a trusted proxy when it is 1 to 128 of `[A-Za-z0-9._:-]` and made otherwise (`req_` and 32 hex), echoed on every answer, and written in the request line and the call record (`request`), for the log only. The request line on standard output now carries `record: "request"`, `v` and `at`. An event on standard error is one JSON object with `event`, `v` and `at`, then its fields: a log collector that read the `warning` key reads `event` now. New events: `tenant_pool_wait`, `tenant_pool_busy`, `tenant_open_failed`, `shutdown_step`; a migration deferred or failed on opening a tenant is an event (`migration_deferred`, `migration_failed`) rather than text on standard error.
