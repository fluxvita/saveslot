---
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-server": patch
---

Dynamic client registration no longer limits a client to five redirect URIs: as many as fit in the client ID (at most 2048 characters) are taken, so a host that registers six, such as the Gemini app, can connect. A refusal says which limit was passed and by how much, or which redirect URI was refused and why, and each refused registration is logged as `oauth.register_refused` with its reason and the client's name.
