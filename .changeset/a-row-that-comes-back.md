---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

After a deletion took a row as a whole and the required field it lacks was then made optional, deleting something more on it, or cancelling another deletion, makes the row show again with what was never deleted. The preview and the receipt called it kept. They now say that it comes back and what it shows, and the receipt of a cancellation names the fields (`came_back`). Nothing that was deleted comes back.
