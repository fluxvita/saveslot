---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

A request whose target is in absolute form (`GET https://host/… HTTP/1.1`) is now routed by the host in its target, which takes precedence over `Host`, as RFC 9112 requires. Before, it was routed by `Host`, so the target and `Host` could name two different origins. A target with a scheme other than `http` or `https`, or with user information, is refused with 400. This holds in server mode and on the local viewer's listener.

On HTTPS, the sign-in cookie of local accounts is now `__Host-saveslot_login`, as the spec already said, so a sibling host under the same domain cannot plant or shadow it. A browser signed in before the upgrade signs in once more: the old name is no longer read, and the next login or logout clears it. Logins from the command line are not affected.
