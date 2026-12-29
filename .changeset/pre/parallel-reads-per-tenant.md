---
"@fluxvita/saveslot-store-postgres": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot": minor
---

In server mode, one account's reads sent at the same time are now answered in parallel within a process. Each open tenant keeps its one connection for writes, and its reads may also borrow up to two read-only connections, closed after 60 seconds unused. A new setting, `SAVESLOT_TENANT_READ_CONNECTIONS`, bounds the read-only connections a process holds, all tenants together; it defaults to 10, and 0 turns them off. When they are all in use, or the database refuses one, reads wait as before and none fails; a refused one is logged as `read_connection_refused`, at most once a minute for a tenant.

The connection budget grows by that setting per process: `(SAVESLOT_TENANT_CONNECTIONS + SAVESLOT_TENANT_READ_CONNECTIONS) × processes + 9 × processes + imports × 3`. A deployment that set `max_connections` to exactly the old budget raises it by 10 per process, or sets the new setting to 0.

Requests in flight at the same time have no order among them: a read sent before a write is answered may not see it. A read sent after the write's answer always does.
