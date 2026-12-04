---
"@fluxvita/saveslot-connector-core": minor
---

First release of connector-core, on a version line of its own, apart from the saveslot packages. A host server creates it with `createConnectorCore` over its own database (a `pg` pool or PGlite) and mounts `handle` where connectors reach it: connectors written with the connector SDK report into it as they would into the service, per account and source, sealed at rest. The host lists what a person's sources have (`sources`), shows a table's records, read-only and paged (`records`), and subscribes a slot to the tables and fields the person chooses (`subscribe`): those go into a table of the slot, by source key, and follow every change of the source, a deletion revoking its row. A record the slot refuses is set aside where the host sees it (`skipped`); the others go on. Tables and fields come with the names the connector gave them in people's languages (`labels`), and `displayName` picks the one to show.
