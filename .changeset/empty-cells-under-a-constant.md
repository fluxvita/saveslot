---
"@fluxvita/saveslot-kernel": patch
---

A log replayed from empty now gives the same version table as the live storage in one more case: a schema switch made on 0.6.0 beside a pending deletion had filled a constant in, and a later deletion on the same row changed nothing of it. The values read were the same before.
