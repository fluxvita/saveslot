---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

A whole slot can be deleted with everything recorded of it. `saveslot slot delete <slot>` shows what goes and asks for the slot's name; the deletion can be cancelled within its grace period (`saveslot deletion cancel`), or carried out at once with `--now`; `saveslot deletion list` and `saveslot deletion status` show whole-slot deletions, and `saveslot status` and `saveslot doctor` show deletions overdue for physical erasure. Over HTTP: `deletion_preview` with `kind: "slot"`, for any caller with `saveslot.delete`; and, for user sessions only, `delete` of its handle (with `immediate`), `slots.cancel_deletion`, `slots.list_deletions`, `slots.deletion_status` and `deletions.overdue`. Over MCP, `deletion_preview` takes `slot_id` to preview a whole slot's deletion; only the user confirms it. The deletion register keeps whole-slot entries, a restore makes such deletions up in the log, and an import takes them. Tenants write whole-slot deletions only at storage format 8.

Read records written before 0.6.0 of a `pending` list or of `sources`, when a whole slot is deleted, stay, with the parts of that slot taken out: they hold no content of the slot; `task` is a label the caller gave itself and stays as it was. A restricted SQL read that also read other slots keeps its structural fingerprint as it was: it still holds the opaque IDs of the deleted slot and its tables, no names and no content (07-scope-v1 §7).

An export that holds a whole slot's deletion, whether pending, cancelled or carried out, says event format 4 in its manifest, so 0.4 and 0.5 refuse to import it, as written by a newer version, and the home it was to go into stays empty.

A connection's slot range changed while one of its slots is being deleted takes that slot out for good: it no longer comes back when the deletion is cancelled. `saveslot connection slots` with a list of slots sends it also when it is the range as listed.
