---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

A schema change that fills a constant `backfill` into a field now computes again, in the same step, the stored derived tables whose rule reads that field. They used to stay as they were, and what they gave was behind the data until `saveslot verify --repair` put it right. Where a rule fails on the data with the constant filled in, the schema change fails and the earlier version stays in effect, as when a new rule fails.

A deletion by source, and its cancellation, now compute such a derived table whole, so one that an earlier version left behind is put right with them. The deletion is no longer refused for it, and nothing needs to be repaired first. Where the rule of such a table fails on the data, a deletion is refused and the error names the table; a cancellation, and a deletion made up when a backup is restored, go on, leave empty the groups the rule fails on, and the service log names the table (`derived_tables_behind`). Opening the data does not change such a table: `saveslot verify` names what differs, and `saveslot verify --repair` puts it right.
