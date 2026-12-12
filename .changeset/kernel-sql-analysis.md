---
"@fluxvita/saveslot-kernel": minor
---

Two internal operations for the service, neither of them a contract operation: `analyzeSql` gives the table and field IDs a restricted statement resolves to, checked and bound as `sql` does, without running it or recording a read; `lastExecutedDeletion` gives the position of a slot's latest executed deletion. Nothing calls them yet.
