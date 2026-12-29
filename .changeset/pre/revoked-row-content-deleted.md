---
"@fluxvita/saveslot-kernel": minor
---

A write to a revoked row or entity gets the same answer before and after a pending deletion is carried out. Whether a deletion took a row away is now judged alike in the grace period and afterwards, with the revokes in effect set aside. Three answers change during the grace period:

- A row that was revoked and whose required content was deleted afterwards is `not_found`, naming the pending deletions, as it already is once they are carried out. Such a write was refused with `revoked`, kept as a conflict candidate, or accepted on a state table, and undoing the revoke was accepted, though no one could read the result. To write to the row again, cancel the deletion first; to record the same thing anew, insert it. A write by `entity_key` creates another entity, as before.
- A row that is revoked only because the deletion took what had brought it back is answered as a revoked one, no longer `not_found`: on a state table a write to it is accepted. Once it is written to, the deletion can no longer be cancelled, as on any row.
- A row whose first write was deleted, while later writes give every required field between them, can be written to; it was `not_found`, though a read still showed it.

On upgrading, nothing stored changes: writes an earlier version accepted stay in the log and replay as before. A program that handled `revoked` for such a row during the grace period should expect `not_found`.
