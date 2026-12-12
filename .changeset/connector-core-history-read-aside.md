---
"@fluxvita/saveslot-connector-core": patch
---

A deletion whose row's history the service will not give because of the row (`not_found` or `invalid_argument` naming the row) no longer holds back the whole batch and the subscription at that record. The record is set aside with the service's reason, as a record the slot refuses is, and the other records of the batch go on; it is not revoked at the version the last sync wrote, which could take a corrected row away. Such a record is not tried again. Any other refusal of the read, a service that cannot be reached, or a refused connection still stops the sync, which is tried again.
