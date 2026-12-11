---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": patch
---

An import of a file exported by default while a deletion was in its grace period (the deletion's content written as placeholders) is still refused in this version, as `import_rejected` with `replay_failed`, but now says why and what to do: `kind` is `pending_deletion_placeholder`, `seq` the deletion's confirmation, and the message says to export again once the deletion has been carried out, or to export with the pending content (`include_pending_deletion`, the CLI's `--include-pending-deletion`); the service passes that message on, over HTTP and to `saveslot import`, where before it gave only "the import was refused". Adding the tombstones for placeholders on import comes in a later version. A file exported after the deletion was cancelled imports as usual.
