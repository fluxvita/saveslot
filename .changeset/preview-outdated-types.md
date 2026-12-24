---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot": patch
---

The types of the `preview_outdated` error say what the service gives: `preview` without its handle, the new handle beside it as `confirm` and `confirm_expires_at`, and, when the deletion would be refused now, `preview_refused` with that error instead of the three. The types had the handle inside `preview`, where it never was. What the service answers does not change.
