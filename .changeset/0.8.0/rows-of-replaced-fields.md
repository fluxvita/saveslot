---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A table can be read again after one change dropped every field its rows had been written in and kept or added others. Every read of such a state table, or of one with no time, failed with an internal error, and a further change to the table then left those rows out of it without a word. They are read now as they always should have been, with every field empty, and can be written to; a store where the table could not be read is put right when it is opened, and its values and versions stay as they were. Rows already left out by a further change are not put back by this.

An export of a tenant whose table with such rows was changed again by this version cannot be imported by 0.7.4 or earlier: those releases leave the rows out, and stop at that change saying that the table does not agree with what was recorded.
