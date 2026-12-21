---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot": patch
---

Over MCP, a schema draft's receipt that is still over the result budget once its changes and document are left out now leaves out the titles of the Artifacts the draft affects, keeping their IDs, and then the IDs past the first that fit. The receipt says how many are shown of how many and how to find the rest (`artifact_list`, then `artifact_get` on each; without the Artifact tools, how many boards to tell the user about), and `omitted` lists `affected_artifacts`. Before, these were never cut, so a draft affecting a few hundred Artifacts could give a receipt over the budget. Its warnings and derived changes are still given whole.
