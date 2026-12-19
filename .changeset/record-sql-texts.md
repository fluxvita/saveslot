---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

- `record_sql` and the lookup refuse a `task` with a control character (a line break, for one) as `malformed`, as every other read does. They had rules of their own that left that check out; every read now checks a `task` by the same rule.
- Over MCP, `FOR SYSTEM_TIME` in `record_sql` is answered with how to read a business time (`FOR VALID_TIME AS OF …`) and that `history_as_of` reads what was recorded before. It used to point to `at`, which is the evaluation's moment, not a business time.
- A single string shown in part is written "1 string below shows its first 2000 characters", not "1 strings below show".
- A `record_sql` result cut at the result budget keeps as many rows as fit. It used to keep room for a next-page handle that `record_sql` never gives over MCP, so it showed fewer rows than it could.
