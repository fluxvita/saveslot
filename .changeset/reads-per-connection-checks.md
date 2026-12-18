---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-cli": patch
---

**Clearer refusals around `per_connection`.** `saveslot reads --per-connection` outside 1 to 50 is a usage error at both ends, before any call (51 used to reach the service). `per_connection` given with `cursor` is refused as `mutually_exclusive` before the cursor is checked, so a forged or expired cursor no longer hides it; and an error on the cursor names it in its message too (`cursor: …`, not `position: …`), for every operation that pages.
