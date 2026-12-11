---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

`catalog` at the `list` level takes `include_profiles: true` (`GET /v1/slots?include_profiles=true`): each table of the page then carries its `profile` (the number of rows, the business time range, the scale hint), as the `table` level gives it and within the same visible range, so one call gives every slot's tables with their row counts. A linked table, and a derived table computed when read, carry none. Without it the answer is unchanged.
