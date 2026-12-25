---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-contract": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Where a privacy deletion's preview, receipt or item, or a source pending deletion, says until when it can be cancelled, it now says what takes that away before then: a write to a row the deletion changes. The command line and the MCP tools now also say it in the preview, before the user confirms. A cancellation refused for such a write says that the deletion is still pending, and when what it deletes is erased. To change your mind, cancel first, then write.
