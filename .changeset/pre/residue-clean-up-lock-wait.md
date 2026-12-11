---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-store-postgres": patch
---

On PostgreSQL, a statement of the residue clean-up after a physical deletion (`purgeResidue`) now waits for its locks at most 5 seconds. Before, a `VACUUM FULL` behind another process's read of the same table waited for as long as that read lasted, and every read and write of that tenant in this process waited behind it. A statement that runs out of time leaves the clean-up not done, a new `PurgeOutcome` `{ ok: false, why: "lock_timeout", step }`, to be tried again like a wait that ran out.
