---
"@fluxvita/saveslot": minor
---

Each server process may now use 10 database connections that `SAVESLOT_TENANT_CONNECTIONS` does not count, where it used 9: one more to the control database, for confirming an invitation. When you run several processes close to PostgreSQL's `max_connections`, check the budget in the self-hosting guide before upgrading.
