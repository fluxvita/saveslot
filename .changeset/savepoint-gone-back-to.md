---
"@fluxvita/saveslot-kernel": patch
"@fluxvita/saveslot-store-pglite": patch
"@fluxvita/saveslot-store-postgres": patch
"@fluxvita/saveslot-service": patch
---

A transaction in which a statement failed, and which then went back to a savepoint set before it, can commit. The stores refused it with `transaction_failed`, though the database had taken it on again. In server mode, users' databases first opened at the same moment could each try to make the application layer's role: those that came second did without the role until they were opened again. Now they use the one just made.
