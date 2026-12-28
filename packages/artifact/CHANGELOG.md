# @fluxvita/saveslot-artifact

## 0.6.2

### Patch Changes

- 66d6885: A table cell of an Artifact is drawn in the color of its tone again: with `tone_column`, `good`, `warn` and `bad` only made the text bold. The block catalog and the JSON Schema of the table block now name the three values.
  
  The time at the head of an Artifact page reads "Queried …" instead of "Data as of …". It is when the queries ran; the data may have been written long before.
- @fluxvita/saveslot-contract-core@0.6.2

## 0.6.1

### Patch Changes

- Updated dependencies [dccbcf8]
  - @fluxvita/saveslot-contract-core@0.6.1

## 0.6.0

### Patch Changes

- Updated dependencies [4a6bd37]
- Updated dependencies [1398447]
- Updated dependencies [9c83dae]
- Updated dependencies [1390a00]
- Updated dependencies [2471c46]
- Updated dependencies [d528f56]
  - @fluxvita/saveslot-contract-core@0.6.0

## 0.6.0-rc.0

### Patch Changes

- Updated dependencies [4a6bd37]
- Updated dependencies [1398447]
- Updated dependencies [9c83dae]
- Updated dependencies [1390a00]
- Updated dependencies [2471c46]
- Updated dependencies [d528f56]
  - @fluxvita/saveslot-contract-core@0.6.0-rc.0

## 0.5.4

### Patch Changes

- @fluxvita/saveslot-contract-core@0.5.4

## 0.5.3

### Patch Changes

- @fluxvita/saveslot-contract-core@0.5.3

## 0.5.2

### Patch Changes

- @fluxvita/saveslot-contract-core@0.5.2

## 0.5.1

### Patch Changes

- @fluxvita/saveslot-contract-core@0.5.1

## 0.5.0

### Minor Changes

- 4e24988: Artifacts can be read and evaluated. The service answers `artifact.catalog`, `artifact.list`, `artifact.get` (with `evaluate` and `check`), `artifact.evaluate` and `artifact.health`; they need `saveslot.read`. An evaluation runs each query of the Spec once, as the caller, with the visible range narrowed to the Artifact's slot, at one instant; parameters are checked and their date ranges taken in the slot's time zone (`this_week`, `this_month` and `this_year` are the whole calendar period). A query that fails fails alone; queries not reached within the evaluation's budget are `skipped`; the response is cut at 4 MiB from the later queries. The budget is provisional: 3 seconds a query, 10 seconds an evaluation in server mode and 5 in local mode. Each result carries an `etag`: the owner's from the write position (nothing run when nothing changed), a connection's from the result; checks with `if_none_match` are at least 30 seconds apart. An `insight` shows when it was written, and to the owner whether the data moved since. A connection sees only the Artifacts of slots in its range and not removed, and what it cannot see is `not_found`. The contract gains the types of Artifact operations, their error and detail codes, and the Artifact warnings.
- 4e24988: A new package for the Artifact Spec: its structure, defined once; the block catalog, with each block's JSON Schema and a minimal example; and the checks a Spec passes before its queries run: the structure and the references, the JSON Patch subset that updates one, and the save-time warnings that need no query result.
- 4e24988: Server mode answers the web viewer's routes when it is turned on. `GET /oauth/web?code_challenge=…` on the service origin signs a browser in through the identity provider and sends the whole page back to the viewer origin with a one-time code in the fragment. `POST /web/session` redeems the code with its verifier for a web session, kept in the `__Host-saveslot-web` cookie (12 hours, `HttpOnly`, `Secure`, `SameSite=Strict`); a session the browser had is voided. `GET /web/session` gives the session with its CSRF token, an HMAC of the session token that is not stored. `POST /web/logout` ends the login the session came from. The rest of `/web/…` runs the `/v1` route of the same path with a web session as the credential, for the operations a web session may call: the Artifact operations except `artifact.create`. Every non-GET request must come from the viewer origin and carry the CSRF token; an operation outside the set is `insufficient_scope` (`user_session`) before its idempotency record is looked up; a 401 names the login address and has no OAuth challenge. A web session's `artifact.update` or `artifact.restore` that changes the query part is `invalid_argument` (`queries_need_agent`). `artifact.get`'s revisions say whether each has the current revision's query part (`queries_same`). A web session authenticates as its user's user session does.
  
  The identity provider interface has a new method, `endLoginById(user, login, now)`, which ends a login by its ID as `endLogin` ends a browser's; both built-in providers have it. `inLogin` now gives the login's name to show as well as its platform session ID, and web sessions record that name (in the web viewer's tables, format 1).

### Patch Changes

- c5016f0: The block catalog (`artifact_blocks`, `catalog()`) renames the single `overview` pattern to `daily_overview` and adds four more page patterns—`trend_review`, `goal_progress`, `record_list` and `timeline`—each with its name, one-line summary and block list.
- 4e24988: The Artifact operations are served over HTTP: `GET /v1/artifacts/catalog`, `GET /v1/artifacts`, `GET /v1/artifacts/{id}`, `POST /v1/artifacts/{id}/evaluate` (an `If-None-Match` with nothing changed answers 200 with `not_modified`; it takes one strong entity-tag, quoted as RFC 9110 writes it or not, and refuses a weak one, a list or `*`), `GET /v1/artifacts/{id}/health`, `POST /v1/artifacts`, `PATCH /v1/artifacts/{id}`, `POST /v1/artifacts/{id}/restore` and `DELETE /v1/artifacts/{id}`. A Spec sent in a request body is stored exactly as written. `GET /v1/artifacts/{id}` with `evaluate=true` takes the Artifact's parameters in its query string as `p.<name>` (a choice's value, a preset's name, or `<from>..<to>`), checked and refused as `artifact.evaluate`'s request body would be, a name the Spec does not declare before any value. A choice's value is now compared with the options in NFC, in every evaluation. Connections are still not issued `saveslot.artifact`.
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [9116fe3]
- Updated dependencies [4e24988]
- Updated dependencies [44ac473]
- Updated dependencies [4e24988]
  - @fluxvita/saveslot-contract-core@0.5.0

## 0.5.0-rc.2

### Patch Changes

- @fluxvita/saveslot-contract-core@0.5.0-rc.2

## 0.5.0-rc.1

### Patch Changes

- @fluxvita/saveslot-contract-core@0.5.0-rc.1

## 0.5.0-rc.0

### Minor Changes

- 4e24988: Artifacts can be read and evaluated. The service answers `artifact.catalog`, `artifact.list`, `artifact.get` (with `evaluate` and `check`), `artifact.evaluate` and `artifact.health`; they need `saveslot.read`. An evaluation runs each query of the Spec once, as the caller, with the visible range narrowed to the Artifact's slot, at one instant; parameters are checked and their date ranges taken in the slot's time zone (`this_week`, `this_month` and `this_year` are the whole calendar period). A query that fails fails alone; queries not reached within the evaluation's budget are `skipped`; the response is cut at 4 MiB from the later queries. The budget is provisional: 3 seconds a query, 10 seconds an evaluation in server mode and 5 in local mode. Each result carries an `etag`: the owner's from the write position (nothing run when nothing changed), a connection's from the result; checks with `if_none_match` are at least 30 seconds apart. An `insight` shows when it was written, and to the owner whether the data moved since. A connection sees only the Artifacts of slots in its range and not removed, and what it cannot see is `not_found`. The contract gains the types of Artifact operations, their error and detail codes, and the Artifact warnings.
- 4e24988: A new package for the Artifact Spec: its structure, defined once; the block catalog, with each block's JSON Schema and a minimal example; and the checks a Spec passes before its queries run: the structure and the references, the JSON Patch subset that updates one, and the save-time warnings that need no query result.
- 4e24988: Server mode answers the web viewer's routes when it is turned on. `GET /oauth/web?code_challenge=…` on the service origin signs a browser in through the identity provider and sends the whole page back to the viewer origin with a one-time code in the fragment. `POST /web/session` redeems the code with its verifier for a web session, kept in the `__Host-saveslot-web` cookie (12 hours, `HttpOnly`, `Secure`, `SameSite=Strict`); a session the browser had is voided. `GET /web/session` gives the session with its CSRF token, an HMAC of the session token that is not stored. `POST /web/logout` ends the login the session came from. The rest of `/web/…` runs the `/v1` route of the same path with a web session as the credential, for the operations a web session may call: the Artifact operations except `artifact.create`. Every non-GET request must come from the viewer origin and carry the CSRF token; an operation outside the set is `insufficient_scope` (`user_session`) before its idempotency record is looked up; a 401 names the login address and has no OAuth challenge. A web session's `artifact.update` or `artifact.restore` that changes the query part is `invalid_argument` (`queries_need_agent`). `artifact.get`'s revisions say whether each has the current revision's query part (`queries_same`). A web session authenticates as its user's user session does.
  
  The identity provider interface has a new method, `endLoginById(user, login, now)`, which ends a login by its ID as `endLogin` ends a browser's; both built-in providers have it. `inLogin` now gives the login's name to show as well as its platform session ID, and web sessions record that name (in the web viewer's tables, format 1).

### Patch Changes

- c5016f0: The block catalog (`artifact_blocks`, `catalog()`) renames the single `overview` pattern to `daily_overview` and adds four more page patterns—`trend_review`, `goal_progress`, `record_list` and `timeline`—each with its name, one-line summary and block list.
- 4e24988: The Artifact operations are served over HTTP: `GET /v1/artifacts/catalog`, `GET /v1/artifacts`, `GET /v1/artifacts/{id}`, `POST /v1/artifacts/{id}/evaluate` (an `If-None-Match` with nothing changed answers 200 with `not_modified`; it takes one strong entity-tag, quoted as RFC 9110 writes it or not, and refuses a weak one, a list or `*`), `GET /v1/artifacts/{id}/health`, `POST /v1/artifacts`, `PATCH /v1/artifacts/{id}`, `POST /v1/artifacts/{id}/restore` and `DELETE /v1/artifacts/{id}`. A Spec sent in a request body is stored exactly as written. `GET /v1/artifacts/{id}` with `evaluate=true` takes the Artifact's parameters in its query string as `p.<name>` (a choice's value, a preset's name, or `<from>..<to>`), checked and refused as `artifact.evaluate`'s request body would be, a name the Spec does not declare before any value. A choice's value is now compared with the options in NFC, in every evaluation. Connections are still not issued `saveslot.artifact`.
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [4e24988]
- Updated dependencies [9116fe3]
- Updated dependencies [4e24988]
- Updated dependencies [44ac473]
- Updated dependencies [4e24988]
  - @fluxvita/saveslot-contract-core@0.5.0-rc.0
