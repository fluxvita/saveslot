---
"@fluxvita/saveslot-contract": minor
"@fluxvita/saveslot": minor
---

In server mode a user can give their SaveSlot and themselves a name: `tenants.rename` (`PATCH /v1/tenant`, `{name?, user_name?}`; `null` clears one), and `tenants.list` (`GET /v1/tenants`) gives them back. Both take a user session, not a connection. Where a read or an administrative operation names the user (`Actor.name`), it now gives the name they filled in, for old records too, and still the ID when there is none. Whoever can see the record sees the name, connections included. A write's receipt goes on giving the ID.

The server has the page on which another account accepts an invitation (`/invite`). Nothing can be shared by it yet: no operation sends an invitation in this version.

The first start of this version upgrades the control database to format 7, and an earlier version no longer opens it. Back it up first if you may go back.
