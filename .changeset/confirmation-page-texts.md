---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": minor
---

R8 of the rules an agent is given now says to hand the user the command, or on a server an item's `confirm_url`; the user's voice says the same. The MCP text of an item only the user in person may confirm follows 05-surfaces: a write receipt says that the user confirms it themselves, whose values it would remove, that a confirm by the agent is refused and is not done with the user session, and that the agent can reject it, the other writer's values then staying; it hands the user the confirmation page's address in server mode and the command locally. The item's detail says the same next to the decisions only the user may take. A decision refused because only the user may take it names the item, gives the page's address (server mode) or the command (local mode), and what the connection can still do, and does not suggest retrying. `confirmation_mismatch`'s `current` carries `confirm_url` where the detail would. An address that cannot be issued no longer fails the call: the detail or receipt is given without it, and the service log records `confirm_url_failed`.
