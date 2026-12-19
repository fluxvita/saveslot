---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`saveslot pending resolve <pi_…> confirm` (or `reject`) on a schema change item, asked on a terminal, now shows the item and asks, as for a change awaiting confirmation. It used to refuse with "this kind of item is not resolved by pending resolve in this version", though it is the command an agent hands the user when only the user may confirm a schema change.
