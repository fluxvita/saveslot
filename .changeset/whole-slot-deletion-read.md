---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
---

The event format reads a whole slot's deletion. `deletion.confirmed` and `deletion.executed` have a second form, at `v` = 2: `target.kind` `slot` (a new value of the deletion kinds) with `target.upto`, no sources and no positions, and the metadata blocks `max_ids` and `deletions` on the confirmation, `confirmed`, `max_ids` and `deletions/<k>` (with the new state values `executed` and `cancelled`) on the tombstone. `deletionEventVersion` and `wholeSlotTarget` tell the form. A per-source deletion's events keep `v` = 1 and their bytes.

Applied, the confirmation freezes the slot (`slots.frozen_by`): from then on it is no slot to reads, writes, the catalog and connection ranges, its name stays taken, and its data blocks read as pending (metadata blocks through `readMetaBlocks`). The cancellation unfreezes it. The tombstone clears the slot's data blocks (`clearSlotBlocks`), drops every version's physical tables, takes everything of the slot out of the materialized state, and leaves the deletions' rows (`deletions.slot_id`, `closed_by`), the slot ID as used and the numbers it used as a floor for new table and rule numbers (`deleted_slot_ids`). A replay given the wholly deleted slots (`wholeSlotTombstones`, `ApplyOptions.deletedSlots`) checks their events on the chain and applies only their tombstones; `log.reconcile` does so, and `log.verify` accepts the blocks such a tombstone cleared. No operation writes these events yet.

A whole slot's deletion gives no `deletion` item, so `DeletionDetail.kind` stays the kinds a per-source deletion has (`slot` excluded). A connection's range may keep naming a wholly deleted slot: changing the range, and replaying it, accept that ID. A cancellation or tombstone whose header names another slot than its deletion's stops apply. `log.reconcile` stops with an error, to be run again, when a slot is wholly deleted while it runs.
