# saveslot · Web viewer · 06 Re-verification

English · [简体中文](../../zh-CN/spec/13-web-viewer/06-reverification.md)

## 1. What it guards against

A front end in a browser shows what Agents wrote: the titles and text of Artifacts, query results, the names of slots and connections. Even with a content security policy ([`01-origins.md`](01-origins.md) §3), assume a page may have a script injected, and that the script carries the credential the page holds. There are two such front ends:

- **The viewer**, which calls `/web/…` with a web session ([`02-sessions.md`](02-sessions.md));
- **The deployer's front end** (the console), which calls `/v1/…` with a user session obtained by exchanging an identity assertion ([`../02-architecture.md`](../02-architecture.md) §12 "The identity assertion"). The authorization kind of such a user session is "the console's" ([`../02-architecture.md`](../02-architecture.md) §5 `oauth_grants`), and below it is called a **console session**.

Re-verification guards against three things:

- an injected script makes an operation with heavy consequences run with parameters the person did not see;
- a script reads the result away (a newly issued token, exported data);
- one confirmation by the person is used to let through a different operation.

It works on the same idea as kernel invariant K14, "confirmation binds the content" ([`../02-architecture.md`](../02-architecture.md) §3):

- the server first records the operation and its parameters, and what the person confirms is the recorded one;
- the confirmation happens outside the front end's script: in server mode on the confirmation page of the service origin ([`../05-surfaces.md`](../05-surfaces.md) section 15, of which this is one kind), and in both modes on the command line;
- the result does not pass through the front end: a newly issued token and exported data are delivered on the confirmation page or on the command line.

A user session from a command-line login (the device code, the local token of local mode) is not in a browser and runs these operations directly, as before.

## 2. The operations that need re-verification

| Operation | The viewer (web session) | Console session | Why |
|---|---|---|---|
| `connections.issue` | Confirm | A recent login is enough (§2.1) | Being able to issue a credential is being able to give oneself any scope ([`../06-cli.md`](../06-cli.md) 8.3) |
| `connections.update`, when it widens the slot range | Confirm | Confirm | Being able to widen the range is being able to extend an Agent's own connection to all slots (same place). A new range that is a subset of the current one (including a change from "all" to a list) counts as narrowing and runs directly; renaming also runs directly |
| `export` | Confirm | Confirm | Takes all the data and the original text of the sources in one go |
| `policy.set` | Confirm | Confirm | Changing which changes take effect without confirmation is changing the confirmation rules themselves |

"Confirm" means the whole set from §3 on: record a pending confirmation, and confirm it on the confirmation page or on the command line.

Sharing an Artifact with named people, claiming when there is no verified email to confirm, making it public, changing a snapshot to public, and resuming a paused share or publication also need re-verification, the same for both front ends; they join this table with their own specs. A new one adds only an operation kind, and the table's structure does not change. Generating a snapshot is not among them: after it is generated, a snapshot is only in the owner's own account, and only the step that takes it out (sharing or publishing it) needs confirmation.

**Steps done by the person get no added re-verification**: confirming, ruling on a conflict, rolling back and confirming a deletion are what the viewer is for. An injected page can click confirm for the person; a deletion still has a 24-hour grace period in which it can be withdrawn ([`../03-data-model/03-deletion.md`](../03-data-model/03-deletion.md)).

### 2.1 A console session issues a connection: a recent login

Connecting a new Agent is a daily operation in the deployer's front end, and going to the confirmation page every time is too heavy. So when a console session issues a connection and every condition below holds, no pending confirmation is recorded: it runs as a user session does, and the new token is in the `/v1` response:

- **A recent login**: the identity assertion this session came from carries the login instant `auth_time`, and at issuance it is no more than `SAVESLOT_RECENT_LOGIN_SECONDS` before the server's now (600 seconds by default, [`../06-cli.md`](../06-cli.md) 4.1). `auth_time` is the instant of the person's **last interactive authentication** in this platform session; a refresh, a silent sign-in or an upstream single sign-on that passes on its own does not move it ([`../02-architecture.md`](../02-architecture.md) §12 "The identity assertion"; the deployer must issue it that way).
- **The scope is within the default**: the requested scope is a subset of the default of `connections.issue` (`saveslot.read`, `saveslot.write`, `saveslot.schema`); it holds neither `saveslot.delete` nor `saveslot.artifact`.
- **The slot range lists slots**; it is not "all slots".
- **Quantity**: at most 3 are issued for the same (user, platform session ID `login_sid`, `auth_time`); from the 4th on, the other rows of the table go through confirmation. The shortcut from one interactive sign-in can therefore connect at most 3 Agents, however many 15-minute sessions the front end has exchanged.

When any of them fails (the assertion has no `auth_time`, the time is over, a larger scope or all slots is asked for), it is like the other rows of the table: a pending confirmation is recorded and `reverification_required` is answered. So issuing a new, wider connection needs confirmation just as widening an existing one does; the shortcut does not get round it. Set to 0, issuing from a console session always goes through confirmation.

A connection issued this way records how it was issued (`recent_login`), and the list of connections marks it (`issued_via` of `Connection`, [`../04-contract-types.md`](../04-contract-types.md) §8); it is recorded in the control database (§7), counted by (user, `login_sid`, `auth_time`) and not by console authorization (an authorization is replaced every 15 minutes). **The mark is written first and the issuing comes after**: the row of the mark (with a connection ID generated beforehand) is committed before the issuing; if the process exits midway through issuing, what is left is a mark with no connection behind it, which is harmless, and no connection is left unmarked.

**The cost**: when a console session is stolen or the front end is injected, in the time after the person's last interactive sign-in it can connect at most 3 new Agents, each with read, write, schema and the listed slots (which may be all of this user's slots, as long as they are listed one by one), and the new token passes through the front end's script. That connection **is long-lived, and signing out does not void it**: a connection does not end with a login ([`../02-architecture.md`](../02-architecture.md) §12 "Signing out"), and only revoking it stops it.

## 3. Pending confirmations

### 3.1 Starting

When a web session or a console session starts an operation in the §2 table that needs confirmation, the service does not execute it but records a **pending confirmation** and answers 403 `reverification_required` (§3.4).

- **On `/web`, started only by POST**: on `/web` these operations are always POST, and `Origin` and the CSRF token are checked by the web session's rules ([`02-sessions.md`](02-sessions.md) §2). Export on `/v1` is `GET /v1/export`; on `/web` it becomes `POST /web/export` (the query parameters go in the request body), and `GET /web/export` answers 405. Otherwise another page on the same site, or the browser's prefetch, could create a pending export with a GET that carries the cookie. `/v1` authenticates with `Authorization` and does not have this problem, so its endpoint stays as it is.
- **Names are resolved to IDs at the start**: the slot names in the parameters (`slots` of `connections.issue` and `connections.update`, `slot` of `policy.set`) are resolved to `slot_id` at the start and recorded together with the name; execution goes by the ID, and the name is only for display. So if the slot is removed after the start and someone creates a slot with the same name, execution does not land on the new one, and reports `not_found` as the contract says.
- **A policy change records the policy at the start**: `policy.set` gives the complete set after the change. At the start the slot's policy of that moment is recorded; if the current one differs at execution, it is not executed and `confirmation_mismatch` (`changed`) is reported, so that approving an old one does not quietly undo another change made in between.
- **A widening of scope records the scope at the start**: when `connections.update` widens the slot range, the connection's scope of that moment is recorded at the start; if the current scope differs from the recorded one at execution, it is likewise not executed, and `confirmation_mismatch` (`changed`) or, as the contract says, `revoked` is reported.
- **Concurrent with signing out**: when a pending confirmation is inserted, the row of the web session that started it, or of the console authorization, is locked in shared mode and checked to be still valid; if it is already void, no item is created and 401 is answered as for a session that has lapsed. So when signing out and a start happen at the same time, no item is left that was not voided.

### 3.2 What is recorded

| Item | Content |
|---|---|
| ID | `cf_` plus 16 random characters (Crockford base32). Used only to look up the status and to name it on the command line; not a credential |
| User | The user the starting session belongs to |
| Initiator | A web session: its ID (in local mode, the ID of the short-lived token). A console session: its authorization ID, and the platform session ID of that authorization (`login_sid`, [`../02-architecture.md`](../02-architecture.md) §5 `oauth_grants`) |
| Kind | The contract operation name, such as `connections.issue` |
| Parameters | Versioned JSON (`{"v": 1, …}`): the contract operation's parameters, with slots resolved to IDs (§3.1); `policy.set` also carries the policy at the start |
| Parameter hash | The SHA-256 of the canonical JSON of the parameters |
| Establishment instant | The control database's `now()` (in local mode, the clock of the service process); every instant below is taken by the same clock, not by each process's own |
| Status | See §3.3 |
| The login that executed it | Recorded when it is executed through the confirmation page (§4.2 "One login confirms one item"); one login appears on at most one item (a unique constraint) |
| The forced sign-in did not help | Whether, when forced sign-in again was made for this item, the login on return was still not fresh; recorded once (§4.1 "Sent only once") |
| Idempotency key at the start | The `Idempotency-Key` the start request carried, with the fingerprint of the request content (§3.4 "Idempotency"); empty when it carried none |

- It expires if not executed within 10 minutes.
- A user has at most 10 waiting at the same time (both kinds of initiator counted together); starting another reports `rate_limited` (`quota`), with `retry_after` the seconds until the earliest one expires.
- **Voiding**:
  - One started by a web session: voided with that web session ([`02-sessions.md`](02-sessions.md) §2.3).
  - One started by a console session: **not voided with that session** (a console session is replaced every 15 minutes, and after the front end has a new session the person must still be able to confirm what was just started); voided with that login, that is, when the platform's sign-out notice covers its platform session ID (by that session when `sid` is carried, by all of this user's when only `sub` is), by the same operation as the authorization server's "signing out" ([`../02-architecture.md`](../02-architecture.md) §12). The match is by the (user, `login_sid`) recorded on the item itself, not through the console authorization: after the authorization that started it has expired and been cleaned up or been revoked, the item can still be voided.
  - `saveslot server web revoke-all`, run after the control database is restored from a backup, also voids all pending confirmations ([`../06-cli.md`](../06-cli.md) 4.1): otherwise an item executed before the restore might return to waiting.
  - When an account is disabled the items are not voided, but authentication still refuses at execution, and the items expire when due.
  - After the user notices something wrong with the page and signs out, the items created during the injection do not stay in the command line's list for someone to approve by mistake.

### 3.3 Status

| Status | Meaning |
|---|---|
| Waiting | Just created; can be executed or rejected |
| Executing | Execution has begun; the change from waiting to executing is one conditional update, so when the confirmation page and the command line submit at the same time only one succeeds. Executing for more than 5 minutes (the process executing it exited midway) turns it failed; for an export approved on the confirmation page, see §4.3 |
| Executed | Execution succeeded. For an export executed on the confirmation page, "executed" means the download has begun (§4.3) |
| Failed | The contract reported an error at execution (for example the slot was already gone at issuance); the error is shown on the confirmation page or on the command line; to do it again, start it again |
| Rejected | The person rejected it on the confirmation page or on the command line, or a console session rejected it through `/v1` (§6); a web session cannot reject |
| Voided | §3.2 "Voiding" |
| Expired | Not executed within 10 minutes |

Only waiting can change to another status; an item in a final status is kept for one day and then deleted. Each time an item is executed, fails or is rejected, the service log gets a `confirmation_resolved` line ([`../02-architecture.md`](../02-architecture.md) §9 "Service log"): which item, which operation, which front end started it (the viewer or the deployer's front end, with its session or platform session ID), whether through the confirmation page or the command line, and who executed or rejected it, without the parameters; after the item is deleted, this is what one traces it by. Execution counts as a call by the user principal: the events are the same as when a user session calls the same operation; the call record's route records the confirmation page or `/v1/confirmations/…`.

**An item failed after a crash may in fact have been executed**: when the process exits after the operation commits and before the status changes, the item turns to failed after 5 minutes while the operation has taken effect. So "failed" says only "not confirmed successfully", not "did not happen". To check, look at what the operation itself leaves: for issuing, the list of connections; for widening, that connection's range; for a policy change, the slot's policy; for an export, the `confirmation_resolved` line in the service log and whether the download started (for sharing and publishing, when their specs add them, the list of shares). Check before starting it again.

### 3.4 The answer

The same on `/web` and `/v1`:

```json
{
  "error": {
    "code": "reverification_required",
    "message": "This operation needs confirmation outside this page.",
    "pending": "cf_7QM2XV9PLKH4D0RA",
    "expires_at": "2026-12-08T10:20:00Z",
    "confirm": "https://saveslot.example.com/confirm/k6Hq…"
  }
}
```

- HTTP 403, with no `WWW-Authenticate` challenge. `reverification_required` is an error code of the contract ([`../04-contract-types.md`](../04-contract-types.md), "Errors"), and appears only when a web session or a console session starts an operation of §2; a connection cannot do these operations, and a user session from a command-line login runs them directly, so no other caller sees it.
- `confirm` is the address of this item's confirmation page (§4), given only in server mode. It differs from `pending`: `pending` is only an ID, while the token in `confirm` is the token of the confirmation page for the user in person; it cannot be derived from `pending` and is not given through any other endpoint either (the list and status of `/v1/confirmations` do not have it; an idempotent replay gives the same one).
- The answer **does not give the command-line command**: the front end may be injected, and the command it shows could be changed into something else (for example with `--yes` added). The front end only says "run `saveslot approve` in a terminal", and the list and parameters the user sees on the command line are given by the service.
- What the front end does with it: in server mode it sends the person to `confirm` (a full-page navigation or a new tab); in local mode it tells them to go to the terminal. After that it looks up the status with `GET /web/confirmations/{id}` or `GET /v1/confirmations/{id}` (§6).
- **Idempotency**: the deduplication of the start is recorded on the pending confirmation; the scope of the key is (user, initiator, key), where the initiator is a web session or the console's platform session ID `login_sid` (not the authorization, which is replaced every 15 minutes), and it **does not go into the contract's idempotency store**, so it is unrelated to the records of a user session from a command-line login running the same operation directly: the command line using the same key does not replay this 403, and the front end cannot reach a receipt of something executed. With an `Idempotency-Key`, the same initiator resending the same key while the item is still waiting gets the same 403 for the same item and no other is created; once the item is no longer waiting (executed, rejected, voided, expired), using the key again creates another item. The same key with a different request content is answered `invalid_argument` (`idempotency_key_reuse`, [`../04-contract.md`](../04-contract.md) §14), as the contract says. `GET /v1/export` started by a console session likewise takes `Idempotency-Key`, used only for the deduplication here; the request content is its query parameters. With no key there is no deduplication, and every start creates an item (subject to the quota of 10). It never answers an execution result; execution (the confirmation page, `/v1/confirmations/{id}/approve`) is not recorded under this key.

## 4. The confirmation page (server mode)

### 4.1 A kind of the confirmation page for the user in person

The confirmation page is the kind `operation` of the confirmation page for the user in person ([`../05-surfaces.md`](../05-surfaces.md) section 15). Following its extension points:

| Extension point | `operation` |
|---|---|
| Object and version | The object is this pending confirmation (`cf_…`), and the version is the parameter hash. When the item is created its one token is issued, and the token expires together with the item; the item's parameters do not change, so there is never a second version |
| Issuer | Not a connection: the token's "issuing connection" field is empty, and the initiator is recorded on the item (§3.2) |
| What the page shows | §4.2 |
| Choices | "Execute", and the framework's **reject**. Executing calls the contract operation by its kind, as this user, with the recorded parameters |
| Version mismatch | Cannot happen (same place); an error the operation itself reports at execution (such as `confirmation_mismatch`) makes the item failed (§3.3) |
| Delivering the result | §4.3 |
| Fresh login | **On** |

The page's other rules are those of the confirmation page for the user in person: with no login it goes to log in first, and the token's state is told only after login and only to the user of the account the token belongs to; when the login is of another user it says only "this link belongs to another account"; the form token is bound to this login, the token and the choices the page offered, and valid once; the `Origin` check; a `POST` that arrives within 1 second after the page is shown is rejected; the page carries no script, cannot be embedded and is not cached.

A **fresh login** means this login **began only after this operation was created**, judged by the instants the server recorded:

- **Local accounts**: the establishment instant of this login in `web_logins` is later than the establishment instant of this item ([`../02-architecture.md`](../02-architecture.md) §5).
- **External login**: both must hold:
  - the establishment instant of this login in `external_logins` is later than the establishment instant of this item (by the server's clock; this stops "sign in normally, then create the item a few seconds later": that login is earlier than this item);
  - the `auth_time` in the identity assertion is not earlier than this item's establishment instant minus 30 seconds (the assertion's clock skew, as in [`../02-architecture.md`](../02-architecture.md) §12). The first alone is not enough: the platform can, from its own login state and without making the person sign in again, sign a new assertion, and the `auth_time` of such an assertion is old.
- A login left over from before the upgrade, with no establishment instant or `auth_time`, always counts as not fresh.

When it is not fresh, **sign in again**: through the identity provider's `beginLogin`, with `promptLogin` ([`../02-architecture.md`](../02-architecture.md) §12), and return to this page after login:

- Local accounts: the login form is shown even when already logged in, following the login page's rate limiting and lockout rules; a successful login creates a new login, and **the earlier login does not end** (items started by the console are not affected).
- External login: the login address also carries `prompt=login`, asking the platform to make the person really sign in again. With `prompt=login` the platform should re-authenticate in the same platform session, without opening another platform session and without sending a sign-out notice for the original `sid`; otherwise the item started by the console is voided with the old `sid`'s sign-out (the deployer's checklist).
- **Sent only once**: only when the browser returns from a **forced sign-in again started for this item** (the handle it returns with records this item and "forced") and the login is still not fresh (the platform ignored `prompt=login`, or the assertion carries no `auth_time`) is "the forced sign-in did not help" recorded on the item; after that there is no further redirect, and the page only says "on this deployment this operation is approved on the command line", and gives `saveslot approve`. It does not bounce back and forth. In no other case is it recorded: an injected page that sends a `GET` first to the address in the 403 triggers a forced sign-in again at most once, cannot record this mark, and so cannot close this item's confirmation page. The refusal "this login has already executed another item" likewise sends the person to a forced sign-in again, and on return it is a new login, so this mark is not recorded.

### 4.2 The page

- **Write the parameters out**:
  - the operation kind and the scopes are shown in the service's own words;
  - text an Agent or the front end wrote (a connection name, a slot name, an Artifact title) goes in a place marked "name", so that it does not read like saveslot's own words;
  - when the slot range is "all", it says "all slots, including ones created later", as the authorization page does; when the range is widened, it says which were added;
  - a policy change is written as additions and removals relative to the current policy;
  - an export with `include_pending_deletion` gets a separate warning, "includes content pending deletion", and with `after_seq` it says the position the increment starts from;
  - it says where it was started from: the viewer, or the deployer's front end.
- **One login confirms one item**: when executing, which login was used is recorded; if the same login has already executed one item, confirming another item needs signing in again. So after the person signs in again for one legitimate operation, an injected script cannot use that login to make the person click through one more.
- **Rejecting needs no fresh login**: **Decline** on the page needs only that the login is this item's user; a login that is not fresh, or has executed another item, can still decline. Declining only makes less happen.
- **The order of judging**: first the account (whether the login is this item's user; if not, it only says "belongs to another account"), then the item's status, and only then whether the login is fresh and whether this login has executed another item. So someone who has got hold of the address cannot tell whether the token is still valid.
- **Neither of these two refusals consumes the token**: a login that is not fresh, and a login that has already executed another item; on refusal the person is sent to sign in again with the token still usable (the framework's "a `POST` that passed the checks always consumes the token" does not apply to them).
- **One transaction**: the executing `POST`, in one transaction of the control database, checks the login and the item, changes the item from waiting to executing, records the login that executed it, and marks the form token and the confirmation page token as used; on a conflict (this login is already on another item, the item is no longer waiting) the whole transaction is rolled back and the token is not consumed. The unique constraint on "the login that executed it" backs it: when the same login submits two items in two tabs at the same time, only one item executes and the other stays waiting.
- **Each item is submitted explicitly once on its own confirmation page**: confirming one does not let another through, and a fresh login does not let it through automatically either.
- When the tenant is unavailable at that moment it answers 503 with `Retry-After`, as the authorization page does.

### 4.3 Delivering the result

The result is only on the page after the `POST`, only once, and is not cached:

| Operation | Delivery |
|---|---|
| `connections.issue` | The new token is shown once on this page only, as `saveslot connect` shows it, with the host's connection snippet. The response carries `Cache-Control: no-store` |
| `export` | This page gives a download button: `POST /confirm/download`, with a download handle in the form, requiring the same login, and the `Origin` check as on the confirmation page. The handle can be used once and is valid for 10 minutes, and downloads as an attachment; in this time the item is executing (not subject to the 5 minutes of §3.3), the download beginning (the response headers sent) is "executed", and if it has not begun within 10 minutes it turns failed; if it breaks off midway it must be started again. An export approved on the command line likewise counts as "executed" when the stream begins (the response headers sent). When the tenant is temporarily unavailable and a retryable 503 is answered, the item stays waiting, and neither the token nor the handle is consumed. A large export is better done on the command line, which can resume by position ([`../06-cli.md`](../06-cli.md) 4.8) |
| `connections.update`, `policy.set` | Shows the range or the policy after the change |

The page also gives a "go back" link, whose address is not taken from the request (no open redirect): for one a web session started, back to `SAVESLOT_WEB_ORIGIN`; for one a console session started, back to `SAVESLOT_HOST_RETURN_URL` ([`../06-cli.md`](../06-cli.md) 4.1), and no link when it is not set. After the front end comes back it reads the status again, and takes no result from the confirmation page.

## 5. Approval on the command line

```
$ saveslot approve
Pending confirmations:
  cf_7QM2XV9PLKH4D0RA  issue a connection  name: "Cursor bookkeeping"  from the web viewer  3 minutes ago
$ saveslot approve cf_7QM2XV9PLKH4D0RA
Issue a connection
  name: "Cursor bookkeeping"
  scope: saveslot.read saveslot.write
  slot: finance
Execute? [y/N] y
Issued. The token is shown only this once: …
```

- `saveslot approve` lists this user's waiting operations; `saveslot approve <id>` shows the parameters (the display rules as in §4.2), asks once, then executes; `--reject` rejects; `--reject-all` rejects all waiting items (used when the page is injected and the quota is full).
- **When standard input is a terminal it always shows first and then asks**, even when `--yes` is given (the exception in [`../06-cli.md`](../06-cli.md) 5.4): the guard is against an injected page getting the person to copy a command with `--yes`. Non-interactively `--yes` must be given, otherwise the exit code is 8. Names are shown as [`../06-cli.md`](../06-cli.md) 6.4 says, and control characters are not printed as they are.
- Only a user session from a command-line login can be used; it is refused when `SAVESLOT_TOKEN` is set, as `connect` is ([`../06-cli.md`](../06-cli.md) 8.2).
- **The command line delivers the result**: the token is printed once, as `connect` does; an export must be given `-o <file>` (without it, a usage error with exit code 2, and it is not executed), and may take `--encrypt`, as `saveslot export` does (4.8).
- **Errors**: an item that does not exist or belongs to another user reports `not_found`; one not waiting reports `item_closed` (`reason` is `resolved` when it was executed, failed or rejected, and `expired` when it expired or was voided); the exit codes follow the correspondence for contract errors ([`../06-cli.md`](../06-cli.md) section 6). After the local service restarts, the earlier items no longer exist.
- **Local mode** confirms with it; **server mode can use it too**, and it is the way out when the identity provider cannot give a fresh login.
- **The command line does not require a "fresh login"**: a command-line login in server mode can be renewed for a long time. This is acceptable: the command line is outside the front end's script, and an injected page cannot reach it.

## 6. Endpoints

In server mode every deployment has them, whether or not the viewer is on (`SAVESLOT_WEB`); in local mode they exist only after the first `saveslot open` (only the viewer starts them).

| Endpoint | Where | Credential | What it does |
|---|---|---|---|
| `GET /web/confirmations/{id}` | The viewer's origin | Web session | The status of this item (below), seen only for this user's; one that does not exist or does not belong to this user answers 404 |
| `GET /confirm/{token}`, `POST /confirm/{token}` | The service origin (server mode) | The login on the service origin | The confirmation page of §4, the kind `operation` of the confirmation page for the user in person |
| `POST /confirm/download` | The service origin (server mode) | The same login and the download handle | The export download of §4.3. The route is matched before `/confirm/{token}`; a token is never written as `download` |
| `GET /v1/confirmations` | `/v1` | User session | Lists this user's waiting operations and their parameters |
| `GET /v1/confirmations/{id}` | `/v1` | User session | The status of this item (below); a console session uses it to wait for confirmation |
| `POST /v1/confirmations/{id}/approve` | `/v1` | **Only a user session from a command-line login** | Executes; the result (the token, the export stream) is in this response, in the same shape as calling that operation directly |
| `POST /v1/confirmations/{id}/reject` | `/v1` | User session | Rejects; without `{id}`, `POST /v1/confirmations/reject` rejects all waiting items |

- **A console session cannot approve**: calling `approve` answers 403 `insufficient_scope` (`required_scope: "cli_session"`; the `WWW-Authenticate` is the same as for other `required_scope` values that are not scopes, with no `scope`, [`../05-surfaces.md`](../05-surfaces.md) section 14). Otherwise an injected script would start an operation and approve it itself, with the result right in the response, and the confirmation page would be for show. It can list, look up the status and reject: rejecting only makes less get done.
- A web session cannot do any of `/v1/…` ([`02-sessions.md`](02-sessions.md) §1), and can only use `GET /web/confirmations/{id}`.

The shape of the status:

```ts
interface ConfirmationStatus {
  id: string;                          // cf_…
  kind: string;                        // the contract operation name, such as "connections.issue"
  status: "waiting" | "executing" | "executed" | "failed" | "rejected" | "voided" | "expired";
  expires_at: Instant;
}
```

It does not carry the parameters or the execution result.

## 7. Storage

In server mode, in the control database's set of remote authorization ([`../02-architecture.md`](../02-architecture.md) §5), the same set as the tokens of the confirmation page for the user in person (`confirmations`), so they do not depend on the viewer's tables:

| Table | Content |
|---|---|
| `pending_operations` | The items of §3.2; the execution result is not stored |
| `confirmation_downloads` | The hash of an export download handle → the operation ID, that login, the expiry instant; deleted once used |
| `recent_login_issues` | The connections a console session issued on a recent login: the tenant, the connection ID, the user, `login_sid`, `auth_time`, and when it was issued (§2.1); written before the issuing |

The confirmation page's form token follows the confirmation page for the user in person, and is not stored. Returning to the confirmation page after signing in again uses an opaque handle, as the confirmation page for the user in person does, and the token does not go into `return_to`. The parameters may hold user content (a connection name, a slot name): it is stored only until the item is deleted, and is not written into the service log or the call record.

Local mode has no control database: the pending confirmations are only in the service process's memory, and do not exist once the service restarts.

## 8. What remains

- **A program that can run `saveslot`**: an Agent with a shell that can read `~/.saveslot/` can run `saveslot approve` itself, the same in local mode and in server mode (a command-line login in server mode is also stored on the machine). Such a program cannot be stopped, the same boundary as [`../06-cli.md`](../06-cli.md) 8.3 states.
- **A console session issuing a connection**: for a while after the login it needs no confirmation (§2.1).
- **The confirmation page's address can be swapped**: an injected front end can send the person to the confirmation page of another item it started itself. The confirmation page shows the recorded parameters and each item is submitted once on its own, and it still depends on the person seeing clearly what they are confirming.
- **Filling the quota**: while the page is open, an injected script can keep holding the 10 places, and the person cannot start anything else from the front end; clear them with `saveslot approve --reject-all`, or sign out (which voids the items it started).
- **Tricking the person into approving a device code**: an injected front end can start a device-code login itself and induce the person to approve it on the device code verification page, thereby getting a user session from a command-line login, and then approve with it. The device code verification page says which client it is and that it asks for a full-power command-line login, which stands in the person's way at that step.
- **A fresh login that borrowed a silent login**: for an item created within 30 seconds after a real login on the platform (the margin for the assertion's clock skew), a new login obtained through silent single sign-on also counts as fresh.
- **A forged confirmation page**: an injected front end can, instead of sending the person to the real confirmation page, show a forged one that asks them to sign in (enter a password) elsewhere. The real confirmation page is only on the service origin, and sign-in only on the service origin or the platform's own sign-in page; all saveslot can do is keep these two addresses fixed and recognisable, and the person has to look at the address bar.
- **The person does not read the parameters**: what the confirmation page can do is write the parameters out clearly and mark the text an Agent wrote as a name; if the person clicks execute without looking, it cannot stop that.
- **The deployer uses an unconstrained credential elsewhere**: if the deployer's server holds a user session from a command-line login and does these operations for the front end, it goes around this whole set; saveslot cannot stop that, and the deployer should not do it.
