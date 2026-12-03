---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

`sql` accepts the common date forms (allowlist `rsql@2`; derived rules and conversion expressions stay on `rsql@1`): `date_trunc` on a `date` gives a `date`; a `date` moves by `INTERVAL` days, weeks, months or years; `CURRENT_DATE`, `CURRENT_TIMESTAMP` and `now()` are `saveslot_today()` and `saveslot_now()`; `saveslot_now() ± INTERVAL` is worked out on the slot's wall clock; a `timestamptz` field compared with a fixed date or with a wall-clock time without an offset is read in the time zone of the field's slot. A wall-clock time the clocks skip is the first instant after the gap, and one that occurs twice is the earlier one. Each rewrite is reported in `warnings` as the new code `read_as` (`line`, `from`, `to`, `timezone`), and MCP and the CLI write it as one line each. Forms still refused (the day of a `timestamptz` field, a `date` against a `timestamptz`, dates converted to text) give a one-line hint with the caller's own column, and no hint names `saveslot_date`.
