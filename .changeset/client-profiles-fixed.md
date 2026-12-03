---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot": minor
---

A deployment can serve some apps a fixed MCP profile. A new setting, `SAVESLOT_CLIENT_PROFILES`, names a JSON file that matches apps by their client ID document's address or by the hosts their sign-in returns to. A connection authorized by a matching app keeps that profile for as long as the authorization lasts. On the `fixed` profile, the server's instructions are the same text for every account, with no slot names, and the tools' input schemas avoid keywords that some function-calling APIs refuse, such as `additionalProperties`, `prefixItems` and type lists. Other apps see no change. The remote authorization tables move to format 5, and the server upgrades them when it starts.
