---
"@fluxvita/saveslot-connector-core": patch
---

A deletion whose row's history the service will not give (`not_found`, `invalid_argument`) no longer holds back the whole batch and the subscription at that record. The record is set aside with the service's reason, as a record the slot refuses is, and the other records of the batch go on; it is not revoked at the version the last sync wrote, which could take a corrected row away. A service that cannot be reached, or refuses the connection, still stops the sync, which is tried again.
