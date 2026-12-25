---
"@fluxvita/saveslot-connector-ts": patch
---

`write` decides how to count by the records it sent: a part of inserts (a table without a source key) counts every record as `created`, also when the service's answer carries a summary of writes by source key, which counts none of them. The service sends no such summary for inserts today, so no count changes now. The README describes both modes of the service: the local unix socket, and server mode over HTTPS, with credentials limited to one slot (`--slots`).
