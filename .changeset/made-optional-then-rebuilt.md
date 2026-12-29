---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

A table whose required field was made optional, and which a later schema change rebuilt, could leave a log that did not replay once the write that gave the field was deleted: the slot read correctly, but its export could not be imported. Such logs replay and import now, those already written included. Two more things failed for the same reason and go through: a schema change that rebuilds the table after that write was undone, and a deletion on such a row before any rebuild.

An undo or a write that waits for a person's confirmation no longer takes effect on its own when, after a required field was made optional, a source written on the same row is deleted or that deletion is cancelled: it keeps waiting. Up to now it was judged again by the new definition, by which it could be of no high impact any more.
