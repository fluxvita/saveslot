---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot": minor
---

How a slot's schema document is written is now a built-in guide, `slot-document`, read on demand with `skill_read` (and `saveslot skill read slot-document`), instead of being given in `slot_create`'s `document` parameter to every agent before any work. `slot_create` says to read it first, `slot_change` points to it, and a schema document refused names it. The guide is released with the service itself: listed first among the skills, and no deployment hides it. With the default scopes the tool list is 300 tokens shorter.
