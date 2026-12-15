---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-client": minor
"@fluxvita/saveslot-cli": patch
---

`GET /v1/deletions/{id}` answers a `deletion` item only: the ID of an item of another type is `not_found`, and that item is not recorded as read, so its version does not answer a later `item_ver` fallback. The client gains `deletion({ id })`, and `saveslot deletion status` asks by it.
