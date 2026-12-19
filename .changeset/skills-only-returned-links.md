---
"@fluxvita/saveslot-skills": patch
---

The official skills no longer ask the agent for a record's or a Slot's `open` link, which the receipts of saveslot 0.5 in server mode do not carry. An agent gives a link only when a tool result includes one, such as a source's connection address or an Artifact's link, never builds a SaveSlot address itself, and otherwise names the Slot and table where the result is.
