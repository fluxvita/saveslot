---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

A table whose required field was made optional, and which a later schema change rebuilt, could leave a log that did not replay once the write that gave the field was deleted: the slot read correctly, but its export could not be imported. Such logs replay and import now, those already written included. Two more things failed for the same reason and go through: a schema change that rebuilds the table after that write was undone, and a deletion on such a row before any rebuild.
