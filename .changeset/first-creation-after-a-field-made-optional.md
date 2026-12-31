---
"@fluxvita/saveslot-kernel": patch
---

After a required field was made optional, a deletion could leave a write it took registered as the one that first created its row, for good, and a row that a deletion or a cancellation gave back could be left with none registered. A deletion and its cancellation now tell the change of the first creation from the one the log last recorded. A row left so by an earlier version is put right by the next deletion or cancellation that touches it.
