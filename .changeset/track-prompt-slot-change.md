---
"@fluxvita/saveslot-server": patch
---

The `track` prompt adds a table to a slot that records exactly that domain with `slot_change` before it thinks of a new slot, and looks for an official guide with `skill_read` before creating one with `slot_create`. A connection that sees only some slots is told it can still add a table to one of them; only creating a slot needs every slot.
