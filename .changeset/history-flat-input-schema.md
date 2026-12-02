---
"@fluxvita/saveslot-server": patch
---

MCP: `saveslot_history` advertises a flat input schema, with no `oneOf` by `mode` at its top level. A host that clamps a call's arguments to the schema read each mode's branch as closed and removed every argument but `mode`, so every call failed before it reached the server. Which parameters go with which mode is still said in their descriptions, and the server still refuses a wrong pairing with `invalid_argument` (`missing` or `mode_mismatch`).
