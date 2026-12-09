---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

In server mode, a tenant whose storage format upgrade fails on opening (`upgrade_failed`: a statement of the step, or its proof) is not upgraded again on every use: the process remembers the failure and tries again after a back-off of a minute, doubling while it keeps failing, an hour at most. Meanwhile the tenant's uses are answered as the failure was, without opening its storage or taking a place among the open tenants, and the service log has `upgrade_failed` once per wait, at its first refusal, with the tenant, its database, `backoff: true` and `next_at`. Another failure of an opening is not remembered; an opening that succeeds forgets the tenant, and a new database for the tenant (an import's swap, a rebuild) is opened at its next use; a restart tries again at once, and each process keeps its own back-off. `server restore`, `server user` and `server init` do not back off. The kernel exports the back-off as `nextRetryDelay` (`RETRY_FIRST_MS`, `RETRY_MAX_MS`), which the residue clean-up's back-off now uses too, in place of `nextResidueDelay` (`RESIDUE_RETRY_FIRST_MS`, `RESIDUE_RETRY_MAX_MS`, not yet released); the pool tells a refusal through its option `onUpgradeBackoff`.
