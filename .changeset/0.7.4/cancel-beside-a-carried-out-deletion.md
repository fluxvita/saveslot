---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

A deletion can now still be cancelled after another deletion touching the same record has been carried out. Before, the cancellation was refused, and the content was erased when its own 24 hours ended, although its owner had asked to keep it. What you get back is what you would have had by cancelling first; what the other deletion erased does not come back. It is still refused in a few cases, where the other deletion erased something the cancellation has to read, where the structure of the table changed after the record was written, or where the record's values were repaired. The preview and the details of a deletion say until when it can be cancelled in these cases, and no longer give an earlier time in the others.
