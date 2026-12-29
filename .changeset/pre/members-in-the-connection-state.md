---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot": minor
---

A restore of a backup no longer brings back a member revoked since, or the scopes and range it had: they are kept in the anchor store as a connection's are, and put back. `saveslot server restore` lists the members apart. A connection whose scopes in the anchor store are not the restored log's, which normal running cannot leave, now stops the restore before it begins.

- For a host with an anchor store of its own: `AnchorStore.putPrincipal(tenant, entry)` is now `putPrincipals(tenant, entries)`. All the entries are to be stored in one write or none of them: a member is revoked together with the connections it issued. An empty list writes nothing; a principal given twice, or an entry that is not valid, refuses the whole call.
- For a host that calls `restoreTenant`: `reapplied` has `members` too (`revoked`, `changed`), and `ConnectionStateError.connections` is now `principals`.
