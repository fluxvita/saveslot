---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot": minor
---

A query of a linked event table now refuses `valid_at` as a base event table does (`event_table_valid_at`), with an example to read instead: a date as that day's `valid_during`; on a linked table a moment too is given as the day holding it in the slot's time zone, since a condition on the occurrence time alone reads only the default window. On a base event table whose occurrence time is a date, a moment is now given the same way: its condition on the date with a moment was itself refused. Before, a linked event table took `valid_at` as one day, so the same question was answered on one kind of event table and refused on the other. An event has no interval in effect; ask for a day with `valid_during` (over MCP, `valid_from` and `valid_to`).
