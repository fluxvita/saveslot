# @fluxvita/saveslot-artifact

## 0.7.3

### Patch Changes

- @fluxvita/saveslot-contract-core@0.7.3

## 0.7.2

### Patch Changes

- 59b7f52: When an Artifact is refused because one of its queries is, the refusal now says of the query what `sql` says of the same SQL, such as which function is not accepted and why (`sql_message` of a `query_failed` detail), and gives the fix when there is one (`suggestion`). It used to give the kind of refusal and the line only.
  
  The fix given for a function whose result the data does not determine is now that function's own: `||` for `concat`, saying that it takes text only, and none for `random`. Every one of them used to be told to use `saveslot_now()`.
- Updated dependencies [4893375]
  - @fluxvita/saveslot-contract-core@0.7.2

## 0.7.1

### Patch Changes

- 99c49f9: The server keeps one link for each Artifact, and its owner can make the Artifact public and stop. New operations: `artifact.link`, `artifact.reset_link`, `artifact.publish` (all three from the web viewer only; another user session is answered `insufficient_scope` with `required_scope: "web_session"` and the address of the sharing dialog) and `artifact.unpublish`. `artifact.shares` also gives the link, who can open it and how the public one stands.
- Updated dependencies [99c49f9]
- Updated dependencies [99c49f9]
  - @fluxvita/saveslot-contract-core@0.7.1

## 0.7.0

### Minor Changes

- a9dc705: In an Artifact's table, a `text` cell that `tone_column` colors is now shown as a tag, with a dot before it, the way an enum value is. It was bold text in that color. So a state the query words with `CASE` ("Overdue") looks like one read from an enum field. This changes saved pages, and pages of others that use `@fluxvita/saveslot-ui`. The same as before: a cell without a tone, an empty cell, a cell of any other type, and the first column when `bar_column` draws a bar behind it. A tag too long for its cell now ends in an ellipsis.
  
  The writing guidance an agent reads (`artifact_blocks`) changes where following it made a page worse: the width of a calendar goes by its number of weeks; the first N rows are asked for with `LIMIT` in the SQL, not with `max_rows`, which marks the block as showing only a part; `tone_column` takes `good`, `warn` and `bad` only, and color is not to be the only sign of a state. New in it: how to put numbers from several sources in one `stats`, and what a funnel counts.
- c69036f: Application-layer storage has a table for the shares of Artifacts, and its format is now 2: a tenant's storage is upgraded when it is first opened, with nothing to do. A version before this one refuses Artifacts on a tenant opened by this one.
- 09b9d8e: A `goals` block of an Artifact can show a value that is to come down to a target, such as a weight or a debt: `polarity_column` takes `down_to` for such a row, and the new optional `start_column` gives the value when the goal was set. The row says how much is left ("0.7 kg to go") or "Reached", and with a start its bar shows how much of the way is done. Before, a weight goal could only be written as `down_good`, which means a ceiling: it showed a full bar and "Over 101%" until the goal was reached. A page that has a goal written that way stays as it is until its query says `down_to`; the page cannot tell which of the two was meant.
  
  What changes on saved pages:
  
  - A ceiling that is passed says by how much ("Over by ¥65"), not as a share of the ceiling ("Over 119%"). With a ceiling of 0 it now says so too; before, it said nothing.
  - A row whose progress cannot be computed (no current value, no target, a target of 0) has no bar. It had an empty one, which reads as no progress yet.
  
  For a page that embeds `@fluxvita/saveslot-ui`: upgrade the package before a page uses `down_to`. An older one draws such a row as a share of the target. In the exported type `UiStrings`, `goalOver` takes the amount as text instead of a number of percent, and `goalLeft`, `goalReached` and `percentagePoints` are new.

### Patch Changes

- Updated dependencies [c69036f]
- Updated dependencies [3073c91]
- Updated dependencies [0e028f4]
- Updated dependencies [5c7b1d3]
- Updated dependencies [4dab32a]
- Updated dependencies [900c673]
- Updated dependencies [74aace1]
  - @fluxvita/saveslot-contract-core@0.7.0

## 0.7.0-rc.1

### Patch Changes

- @fluxvita/saveslot-contract-core@0.7.0-rc.1

## 0.7.0-rc.0

### Minor Changes

- a9dc705: In an Artifact's table, a `text` cell that `tone_column` colors is now shown as a tag, with a dot before it, the way an enum value is. It was bold text in that color. So a state the query words with `CASE` ("Overdue") looks like one read from an enum field. This changes saved pages, and pages of others that use `@fluxvita/saveslot-ui`. The same as before: a cell without a tone, an empty cell, a cell of any other type, and the first column when `bar_column` draws a bar behind it. A tag too long for its cell now ends in an ellipsis.
  
  The writing guidance an agent reads (`artifact_blocks`) changes where following it made a page worse: the width of a calendar goes by its number of weeks; the first N rows are asked for with `LIMIT` in the SQL, not with `max_rows`, which marks the block as showing only a part; `tone_column` takes `good`, `warn` and `bad` only, and color is not to be the only sign of a state. New in it: how to put numbers from several sources in one `stats`, and what a funnel counts.
- c69036f: Application-layer storage has a table for the shares of Artifacts, and its format is now 2: a tenant's storage is upgraded when it is first opened, with nothing to do. A version before this one refuses Artifacts on a tenant opened by this one.
- 09b9d8e: A `goals` block of an Artifact can show a value that is to come down to a target, such as a weight or a debt: `polarity_column` takes `down_to` for such a row, and the new optional `start_column` gives the value when the goal was set. The row says how much is left ("0.7 kg to go") or "Reached", and with a start its bar shows how much of the way is done. Before, a weight goal could only be written as `down_good`, which means a ceiling: it showed a full bar and "Over 101%" until the goal was reached. A page that has a goal written that way stays as it is until its query says `down_to`; the page cannot tell which of the two was meant.
  
  What changes on saved pages:
  
  - A ceiling that is passed says by how much ("Over by ¥65"), not as a share of the ceiling ("Over 119%"). With a ceiling of 0 it now says so too; before, it said nothing.
  - A row whose progress cannot be computed (no current value, no target, a target of 0) has no bar. It had an empty one, which reads as no progress yet.
  
  For a page that embeds `@fluxvita/saveslot-ui`: upgrade the package before a page uses `down_to`. An older one draws such a row as a share of the target. In the exported type `UiStrings`, `goalOver` takes the amount as text instead of a number of percent, and `goalLeft`, `goalReached` and `percentagePoints` are new.

### Patch Changes

- Updated dependencies [c69036f]
- Updated dependencies [3073c91]
- Updated dependencies [0e028f4]
- Updated dependencies [5c7b1d3]
- Updated dependencies [4dab32a]
- Updated dependencies [900c673]
- Updated dependencies [74aace1]
  - @fluxvita/saveslot-contract-core@0.7.0-rc.0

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
