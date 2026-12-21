---
"@fluxvita/saveslot-connector-core": patch
---

A row someone else made, which a sync later took over by source key, is no longer revoked when its record is deleted at the source. Before, the revoke was at the row's first version, which took away a row the user wrote without asking them. Now that deletion is set aside with the code `made_by_other`, the row stays for the user to remove if they want, and the record shows in `skipped`. It is not tried again, and a record the source makes again with the same key is set aside the same way. Rows a sync made, whether or not the user changed them later, are revoked as before.
