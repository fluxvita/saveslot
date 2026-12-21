---
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

`saveslot history changes` no longer writes the two ends of a stretch an executed deletion erased as "revoked" and "restored", nor says "no changes" over such a stretch. As over MCP, the entry where the stretch starts says the records after it were deleted and cannot be read, the entry where it ends says the deleted stretch ends there, and a result whose range meets such a stretch ends with a line saying part of the range was deleted and its changes cannot be read.
