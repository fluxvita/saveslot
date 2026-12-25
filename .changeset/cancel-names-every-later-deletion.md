---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A refused cancellation of a deletion (`cancellation_opens_item`, `items_restored`) names every deletion to cancel first. Later deletions still pending on another row, one the refused deletion touched or one a named deletion touched, were not named, and cancelling in the order given was refused in turn. They are named now; where one of those rows cannot be taken back this way, none are.
