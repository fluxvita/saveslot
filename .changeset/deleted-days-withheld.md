---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

While a deletion is pending, two reads no longer give a date that only the deleted content states. On a table of values over time, `history`'s `as_of` and `changes` gave the day a deleted write started or ended when an earlier deletion on the same row had been cancelled, and the details of a conflict or awaiting item gave the first and last day of a deleted write inside the item's interval. The values themselves were left out already. A date is now also left out unless a write that is kept states it, so `as_of` and `changes` show none for a deletion an earlier version confirmed either, still pending when the store is opened by this one. Stretches that meet at such a day are now given as one in an item's details, marked `partially_deleted`.
