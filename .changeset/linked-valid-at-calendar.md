---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A query of a linked event table refuses a `valid_at` that is not a calendar day (such as `2026-02-31`) as `malformed`, as a base table does. Before, it was checked only for its shape and rolled over into the next month, so the read silently asked the provider for the wrong day.
