---
"@fluxvita/saveslot-kernel": patch
---

Cancelling a privacy deletion that has already been executed now answers `item_closed` (`expired`) with the item's `resolution`, the execute branch (`executed: true`, the tombstone's `seq` and `at`, and its `reason`), as 04-contract-types gives; it was given without it. A deletion past its due time and not yet executed still gives `expires_at`. Deletions are not executed at their due time in this version (07-scope-v1 §7), so the executed case does not arise yet.
