---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": patch
---

An export taken by default while a privacy deletion is in its grace period (the deletion's content written as placeholders) now imports: right after the import's event, the import adds a tombstone for each deletion the file holds as placeholders (`deletion.executed`, trigger `import`, reason `import_placeholder`), so the deletion is carried out at the target and cannot be cancelled there. It was refused with `import_rejected` (`replay_failed`, `kind` `pending_deletion_placeholder`). The import's result counts these deletions in `pending_deletions.executed`, and `removed` counts only the blocks the file already had removed. A file holding placeholders of a deletion it later cancels (a later segment exported after the cancellation) is refused with `import_rejected` (`replay_failed`, `kind` `pending_deletion_placeholder`, `seq` the deletion's confirmation) before anything is replayed, unless another deletion that leaves a tombstone lists all of those blocks.
