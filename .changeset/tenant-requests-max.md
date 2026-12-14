---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
---

**Server mode: a tenant's requests in flight in one process are bounded, on by default.** A tenant's storage takes one transaction at a time, so its requests past what it can serve used to queue without bound in a process, each holding what it had read, until one tenant could run the process out of memory and take every tenant on it down. Now a tenant's uses in flight in one process (a request's authentication and its operation, waiting included) are at most `SAVESLOT_TENANT_REQUESTS_MAX`, 16 when it is not set. Past the bound, a request is answered at once with 429 `rate_limited` (`busy`), `retry_after` 1 and `Retry-After: 1`, and nothing of it is done; at the token endpoints it is a 503 `temporarily_unavailable` with `Retry-After`, as the tenant's other refusals there. A refusal is logged as the service log event `tenant_busy` (`tenant`, `limit`), at most once a tenant a minute.

**For self-hosted deployments this changes behaviour after the upgrade**: the bound is on whether or not `SAVESLOT_RATE_LIMIT` is set. A client that sends one tenant more than 16 requests at once to one process now gets some answered `busy`, and should retry after `retry_after`; raise `SAVESLOT_TENANT_REQUESTS_MAX` if your clients need more. The local mode is unchanged.
