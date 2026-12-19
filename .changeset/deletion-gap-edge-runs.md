---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A privacy deletion is now confirmed when an item that leaves a field without a value reaches, after the deletion, from where the entity has no value into where it exists, as an undo's write-back can. Before, confirming it stopped with "the result is not what the row settles to": the deletion could not be confirmed, and the content it deletes stayed readable. Cancelling a deletion that brings back such a shape stopped the same way.
