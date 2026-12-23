---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot": minor
---

The contract types now describe deleting a whole slot: `deletion_preview` takes `{ kind: "slot", slot_id }` and answers a `SlotDeletionPreviewResult`, `delete` takes `immediate` and answers a `SlotDeleteResult`, and `preview_outdated` carries the new preview typed by its kind. A replayed whole-slot receipt gives what the log records and lists the rest in `omitted`. The error code `migration_in_progress` is new.
