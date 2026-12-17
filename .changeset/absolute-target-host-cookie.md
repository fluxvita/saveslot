---
"@fluxvita/saveslot-server": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot-daemon": patch
"@fluxvita/saveslot": patch
---

A request whose target is in absolute form (`GET https://host/… HTTP/1.1`) is now routed by the host in its target, which takes precedence over `Host`, as RFC 9112 requires. Before, it was routed by `Host`, so the target and `Host` could name two different origins. The host in the target is compared as written, as `Host` is. A target with a scheme other than `http` or `https`, with user information, with an empty host, or that is not a valid URL is refused with 400, as is a target of no form the service takes; a path that begins `//` is a path, not found, never read as a host. This holds in server mode and on the local viewer's listener.

On HTTPS, the sign-in cookie of local accounts is now `__Host-saveslot_login`, as the spec already said, so a sibling host under the same domain cannot plant or shadow it. A browser signed in before the upgrade signs in once more: the old name is no longer read, and the next login or logout clears it; a logout from such a browser still ends its login. Logins from the command line are not affected.
