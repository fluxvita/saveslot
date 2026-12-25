---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot": patch
---

A deletion that clears a conflict while several of its candidates, from different writes, stay high-impact now opens an awaiting-confirmation item for each of those writes, each with its own proposal, and its preview and receipt list each of them under `now_awaiting`. Before, it opened one item, for the earliest write only, and the later writes were awaiting confirmation with no item and were not listed. Logs written before this change keep that shape: such a deletion can be cancelled during its grace period; after it is carried out, the writes left without an item never take effect, so what is read does not change.
