---
"@fluxvita/saveslot-kernel": minor
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": minor
---

The preview and the receipt of a deletion say when a row comes back. A deletion can take a revoke with an interval out of effect, when the interval's dates came only from what is deleted; the row is then there again. Until now it was listed as kept, with some fields going back to an earlier value. Its result now has `absent_before: true`, and the command line, the MCP text and the web page say that it did not exist before the deletion and does after it.
