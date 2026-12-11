---
"@fluxvita/saveslot-server": patch
---

Over MCP, a write refused because its version seen is before deletions that changed its row (`not_in_this_version` with `deletions`) now names those deletions, as HTTP does, says to read the row again and write with the `ver` read, and that cancelling one still in its grace period (`saveslot_resolve <id> cancel`, which needs `saveslot.delete`) brings back what it removed, only if the user asks. It said only that this is not in this version.
