---
"@fluxvita/saveslot-contract-core": patch
"@fluxvita/saveslot-contract": patch
---

`confirmed_at` of a whole slot's deletion (`slots.deletion_status`, `slots.list_deletions`) is optional: it is not given for a cancelled deletion whose confirmation the log does not have, after an older backup was restored. `item_closed` has the reason `cancelled`, for cancelling again a deletion whose cancellation the log does not have.
