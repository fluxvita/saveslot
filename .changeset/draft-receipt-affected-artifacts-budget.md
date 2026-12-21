---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot": minor
---

Over MCP, a schema draft's receipt that is still over the result budget once its changes and document are left out now leaves out the titles of the Artifacts the draft affects, keeping their IDs, and then the IDs past the first that fit. The receipt says how many are shown of how many and how to find the rest (`artifact_list`, then `artifact_get` on each; without the Artifact tools, how many boards to tell the user about), `omitted` lists `affected_artifacts`, and the receipt's new `artifacts_omitted` gives how many IDs were left out. Before, these were never cut, so a draft affecting a few hundred Artifacts could give a receipt over the budget. Its warnings and derived changes are still given whole.
