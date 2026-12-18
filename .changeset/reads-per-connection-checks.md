---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-cli": patch
---

**Clearer refusals around `per_connection`.** `saveslot reads --per-connection` outside 1 to 50 is a usage error at both ends, before any call (51 used to reach the service). `per_connection` given with `cursor` is refused as `mutually_exclusive` before the cursor is checked, so a forged or expired cursor no longer hides it; and an error on the cursor names it in its message too (`cursor: …`, not `position: …`), for every operation that pages.

Against a service that predates `per_connection`, `saveslot reads --per-connection` now says so (update the service, or leave the option out) and exits with the usage code: an integer from 1 to 50 is never refused as malformed by a service that has it. The specification states which readers are grouped (the tenant's registered principals, a disabled connection included) and the largest response (`per_connection` × the number of readers).
