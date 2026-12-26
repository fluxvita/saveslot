---
"@fluxvita/saveslot-ui": patch
"@fluxvita/saveslot": patch
---

The data marks under an Artifact's block now open the pending items behind them. In the web viewer, each item ID in the line is a button to that item's page; before, it was text only. `ArtifactView` and `ArtifactBlocks` have a new optional event for it, `onOpenPendingItem`, with the item's ID; a host that does not take it sees the IDs as text, as before.
