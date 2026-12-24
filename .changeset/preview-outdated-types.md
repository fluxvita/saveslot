---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot": patch
---

The types of the `preview_outdated` error say what the service gives: `preview` without its handle, the new handle beside it as `confirm` and `confirm_expires_at`, and, when the deletion would be refused now, `preview_refused` with that error instead of the three. **Code that reads the new handle at `preview.confirm` no longer compiles: read `confirm`, beside `preview` in the error.** There was never a value at the old place, and what the service answers does not change.
