---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-service": patch
"@fluxvita/saveslot": patch
---

A write that changes a row and, in the same request, rests on it as a premise without giving its `ver` is recognized when it is sent again without an `idempotency_key`: its first receipt is given, and nothing is written a second time. Before, the version the write itself had made was taken for a change of the premise, and every row the request inserted was inserted again. A premise another write changed since, and the caller has read, still makes the same request a new one. While processes of this version and of an earlier one serve the same tenant, a write with a premise without a `ver` recorded by the newer is not recognized by the older: sent again to it within the 10 minutes, it is written twice; an `idempotency_key` avoids it.
