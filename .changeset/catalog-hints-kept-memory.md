---
"@fluxvita/saveslot-kernel": patch
---

The catalog list's kept hints are bounded by an estimate of their memory as well as by entries, and each tenant of a server process is held to a share of it: past its share, a tenant drops its own least recently used tables, not another tenant's. Values over 40 characters, never shown or matched, are no longer kept.
