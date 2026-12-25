---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
---

`history` in `changes` mode no longer fails with `internal` on an event or timeless table where a row stops having a record at an operation other than a deletion's confirmation: a deletion cancelled while another one still takes the row away, or a revoke undone on a row whose required field was deleted. Such an entry gives `"*"` with `before` only, with the write's own intent where a write did it. Where a deletion puts a revoke in effect again on a row another deletion had taken away, the entry gives `"*": {"after": false}`; it said that the row existed before. Over MCP and in `saveslot history changes` these read "removed by a deletion from here on", "no longer recorded" and "recorded as revoked from here on".
