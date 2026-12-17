---
"@fluxvita/saveslot-server": minor
"@fluxvita/saveslot-service": minor
"@fluxvita/saveslot-artifact": patch
---

The Artifact operations are served over HTTP: `GET /v1/artifacts/catalog`, `GET /v1/artifacts`, `GET /v1/artifacts/{id}`, `POST /v1/artifacts/{id}/evaluate` (an `If-None-Match` with nothing changed answers 200 with `not_modified`; it takes one strong entity-tag, quoted as RFC 9110 writes it or not, and refuses a weak one, a list or `*`), `GET /v1/artifacts/{id}/health`, `POST /v1/artifacts`, `PATCH /v1/artifacts/{id}`, `POST /v1/artifacts/{id}/restore` and `DELETE /v1/artifacts/{id}`. A Spec sent in a request body is stored exactly as written. `GET /v1/artifacts/{id}` with `evaluate=true` takes the Artifact's parameters in its query string as `p.<name>` (a choice's value, a preset's name, or `<from>..<to>`), checked and refused as `artifact.evaluate`'s request body would be, a name the Spec does not declare before any value. A choice's value is now compared with the options in NFC, in every evaluation. Connections are still not issued `saveslot.artifact`.
