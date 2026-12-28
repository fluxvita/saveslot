---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

Restoring a good backup is no longer refused with "content of these deletions … is in the restored database" because the deletion register's list of places came from another backup's history. It could happen after several restores, where the same number in the log is one record in one backup and another record in the next. The register now records which events a deletion's places are in, and only those the backup has are checked; a backup that still holds deleted content is refused as before.

Entries an earlier version wrote get this when the tenant is first opened, where its log has the confirmation the entry was made from. For any other entry a good backup may still be refused, and the message says how to go on; once this version has opened the tenant, no new entries of that kind arise. The register grows by about 100 bytes, and the names of the blocks listed, for each event a deletion's places are in.
