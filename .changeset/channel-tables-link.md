---
"@fluxvita/saveslot-server": patch
---

`channel_tables` writes each table's `link` ready made, as a draft's linked table copies it (`link {"provider": "channels", "target": "…"}`), in place of the target alone, so an agent adding a linked table no longer has to guess the provider's name. The refusals for the provider of linked tables say what is going on: none configured, or one too old for the call, says that trying again does not help and that it is for whoever runs the saveslot; one that cannot be reached says when to try again. Before, all three read "saveslot is not ready; try again shortly".
