---
"@fluxvita/saveslot-kernel": minor
---

A privacy deletion refused because it would put awaiting revokes into effect on a table that may be referred to (`revoke_awaiting_now_effective`) now names every such item of the row in the error's `details.items`, so that they can all be confirmed before deleting again, rather than found one refusal at a time. `details.item` still names the first of them, as before. The deletion still records nothing.
