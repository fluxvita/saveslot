---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot": minor
---

The log can record members: people other than the owner who can enter a tenant. No command and no page makes one yet. For a host of the kernel, `registerMember`, `renameMember`, `changeMember`, `revokeMember` and `revokeOnAccountDeletion` are new, and a member with `saveslot.connect` can issue connections, which are revoked with it.

- The name of a connection is now unique among the connections and members of a tenant together.
- `Actor.kind` can be `member`. A client that lists every kind has to take it.
- A connection a member issued carries `member` in `connections.list`.
- The storage format 9 that comes with this release now also holds who issued each connection. A store made by an unreleased build of `main` at format 9 is not upgraded: make it again.
- An export with a member's events has `event_format` 5, which 0.6 refuses, saying that a newer version wrote it.
