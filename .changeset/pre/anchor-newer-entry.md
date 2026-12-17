---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
---

A deletion register entry of a kind or with a key this version does not know is taken as written by a newer release: the tenant is refused as newer (`too_new`), as a store of a newer format is, and nothing is changed. Local mode's `saveslot start` reports `anchor_too_new` with exit code 5 instead of failing as `internal`; in server mode a request that opens that tenant is answered `unavailable` (`outdated`). The check is made when a tenant is opened. Before, such an entry was read as a damaged anchor.
