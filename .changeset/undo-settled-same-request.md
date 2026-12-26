---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

An undo that waits for confirmation, and that a later op of the same request leaves nothing to revert, is closed when the request ends, as it is when the two come in two requests. Before, it stayed open and confirming it was answered with an internal error. The receipt lists it in `superseded`, not in `pending`, and its status no longer says that something waits. Items left open this way by earlier versions can be rejected.
