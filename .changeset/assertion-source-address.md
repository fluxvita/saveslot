---
"@fluxvita/saveslot-service": patch
---

An identity assertion of the external login may carry `source_address`: the source address of the browser the platform signed it for, so that the platform's server can exchange a session assertion at the token endpoint in the browser's place. When it is there, new users are counted by it instead of by the request's source (by the same rules: an IPv6 address by its /64 and its /48); nothing else reads it. Its value must be a single IPv4 or IPv6 address, with no port, zone, range, brackets or surrounding space, or the whole assertion is refused. An assertion without it is counted by the request's source, as before.
