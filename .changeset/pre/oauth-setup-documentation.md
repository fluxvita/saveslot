---
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-server": minor
---

Server mode: a new optional setting, `SAVESLOT_SETUP_URL`, names the page that shows how to connect an agent to the deployment. When it is set, the OAuth metadata gives it as `resource_documentation` and `service_documentation`, so an agent that only has the MCP address can find the steps.
