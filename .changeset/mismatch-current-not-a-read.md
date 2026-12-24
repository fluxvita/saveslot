---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
---

A `resolve` refused with `confirmation_mismatch` no longer counts the item it gives (`current`) as read. A resend without `item_ver` used to take that new version and could carry out a decision made on the old content; it is now refused again, until the caller passes the `item_ver` the refusal gave or looks at the item again. The same holds after a backup restore. A resend of a decision that was carried out is still answered with its first result. The read is still in the read record, but a later write by the same caller on the item's target refreshes the item rather than superseding it. The MCP refusal text says that resending the same call changes nothing until it carries the new `item_ver`.
