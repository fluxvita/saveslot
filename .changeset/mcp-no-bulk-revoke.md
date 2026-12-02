---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-cli": patch
"@fluxvita/saveslot": patch
---

Over MCP, the server's instructions for a connection that can write now say to revoke only records the user names one by one, after they confirm the list, and not to carry out a request to remove everything, or many records at once, with `saveslot_write`: the agent says there is no bulk delete, offers to revoke the entries the user names, and points them to their account settings. The host instruction text from `saveslot snippet` gains the matching line. To keep `instructions` within 4,096 characters, the slot list in it is now cut at 1,100 characters instead of 1,500.
