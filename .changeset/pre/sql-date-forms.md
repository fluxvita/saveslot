---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
---

`sql` reads common date forms it used to refuse instead of refusing them, and says so in a new `sql_rewritten` warning, one for each expression read as another form: `CURRENT_DATE`, `CURRENT_TIMESTAMP` and `now()` are read as `saveslot_today()` and `saveslot_now()`; `date_trunc('month', d)` on a date as `date_trunc('month', d::timestamp)::date`; a date plus or minus `INTERVAL 'n days|weeks|months|years'` as days added or months moved; `saveslot_now()` plus or minus hours, days or weeks as the instant saveslot works out; and a `zoned_datetime` column compared with a date or a local date-time as a comparison with the instants they stand for in the column's slot time zone. Derived rules and conversion expressions take exactly what they took before, and still record `rsql@1`; `sql` runs with `rsql@2`. A date form that stays refused says, in one line, the form that is taken, with the caller's own column, and no refusal points at `saveslot_date` any more.
