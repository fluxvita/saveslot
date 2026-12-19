---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot": patch
---

`history_changes` over MCP no longer writes the two ends of a stretch an executed deletion erased as "revoked" and "restored". The entry where the stretch starts says the records after it were deleted and cannot be read; the entry where it ends says the deleted stretch ends there, followed by the values after it. A result whose range meets such a stretch ends with a line saying part of the range was deleted and its changes cannot be read, and no longer says "No changes." when nothing is listed.
