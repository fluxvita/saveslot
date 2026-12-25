---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

The web viewer's layout editor now sends only a JSON Patch, never the whole Spec. An edit that would need more than 50 operations is not saved: the editor says so and asks for the edit to be saved in parts. It writes only the members it knows and moves blocks with `move`, so keys a newer version saved on a block or on the Spec are kept. It edits only when the viewer and the service are the same minor version; otherwise it is read-only and says which two versions differ. To tell, `WebSession` (`GET /web/session`, `POST /web/session`) now gives the service's `version`, the same as `/ready` gives.
