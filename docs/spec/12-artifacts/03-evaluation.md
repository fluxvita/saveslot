# SaveSlot · Artifacts · 03 Evaluation

English · [简体中文](../../zh-CN/spec/12-artifacts/03-evaluation.md)

> Evaluation = running all the queries in a Spec for one revision and one set of parameters, and getting results organized by query name. Viewing, reading by an Agent and the trial run at save time all go through the same evaluation.

## 1. Who evaluates, and as whom

Evaluation takes place **on the server only**. The viewing side requests only by Artifact ID, and submits no SQL.

| Who | Through | Queries run as | Read record kept under | Read origin |
|---|---|---|---|---|
| The owner | A user session | The tenant's user principal | The user principal | `artifact` |
| The owner | A web session (the viewer, [`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §1) | The tenant's user principal | None kept: the user is looking at their own data in the viewer | — |
| An Agent | A connection (evaluation along with `artifact_get`, evaluation over `/v1`) | This connection, with its scope and slot range | The connection | `artifact` |
| An account it is shared with | Its own session, by a share ([`06-sharing.md`](06-sharing.md)) | The user principal of the owner's tenant | The owner's user principal, with the share and the viewer ID | `artifact` + `share` + `viewer` (§6) |
| The trial run at save time | The credential that started the save | The credential that started the save | The credential that started the save; none for a web session | `artifact` + `trial` (§6) |

## 2. Narrowing the visible range, and the cases where it cannot be seen

**Every evaluation narrows the visible range to the slot the Artifact references**, not only at save time. When the service layer calls the kernel's `sql`, the visible range it gives is the intersection of the credential's own slot range and this one slot (the visible range is given by the service layer according to the credential and enforced by the kernel, see [`../03-data-model/04-write-and-read.md`](../03-data-model/04-write-and-read.md) "Visible scope"):

- Restricted SQL already rewrites names according to the visible range ([`../03-data-model/11-restricted-sql.md`](../03-data-model/11-restricted-sql.md) "Processing steps", step 7); the narrowing does not change the meaning of the SQL.
- A query that names a table of another slot: by the rules of restricted SQL the table is reported as not found, and this query fails (§5).
- After the narrowing only one slot is left, so there is no `ambiguous_table` across several slots, and `saveslot_today()` is never refused because slots have different time zones.
- This intersection is used only inside the service layer; the contract's `sql` operation does not expose it.

**Cannot be seen** comes in three cases, which are not mixed:

| Case | Who | Result |
|---|---|---|
| The credential's slot range does not include the referenced slot | A connection with a limited slot range | The whole evaluation reports `not_found`, the same as when the Artifact does not exist ([`../04-contract.md`](../04-contract.md) §18 "Visibility") |
| The referenced slot has been removed, or deleted whole (once the deletion is confirmed: in the grace period and after execution) | A user session | The Artifact is visible as usual; every query is marked `source_removed`, and blocks show "The data source has been deleted" ([`04-lifecycle.md`](04-lifecycle.md) §3) |
| The referenced slot has been removed, or deleted whole (once the deletion is confirmed: in the grace period and after execution) | A connection | `not_found` |

## 3. Parameters

1. Each parameter value passed in is checked: the parameter name is in the Spec; the value of a `choice` is in `options`; a `date_range` is one of the declared presets, or, when `custom` is true, start and end dates spanning no more than `max_days` days. A mismatch reports `invalid_argument`, with `param` pointing to this parameter.
2. Those not passed take their `default`.
3. A `date_range` is turned into start and end dates (both first and last day included) in the slot's time zone at the evaluation instant.
4. The positional parameters are assembled from each query's `args` and handed to restricted SQL; parameters are passed only as positional parameters.

## 4. Execution

- **One evaluation instant**: an evaluation first fixes its evaluation instant `at` (the entry instant), and every query runs with the same `at` (the `at` of `sql`). `saveslot_today()`, `saveslot_now()` and the conversion of `date_range` all use it.
- **Each query runs once**, however many blocks refer to it; they run in the order written in `queries`.
- **No consistent snapshot across queries is promised**: each query is its own read-only transaction, and writes may commit between two queries. Numbers that must agree (a total and its parts) go in the same query.
- **Rows**: each query returns at most its `max_rows` rows; the rest are not returned, and the result is marked `truncated`.
- **Response size**: the result of one evaluation is at most 4 MiB. Beyond that, rows are cut query by query starting from the later queries; a query cut is marked `truncated`, with `truncated_by: "response_size"`, and the viewing side states "The result is too large; only part of it is shown" on the blocks that reference it.
- **Linked tables**: when a query reads a linked table in the slot, it is fetched from the provider as its rules say ([`../02-architecture.md`](../02-architecture.md) §4 "The provider of linked tables"); when it cannot be fetched, this query fails (`failed`, with the same error codes as `sql`), without affecting the other queries. A successful query includes the same `linked` entries as a direct `sql` read, even for zero rows. They record the range requested from each provider, any default window and any omissions reported by the provider. Only if the response still exceeds the limit after all rows are cut, omit whole `linked` lists starting from the last query and mark those queries `truncated_by: "response_size"`.
- **The time budget of a whole evaluation**: queries not reached within the budget are marked `skipped`, and the results already obtained are returned as usual.
- **The trial run at save time** runs under the same budget but does not accept an incomplete result: a single query timing out reports `validation_failed` (`query_failed`, `sql_reason: "timeout"`); when the budget runs out and some query is skipped, the whole save is refused (`validation_failed`, `trial_budget_exceeded`, with `path` pointing to the first query not run), and the existing revision is not touched.

## 5. Results

The type of the result is `ArtifactEvaluation` ([`../04-contract-types.md`](../04-contract-types.md) §10.4):

- One result per query: `ok` (columns, rows, truncation, data marks), `failed` (error code and reason code), `skipped`, `source_removed`. Cells are encoded the same as in the result of `sql` (§4.4).
- **A partial failure does not fail the whole page**: when one query fails, only its status is `failed`; the renderer makes only the blocks that refer to it show "This block is unavailable for now". The whole evaluation fails only when the Artifact is not visible or a parameter is invalid.
- **Error details**: `failed` carries only the error code and reason code; the `path` of the error is given by the health check (`artifact.health`, or `artifact.get` with `check: true`; [`../04-contract.md`](../04-contract.md) §18 "Health check").
- **`tables`**: the tables the queries that succeeded in this evaluation read, as the table IDs the analysis bound (linked tables included), each once. It is what tells whether an operation concerns the Artifact (the viewer refreshing with the data, [`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §3.1): compared by ID, a renamed table still matches. It says only which tables the Artifact's own queries read, so connections are given it too.
- **`tables_changed_at`**: when a table in `tables` last changed, the latest of them all: the `last_at` that `activity` gives in its `tables` mode ([`../04-contract.md`](../04-contract.md) §10 `activity`).
  - **What counts**: a write, a change of the table's structure, a decision on an item of the table, and the confirmation or cancellation of a deletion (not its execution, which changes nothing in the current data). A change need not affect what this page shows. It is not the end of the tenant's log, and not that of other tables of the slot.
  - **Taken before the first query runs**, and read together with the write position the owner's `etag` is computed from (§7), or after it, never before. It is then never later than the data the results rest on, and a write that is not in it is not in the `etag` either, so the next check evaluates again. Reading the time first and the write position after it would not do: a write recorded between the two is in the `etag` and not in the time, every later check answers "nothing has changed", and the time on the page stays at the old one.
  - **Linked tables are not in it**: their changes are not in the log. It is not given when every table in `tables` is a linked one, or none has ever changed.
  - **Who gets it**: a caller that can read these tables through `activity`: a user session, a web session, and a connection with `saveslot.read`. A viewer of an Artifact someone shared, or of a public link, does not: they must not learn when and how often writes happen.
- **`timezone`**: the time zone of the referenced slot, by its name. The components show the instants in the results in it ([`02-blocks.md`](02-blocks.md) §3). Absent when the referenced slot is not there any more, and from a service older than this field.
- **`blocks_meta`**: when each `insight` block was written (the time of the revision in which this block was last changed), and "the data has been updated since" (`stale`, [`02-blocks.md`](02-blocks.md) §5).
  - `stale` **is judged by the caller**, regardless of the identity the queries ran as: it is given only to the owner's own user session; connections are not given it. `written_at` is given to all.
  - **The baseline of the comparison**: each `insight`'s baseline is a keyed hash of results, computed over the results of the queries of its `based_on`, and stored in the revision together with the log position it was computed at ([`../02-architecture.md`](../02-architecture.md) "Application-layer storage"). It is computed at the revision in which this `insight` or any query of its `based_on` was last changed; later revisions that change neither keep the earlier baseline: it is copied into the new revision, so deleting earlier revisions does not lose it ([`04-lifecycle.md`](04-lifecycle.md) §1).
  - **The baseline is taken from the trial run at save time**: the trial run is an evaluation as the caller that started the save, with the parameters' default values and the visible range narrowed to the referenced slot (§2); there is no separate evaluation as the owner. After the narrowing, a caller that can save this Artifact sees the same data of the same slot as the owner does. **This holds only because the visible range is by slot**: the type of the visible range already goes down to tables and fields, kept for later table and field permissions ([`../03-data-model/04-write-and-read.md`](../03-data-model/04-write-and-read.md) "Visible scope"). Once a visible range finer than a slot is introduced, a caller may see less than the owner, and the baseline must then be computed separately as the owner, or no longer be saved.
  - **Compared only with default parameters**: `stale` is given only when the owner evaluates with each parameter equal to its default and the hash of the current result differs from the baseline; with other parameters it is not given.
  - **The key is not in the tenant database**: the key of the hash is derived from the handle signing key ([`../02-architecture.md`](../02-architecture.md) §5 "Control-plane storage"); a backup of the tenant database does not hold it, so someone who has the backup cannot use it to check guessed results.
  - **Baselines no longer count after a privacy deletion**: each baseline records the log position it was computed at (the end of the log when the trial run began); when a privacy deletion has been executed on the referenced slot after this position, the baseline is treated as absent, and `stale` is unknown (not given) until the next save computes a new baseline. Executing the deletion clears nothing; the judgement is made at evaluation, and the rules are in [`04-lifecycle.md`](04-lifecycle.md) §4.
- **No caching**: evaluation results are written into no storage; HTTP responses carry `Cache-Control: no-store`.

## 6. Read records and read origin

- Each query records its read by the rules of `sql` as usual (versions only, not values, K10); a web session's evaluation records none (§1, [`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §1).
- The read record gains one item, the **read origin** (`origin`), which appears on each read in the result of `reads.list` ([`../04-contract-types.md`](../04-contract-types.md) §8.3):

  ```ts
  interface ReadOrigin {
    artifact: ArtifactId;
    rev: number;
    trial?: true;               // the trial run at save time
    share?: ShareId;            // the share it was viewed by (06-sharing §4)
    viewer?: ViewerId;          // the viewer ID, given together with share
  }
  ```

- **The read origin of the trial run**: at creation, the Artifact ID is assigned before the trial run. The trial run's reads carry `trial: true`; when the save succeeds, `rev` is the revision number this save made; when it does not, there is no revision, `rev` is 0, and `artifact` is the ID assigned for this attempt (when a creation fails, this ID points to no Artifact). When a trial run was done again ([`04-lifecycle.md`](04-lifecycle.md) §2), the reads of every run are the save's, with the same `rev`.

- **It is filled in by the server**; a caller that brings this item in any request gets `invalid_argument`. It does not take over the `task` the caller reports for itself: `task` is still given by the caller and keeps its existing fallback semantics ([`../04-contract-types.md`](../04-contract-types.md) §1.7). It is not named `via` (the event format already uses that for `item.resolved` and `principal`), nor `source` (which in the read record already means that the original text of source data was read).
- The read origin is an object, so adding keys later does not change the storage format of the read record; the column of `read_log` that stores it was itself added by storage format 7 ([`../02-architecture.md`](../02-architecture.md) §8).
- `reads.list` can filter by `origin` (`artifact`).

## 7. Freshness

- **Every view evaluates**; old results are never used as a fallback. The result carries `at`.
- **The viewer does not query again at a fixed interval**: an Artifact page refreshes with the data ([`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §3.1). When the data does not change but the result would with the date (a query using `saveslot_today()` or a relative date such as `this_month`), no `activity` entry arrives: the page checks with its `etag` once an hour, and as the owner's `etag` includes the evaluation date, the answer is "not modified", with no query run, until the slot's date rolls over. After an evaluation in which a query failed or was skipped, the hourly check runs the queries (the exception below), so the page gets what was missing without a write. **A known limitation**: when any query of the Artifact calls `saveslot_now()` or reads a linked table, the owner's `etag` is computed from the result hash (the exception below), so the hourly check runs the queries; and their results can change with no `activity` entry, which the page then shows only at the hourly check or when the person refreshes it. **The exception is the page of an Artifact someone else shares**: who views it does not get the owner's `activity`, so it checks at a fixed interval ([`../13-web-viewer/05-browsing.md`](../13-web-viewer/05-browsing.md) §13). Other viewing sides (host pages, connections) may check at intervals of their own. Evaluation requests with `If-None-Match` are counted by the server per (caller, Artifact, parameters): the same group at least 30 seconds apart, and denser ones report `rate_limited` (`min_interval`, with `retry_after`); those without it are not limited by this rule.
- **`etag` and "not modified", separately for each kind of caller**. An evaluation is a `POST` as before; when a check brings the previous `etag` (`If-None-Match`) and nothing has changed, the answer is 200 with `{"not_modified": true, "etag": …}`, without results (not `304`).
  - **The owner** (a user session): the `etag` is computed by the server with a key over the revision number, the parameters, the last write position of the referenced slot, the referenced slot's schema version, the restore count and the evaluation date (in the slot's time zone; when a query uses `saveslot_today()` or a relative date, the result changes across midnight), and cannot be reversed. When none of these has changed, "not modified" is returned, without running the queries or recording a read. The schema version is there for a change of schema that changes no row: a display name changed (`change_labels`, 03-data-model/07 "Display names") changes the column definitions of a query's result (`columns[].label`) and nothing in its rows. The write position, as this version reads it (the end of the tenant's log), moves with it too, since a schema change appends its events; the version is written into the `etag` so that this holds whatever the write position comes to mean (the last write of the slot's records alone, say). A version is a schema change and nothing else, so it moves the `etag` only when the schema changed. Every owner `etag` computed before the version was in it differs from the ones computed now: the first check after an upgrade evaluates once. The owner can see the write activity of their own tenant anyway. **The exception**: in two cases the result can change while the write position does not, and the owner's `etag` is then computed from the result hash as in the next item, not from the write position: when any query of the Artifact calls `saveslot_now()` or reads an external read-only table (§4), and when a query of this evaluation failed or was skipped, since it may succeed when it is run again. Once every query of an evaluation has succeeded, the second case is over.
  - **A connection**: nothing is judged from the write position. The `etag` is a keyed hash computed over the result of this evaluation itself; every check evaluates, and "not modified" is returned when neither the query results nor `tables_changed_at` have changed, which saves the transfer, not the computation: the queries run as usual, and reads are recorded as usual. So it never gets the end of the tenant's log: that end counts operations it cannot see (principal management, tenant events, slots outside its range), so `log.end` is not given to a connection ([`../06-cli.md`](../06-cli.md) 8.3). When the tables it can see last changed is not among what is kept from it: `activity` and `tables_changed_at` (§5) both give it.
  - When the kernel does not give the last write position per slot, the owner's side uses the tenant's end of the log instead: it evaluates a few more times, and never misses a change.
  - **The result hash of the `etag` has `tables_changed_at` in it**, for every caller given it. The baseline of an `insight` (§5) is a hash of results too, and does not: with it, every write would mark the `insight` as outdated. When a table changed and the results did not, the answer is not "nothing has changed", so the time on the page does not stay at the old one.
  - **What the result hash of the `etag` leaves out**, for the owner and for a connection: the range read from a linked table (`linked[].range`). Where the table's event time is a moment, the range moves with the instant of the evaluation, and with it no check would ever be "not modified". What the provider left out (`linked[].filtered`) is in the hash. After "not modified", the range the viewing side has is that of the evaluation that gave the result.

## 8. Rate limiting

- Evaluation requests count toward the tenant's rate limiting under the existing rules ([`../02-architecture.md`](../02-architecture.md) §5): one HTTP request counts one, not one per query; a check answered with "not modified" also counts one.
- Local mode: evaluations queue in the same line as writes ([`../02-architecture.md`](../02-architecture.md) §7), and the time budget of one evaluation is shorter than in server mode.

## 9. Limits

| Item | Limit |
|---|---|
| Queries | 8 |
| Blocks | 24 |
| Parameters | 3 |
| Rows per query | Default 100, at most 500 |
| SQL length | 8,000 characters |
| Spec size | 64 KiB (UTF-8 bytes of the stored text, [`01-spec-format.md`](01-spec-format.md) §1) |
| Labels (the `value` and `label` of a `choice` option, the `label` of each item of `stats`, `table` and `cards`, the `label` of a `band`) | 60 characters |
| A string constant in a query's `args` | 200 characters |
| The response of one evaluation | 4 MiB (§4) |
| Artifacts per tenant | 200 |
| Revisions listed at once | 20 by default, at most 100 (paged) |
| Time of a whole evaluation | A constant in the implementation ([`../08-open-questions.md`](../08-open-questions.md)) |

Exceeding a limit in the Spec is reported at save time as `validation_failed` (`out_of_bounds`); creating one when the tenant already has 200 Artifacts reports `invalid_argument` (`too_many_artifacts`); exceeding the evaluation time marks queries `skipped` as in §4, and exceeding the response size truncates as in §4.
