---
"@fluxvita/saveslot": patch
---

Taking a candidate, or confirming a write that awaits confirmation, is refused where it would leave a required field out on days the record has no value; before, those days could stay without a value while the item closed. The item stays open, and the refusal names the days, the revoke that left them so, and the ways on.
