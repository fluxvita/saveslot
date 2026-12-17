---
"@fluxvita/saveslot-cli": minor
"@fluxvita/saveslot-client": minor
---

`saveslot open [<path>] [--print]` opens the web viewer in the browser: the address comes from the service (`POST /v1/web/open`, which the client now has as `web.open`), in local mode with a one-time code. The browser is opened with the system's opener, the address one argument of it and no shell in between (`rundll32 url.dll,FileProtocolHandler` on Windows); the address, which carries the code, is then not written. `--print` only writes it, for a machine others use. The command is the user session's only: with `SAVESLOT_TOKEN` set it is refused (exit code 6). The path is percent-encoded where a URL path cannot hold a character as it is, and must start with `/` and not `//`; an address from the service that is not `http` or `https` is not opened. With the viewer turned off, exit code 4.
