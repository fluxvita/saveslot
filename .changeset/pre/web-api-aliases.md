---
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-service": minor
---

**Hosts that serve only the token API, for a same-origin proxy in front of the service.** A hosted deployment can put its own front end on another host name and forward a same-origin path there to the service, which saves a CORS preflight on each request that carries `Authorization`. `SAVESLOT_API_ALIASES` lists such hosts: DNS host names separated by commas, each optionally with `:port`. Whether the web viewer is on or off, a request whose `Host` is one of them is served only on `/v1/…`, `/oauth/token` and `/oauth/revoke`, and gets 421 on every page, `/mcp` and `/web/…`; `/health` and `/ready` answer as on any host. An entry that is not a DNS host name (a wildcard or an IP address included), that repeats, or that has the host name of `SAVESLOT_PUBLIC_URL` or, with the viewer on, of `SAVESLOT_WEB_ORIGIN` stops the server at start. With the viewer off, hosts other than the aliases are still not looked at. The aliases are part of the configuration fingerprint every process of a deployment shares.
