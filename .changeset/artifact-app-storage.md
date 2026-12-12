---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
"@fluxvita/saveslot-kernel": patch
---

Each tenant's database gains an application-layer schema, `saveslot_app`, made when the tenant is opened, with a format of its own. Artifacts will be kept there. Restricted SQL cannot reach it, and runs only as saveslot's own role. In server mode a second layer keeps it apart: a role, `SAVESLOT_APP_ROLE` (`saveslot_app` by default), owns the schema, and saveslot's role takes its privileges only within a transaction that uses the schema. saveslot makes the role when its own role has `CREATEROLE`; otherwise a deployer makes it and grants it (see the self-hosting guide). The layer is judged by what saveslot's role can actually do, when the schema is made and at each opening: a superuser, a member of `pg_read_all_data` or `pg_write_all_data`, or a role that inherits the role's privileges gets the first layer alone. The service log records which layer each tenant's schema has (`app_storage_layer`). A tenant whose application-layer storage cannot be opened, as when the role was dropped, still serves everything else; only what uses that storage answers `unavailable`, and the log says why (`app_storage_unavailable`). `SAVESLOT_APP_ROLE` is one of the settings every process shares.
