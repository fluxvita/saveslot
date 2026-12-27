---
"@fluxvita/saveslot-kernel": patch
---

Undoing the write that created a row or entity is now refused, with the hint to revoke it instead, after a schema change that filled a required field with a constant or dropped the only field that write gave. Until now such an undo went through and left the row with the fields that write gave empty, or, sent with a `ver`, failed with `internal`; and the first later write that gave every field was taken for the creation and could not be undone. If a row was emptied this way, undo that undo (`revert: { undo: <its seq> }`): its values come back. A row inserted after such a constant was added, whose insertion was then deleted while a later write that did not give that field stayed, could be read but refused every write with `not_found` until the deletion was carried out; it takes writes at once now. For a deletion confirmed before the upgrade and still pending, that is so once it is carried out or cancelled.
