---
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

The receipt of a deletion or a cancellation, asked for again, no longer says something else than the first time. A row whose version is no longer known after another deletion was carried out is marked `ver_unknown`, instead of carrying another version or reading as gone; how many writes took effect is not lowered by a later deletion; and what is no longer known is left out, with `deleted_content` in `omitted`. The command line and MCP say that a repeated receipt does not give it, where they wrote "(none)" or "does not exist after the cancellation".
