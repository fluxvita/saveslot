---
"@fluxvita/saveslot-connector-core": patch
---

A field named after a member every object inherits (`constructor`, `toString`, `valueOf`, `hasOwnProperty`) is read as any other field. Before, such a field with no value was taken to have one, the inherited function. A record a connector's write made was kept without it when it was required; a subscription that takes such a field into a new table was refused by the service (`description_missing`) when the host gave labels for other fields; and a record with none of the fields a subscription takes was sent as a write that sets nothing, which the service refused, so the record counted in `skipped`. A record kept without a required field by an earlier version stays as it is until the connector reports it with that field.
