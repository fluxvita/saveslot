---
"@fluxvita/saveslot-kernel": patch
---

A `query` of a derived table over linked ones is refused for its parameters before the provider is asked. `valid_at` or `valid_during`, `clip`, `coalesce`, a malformed `at`, a field the table does not have and the like were judged only after the linked tables had been fetched whole; with the provider unreachable, the caller got `unavailable` with `retry_after` for a call that can never succeed.
