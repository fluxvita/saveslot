---
"@fluxvita/saveslot-kernel": patch
---

A row or an entity that a deletion took away whole stays away once the deletion is carried out: `update`, `correct`, `revoke` and `undo` on its ID are refused with `not_found`, as during the grace period. They were judged by the ordinary rules when other content of the row was left, so some were answered as applied and could not be read by anyone, and a `correct` giving the required field brought the row back. This changes the answer for a row that was revoked and whose required content was deleted afterwards: a write to it was refused with `revoked`, or accepted on a state table, and is now `not_found`, and so is undoing the revoke, which would not bring the row back. Undoing any other revoke works as before. To record it again, insert it: that gives a new row. Writes that an earlier version accepted stay in the log and replay as before.
