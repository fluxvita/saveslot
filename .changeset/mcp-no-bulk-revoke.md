---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Over MCP, the server's instructions for a connection that can write now say to revoke only records the user names one by one, after they confirm the list (a list of everything in a table is not the user naming entries), and not to carry out a request to remove everything, or many records at once, with `saveslot_write`: the agent says there is no bulk delete and offers to revoke the entries the user names. The host instruction text from `saveslot snippet` gains the matching line.
