---
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-daemon": minor
---

Each tenant's database gains an application-layer schema, `saveslot_app`, made when the tenant is opened, with a format of its own. Artifacts will be kept there. Restricted SQL cannot reach it. In server mode a second layer keeps it apart: a role, `SAVESLOT_APP_ROLE` (`saveslot_app` by default), owns the schema, and saveslot's role takes its privileges only within a transaction that uses the schema. saveslot makes the role when its own role has `CREATEROLE`; otherwise a deployer makes it and grants it (see the self-hosting guide). Without it, the first layer alone holds. The service log records which layer each tenant's schema was made with (`app_storage_layer`). `SAVESLOT_APP_ROLE` is one of the settings every process shares.
