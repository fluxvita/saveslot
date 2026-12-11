---
"@fluxvita/saveslot-connector-core": minor
---

A subscription no longer takes away a row the user corrected when the source deletes the record. A sync after the correction answers with a version that already has the correction in it, and so does a subscription made again into the same table, from its first write; the deletion used to be revoked at that version, so the service saw nothing to ask the user about. Now connector-core reads the row's history before revoking it: if anyone but a sync (the subscription, or an earlier one of the account's) changed the row, it revokes at the version just before the first such change, and the revoke waits for the user as documented. A subscription made by an earlier build, with no connection recorded, revokes as before.

A record the source deletes and makes again under the same key before the next sync (in one write, or while the service cannot be reached) no longer leaves the deleted record's values in the slot's row. The sync revokes the deleted record's row, as it does when a sync runs in between, instead of writing the new record over it.

`migrate()` moves the database to layout version 7, which records when each record was made and the service connections the account's subscriptions wrote with (kept after a subscription is gone, removed with the account); it rewrites no record. This is one way: after it, the `migrate()` of a 0.3 build refuses the database, so going back to 0.3 means putting back a backup taken before the upgrade. Stop every process of an earlier build before the upgrade: unlike layout version 4, nothing makes them fail after it, so one left running keeps writing and syncing without what layout version 7 records, and the records and deletions it handles go back to the earlier behaviour.
