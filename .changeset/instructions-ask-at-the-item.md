---
"@fluxvita/saveslot-server": patch
---

The server's MCP `instructions` now ask for the user's agreement before submitting only the slot changes that take effect at once (such as a new table). A change that waits as a `schema_change` item (such as a rename) is submitted when the user asks for it, and the user is asked at the item, before it is confirmed with `saveslot_resolve`. Before, a host could ask twice for a rename the user had just requested, or not submit it at all.
