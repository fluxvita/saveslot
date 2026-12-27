---
"@fluxvita/saveslot-contract-core": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": patch
---

This version reads writes made on the page of an Artifact, which a later version will record; it writes none. A source's `kind` can be `page_action`: the request of such a write, one for the values the user gave (level `user_stated`) and one for those the page preset (`agent_inferred`). It is listed, searched, read and deleted as an `api_call` is, and cannot be given or referred to as evidence. More kinds may follow: a client shows one it does not know as it is. A field whose value came from a `page_action` has a `level` with `literal: "na"`; until now a `level` came only with `literal: "hit"`.

The event format version is 5 and the tenant storage format 9: a store is upgraded in place when this version first opens it, and 0.6 then refuses to open it, so going back means putting back the backup made before the upgrade.
