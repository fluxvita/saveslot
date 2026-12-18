---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`pending_list` no longer tells a connection to decide with decisions it lacks the scope for: it says which scope the item needs. `pending_show` gives more of the item: the stretches a state table's item is about, each candidate's version and why it is one, the item a restored candidate came from, and an undo that takes later writes with it; locally, it hands over a command for each decision only the user may take, not the first alone. `saveslot pending show` writes a schema change's changes and impact as text, as `saveslot slot change` does, instead of as JSON.
