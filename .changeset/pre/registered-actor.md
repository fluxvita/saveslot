---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot": minor
---

What is written to the log is written by a principal the tenant registered. Appending a new operation now checks its `actor`: a user or a connection the log never registered is refused with a `LogAppendError` that names the ID, and nothing is written. Writes through the service are not affected: it takes only registered principals already.

**Incompatible** for a program that writes through `@fluxvita/saveslot-kernel` directly with an ID it never registered. Its tenant still opens, reads, exports and imports as before. To write again:

- With a connection's ID (`ci_…`): call `issueConnection` once, as the tenant's active user, with that ID in `id`. What it wrote stays under the same ID.
- With a user's ID (`u_…`): only creating and importing a tenant register a user. There are three ways:
  - Write as the registered user.
  - Issue a connection and write with its ID. What was written stays under the old ID and counts as another's: where a slot's policy `undo_revoke_others` is `user_confirms`, undoing or revoking it needs the user's confirmation.
  - Export the tenant, and import it into an empty one as that user: the import registers the user, and the ID can write again. Every other user and connection still active is disabled by the import, and this version cannot enable them again.

An import and `log.reconcile` say which such IDs a log holds, in two new optional members of their results, `unregistered_actors` (each ID and its number of events, at most 100) and `unregistered_actors_total`; `saveslot import` prints how many. Where such a connection is named, in a receipt, an item or a history, it is now called a connection and not a user, and a slot it created has a creator in the list.
