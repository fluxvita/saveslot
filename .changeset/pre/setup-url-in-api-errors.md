---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-daemon": patch
---

Server mode: with `SAVESLOT_SETUP_URL` set, the HTTP API's 401 and its 404 for a request to no route under `/v1/` end their `message` with "; to connect an agent, read <setup page>", so an agent that reached the API by guessing its paths finds the steps. Code and reason are unchanged; `/mcp` is unchanged.
