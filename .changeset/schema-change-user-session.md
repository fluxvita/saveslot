---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
---

**A slot's policy can leave destructive schema changes and table drops to the user in person.** A user session sets `user_session_only: [{"type": "schema_change", "decision": "confirm"}]` with `policy.set` (`saveslot policy set <slot> --schema-changes user-confirms`). From then on, only a user session confirms a destructive schema change or a table drop awaiting confirmation in that slot (one that drops a table of any kind, base, derived or linked, or has a `destructive` change: dropping a field, changing a type), whoever proposed it; one that only adds stays a connection's to confirm: a connection's `confirm` is `insufficient_scope` (`required_scope: "user_session"`), and `reject` stays open to anyone. Items already open are governed too. The draft receipt and the item's detail list `confirm` in `user_session_only` and, in server mode, give the confirmation page's address, which now lists the changes; the MCP text hands the user the address or the command. It holds only as far as the agent cannot reach a user-session credential: an agent with a shell where the user is logged in (the command line in local mode, or after `saveslot login` in server mode), or in a logged-in browser, can confirm as the user.

Such a policy is `slot.policy_set` at `v` = 4, in event format version 3; an export holding one says `event_format` 3, which 0.4 does not import. The default `[]` changes nothing.
