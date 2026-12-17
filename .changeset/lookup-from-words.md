---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-schema-core": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

A new read operation, `lookup` (MCP `record_lookup`, `POST /v1/lookup`, `saveslot record lookup <about>`): a few of the user's words in `about` and a period in `period` (`this month`, `last 14 days`, `2026-11`, …) give, in one call, the table they name, the count and the sum, average, minimum and maximum of its numeric fields, optionally grouped by day, week, month or year, and the latest rows. Words are folded as `keymatch@1` folds them (NFKC and simple case folding; the new `foldCase` in `schema-core`) and matched only against table names, aliases, field names and `enum` values (a field or slot name alone never answers), with no model: the same data and parameters give the same result. Tables tied on score come back as `ambiguous`, nothing matched as `no_match` with the closest tables or the slots in range; neither is an error. A matched value gives a condition only when its word matched values of one field and not the table's name or an alias, at most one condition per word. The result says which table, fields and conditions were used and gives the SQL it ran; handed to `sql`, each statement gives the same rows. Each statement runs and is recorded as `sql` runs and records it. A linked table is read as `sql` reads one: `period` becomes its `FOR VALID_TIME FROM … TO …`, without one its default window, said in `linked`. Two new warnings: `period_not_applied` and `group_by_unavailable`.

The server's `instructions` now point a number, a total or the latest few at `record_lookup`, which takes "(start here)" from `slot_list`'s title; `record_read`'s title is now "Read this user's records row by row".
