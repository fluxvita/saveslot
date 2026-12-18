---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

A write receipt no longer misstates how the write and its items stand. A receipt shortened to fit said "not in effect" even when the write was awaiting confirmation; it now says "awaiting confirmation" when an item awaits, and otherwise "not all of it in effect". A repeated request's receipt now says when one of its items has been resolved or superseded since, without telling the agent to resolve it (the CLI too). Confirming a schema change whose migration is still building or has failed no longer reads "the draft is rejected": it says it is migrating, or that the migration failed and the old version stays current. A revoke that became a conflict now points to `pending_show` for the values in effect.
