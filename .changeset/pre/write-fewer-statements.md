---
"@fluxvita/saveslot-kernel": patch
---

A write takes fewer statements a row. A row the write creates is inserted without first deleting a business row it cannot have; an operation that declares no premises does not look up premise declarations for each of its rows; the row count of a table is updated once for all the rows a write changes, not once a row; and the receipt finds the rows the operation itself gave a version by the version table's index, keeping the general statement for the others. One write of 1,000 new rows takes about 4,000 statements instead of about 7,000; on PGlite it is a few percent faster. The log and every table are the same as before.
