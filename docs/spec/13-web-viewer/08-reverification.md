# SaveSlot · Web viewer · 08 Re-verification

English · [简体中文](../../zh-CN/spec/13-web-viewer/08-reverification.md)

## 1. What it guards against

The viewer shows what Agents wrote: the titles and text of Artifacts, query results, the names of slots and connections. Even with a content security policy ([`01-origins.md`](01-origins.md) §3), a page has to be assumed to be open to an injected script, which calls `/web/…` with the page's web session ([`02-sessions.md`](02-sessions.md)). A deployer's own front end shows the same content, and is open to the same: it calls `/v1/…` with a user session it exchanged an identity assertion for ([`../02-architecture.md`](../02-architecture.md) §12 "Identity assertion"), a **console session** below.

Re-verification guards against three things:

- an injected script having a high-impact operation carried out with parameters the person did not see;
- the script reading the result (a newly issued token, exported data);
- one confirmation by the person letting another operation through.

The idea is that of kernel invariant K14, a confirmation is bound to its content ([`../02-architecture.md`](../02-architecture.md) §3):

- the server first records the operation to be done with its parameters, and what the person confirms is what was recorded;
- the confirmation takes place outside the page, out of reach of its scripts;
- the result is given only where it was confirmed, and does not go back to the page.

It can be confirmed on the command line (§4) in both modes; server mode also has a confirmation page on the service's origin (§8). A console session exists in server mode only.

## 2. Which operations need it

| Operation | Asked for by a web or console session | Why |
|---|---|---|
| `connections.issue` | Confirmed; by a console session soon after the person signed in, directly within limits (§2.1) | Whoever can issue credentials can give itself any scope ([`../06-cli.md`](../06-cli.md) 8.3) |
| `connections.update` that widens the slot range | Confirmed | Whoever can widen a range can extend an Agent's own connection to every slot (as above). A new range that goes nowhere beyond the present one, from "all" to a list included, is narrower and is carried out directly; so is a rename |
| `export` | Confirmed | It takes all the data and the text of the source data at once |
| `policy.set` | Confirmed | Changing which changes take effect without confirmation is changing the confirmation rules themselves |

**Sharing an Artifact is not among them**: a web session adds people, publishes, resumes and resets the link directly, and a console session cannot ([`../12-artifacts/06-sharing.md`](../12-artifacts/06-sharing.md) §8). An `artifact.share_invite` or `artifact.share_confirm` that an earlier version recorded and that was not carried out is always refused when it comes to be, saying that it has to be done again in the sharing dialog of the viewer.

"Confirmed" means all of §3 onwards: the operation is recorded as pending, and a person confirms it outside the page. A user session signed in on the command line does these operations directly, without any of it. Which one a user session is, is told by the client its authorization is of: `saveslot-console` for a console session.

### 2.1 A console session issues a connection after a recent sign-in

Connecting a new Agent is an everyday thing in a deployer's front end, and the confirmation page each time is too much. So a console session's `connections.issue` is carried out directly, with the new token in the answer, when all of these hold:

- **A recent sign-in**: the assertion the session came from had `auth_time`, and that is no more than `SAVESLOT_RECENT_LOGIN_SECONDS` ago ([`../06-cli.md`](../06-cli.md) §4.1; 600 when not set, 0 for never), by the control database's clock. `auth_time` is when the person last signed in **interactively** in this platform session; a refresh, a silent sign-in and a single sign-on that passed without the person do not move it ([`../02-architecture.md`](../02-architecture.md) §12 "The identity assertion").
- **The scopes are among the default ones** of `connections.issue`: `saveslot.read`, `saveslot.write`, `saveslot.schema`. Neither `saveslot.delete` nor `saveslot.artifact`.
- **The slot range is a list of slots**, not "all".
- **At most 3 for one signing in**, counted by (user, `auth_time`), whichever console sessions ask. The platform session is not part of it: one more with the same `auth_time` is the same signing in, as it is for the confirmation page.

When one of them does not hold, the operation is confirmed like the others (§3). What the operation itself would refuse is refused first (§3.1). An `Idempotency-Key` is not looked at when it is carried out directly: sent again, it is refused because the name is taken.

**A mark is written first, then the connection is issued**: the mark holds the ID the connection is to have, and is committed before the connection is registered. When the issuing fails or is cut short, a mark of no connection is left, which does no harm and counts among the 3; no connection is left without its mark. `connections.list` gives a connection with a mark `issued_via: "recent_login"` ([`../04-contract-types.md`](../04-contract-types.md) §8.1), so that the person notices one they do not know. The mark is in the control database only: an export does not have it.

**What it costs** is in §7.

**The steps that are the person's have no re-verification**: confirming, deciding conflicts, reverting and confirming deletions are what the viewer is for. An injected page can click to confirm in the person's place; a deletion can still be cancelled in its 24-hour grace period ([`../03-data-model/03-deletion.md`](../03-data-model/03-deletion.md)).

## 3. Pending operations

### 3.1 Initiating

When a web or console session asks for an operation of the table in §2 that needs confirmation, the service does not carry it out. It records a **pending operation** and answers 403 `reverification_required` (§3.4).

- **Judged first as the operation itself would be**: what would be refused at this moment (a name taken, a slot that does not exist, a revoked connection, parameters not of their form) is refused at once by the contract, and nothing is recorded.
- **Not by GET**: on `/web` all of these use a method that changes state, and `Origin` and the CSRF token are checked by the rules of web sessions ([`02-sessions.md`](02-sessions.md) §2). The export is `GET /v1/export` on `/v1`; on `/web` it is `POST /web/export`, its parameters in the request body, and `GET /web/export` answers 405. Otherwise another page of the same site, or a prefetch by the browser, could have a pending export made with a GET that carries the cookie. A console session asks on `/v1` by the endpoints any user session calls, `GET /v1/export` included: its token is in a header, which no other page and no prefetch sends.
- **Names are resolved to IDs when it is asked for**: the slot names in the parameters (`slots` of `connections.issue` and `connections.update`, `slot` of `policy.set`) are resolved to a `slot_id` then, and recorded with the names; it is carried out by ID, and the names are only for showing. So if the slot is removed afterwards and another of the same name is created, it does not reach the new one, but reports `not_found` by the contract.
- **A change of policy records the policy at that time**: if the slot's policy when it is carried out differs from the one recorded, nothing is done and it reports `confirmation_mismatch` (`changed`), so that approving an old one does not silently take back another change made in between.
- **A wider range records the range at that time**: if the connection's range when it is carried out differs from the one recorded, nothing is done either, and it reports `confirmation_mismatch` (`changed`); a connection revoked meanwhile is reported by the contract.
- **A narrower range is judged in the write transaction**: if by the moment of writing the range has become smaller, so that the new one would widen it, it is not carried out but recorded as a pending operation.
- **Together with a sign-out**: recording takes a shared lock on the row of the web session that asks, or of the console session's authorization, and checks that it is still there and not voided; if it has been voided, nothing is recorded and the answer is 401, as for any ended session. So a sign-out and a request at the same moment leave no operation that was not voided.

### 3.2 What is recorded

| Item | Content |
|---|---|
| ID | `cf_` and 16 random characters (Crockford base32). Only to look up the state and to name it on the command line; it is no credential |
| User and tenant | Those of the session that asked. It is carried out in this tenant only: approved through another, it reports `not_found` and still waits |
| Initiator | Exactly one of two: the web session, by the hash of its token (in local mode, the hash of the short-lived token); or the console session, by its authorization and the ID of the platform session it came from (the assertion's `sid`) |
| Kind | The name of the contract operation, such as `connections.issue` |
| Parameters | JSON with a version (`{"v": 1, …}`); its shapes are in §5 |
| Hash of the parameters | SHA-256 of the canonical JSON of the parameters |
| Instant it was made | The control database's clock when the statement that writes it runs (`clock_timestamp()`), not when the transaction began (`now()`): the transaction may have waited for a lock, and a sign-in completed during the wait must not count as made after the operation. In local mode, the service process's clock. All other instants are taken by the same clock |
| State | See §3.3 |
| Idempotency key of the request | The `Idempotency-Key` the request carried and the fingerprint of its content (§3.4 "Idempotency"); empty when there was none |

- It expires when it is not carried out within 10 minutes.
- A user has at most 10 waiting at a time; asking for another reports `rate_limited` (`quota`), with `retry_after` the seconds until the earliest one expires.
- **Voiding**:
  - With the web session that asked for it: signing out, the platform's logout notice, the session being replaced ([`02-sessions.md`](02-sessions.md) §2.3). When a user finds something wrong with a page and signs out, what was recorded while it was injected does not stay in the command line's list for someone to approve by mistake.
  - One a console session asked for ends with the **platform session**: the platform's logout notice of that session, or of every session of the user. It does not end with the console session, which is replaced every 15 minutes while the person goes on working, nor when its authorization has been cleared away: what it is found by is the platform session recorded on the operation. So a front end that has the person sign in again must do so within the same platform session; signing out first voids what was asked for.
  - `saveslot server web revoke-all`, run after the control database is restored from a backup, also voids every operation waiting ([`../06-cli.md`](../06-cli.md) 4.1): otherwise one carried out before the restore could be waiting again.
  - A web session that expires does not void what it asked for in server mode, nor does signing in again after that. In local mode an operation is voided whenever the short-lived token that asked for it is no longer good, its expiry included.
  - One executing when it is voided is carried out all the same; one that has not begun and would go back to waiting (§3.3) becomes voided instead.
  - Disabling the account voids them, with the sessions that asked for them.

### 3.3 States

| State | Meaning |
|---|---|
| Waiting (`waiting`) | Just recorded; it can be carried out or rejected |
| Executing (`executing`) | It has begun. The change from waiting to executing is a conditional update: of two that confirm it at once only one succeeds. After more than 5 minutes (the process carrying it out stopped partway) it counts as failed |
| Executed (`executed`) | It was carried out. An export counts from when its stream begins (the response headers sent) |
| Failed (`failed`) | It reported an error of the contract when carried out (for example, the slot is gone when the connection is issued), which is shown where it was confirmed; to do it, ask for it again |
| Rejected (`rejected`) | A person rejected it on the command line or on the confirmation page |
| Voided (`voided`) | §3.2 "Voiding" |
| Expired (`expired`) | Not carried out within 10 minutes |

Only a waiting one can become executing, rejected, voided or expired. One exception: when it is confirmed while the tenant cannot be taken into use (it is being closed or restored, say), the operation has not begun, and it goes back to waiting with its expiry unchanged, to be confirmed again (one voided meanwhile becomes voided); an error reported once the tenant is in use makes it failed, a temporary one included. One in a final state is kept for a day (in local mode, a day after its expiry) and then deleted.

Whenever one is executed, reports an error or is rejected, the service log gets a line `confirmation_resolved` ([`../02-architecture.md`](../02-architecture.md) §9 "Service log"), without the parameters; once the operation is deleted, that line is what it is traced by. One counted as failed only because 5 minutes have passed has no such line.

**One counted as failed may in fact have been carried out**: when the process stops after the operation commits and before the state changes, or the state could not be written, it counts as failed after 5 minutes although the operation took effect. So "failed" only says that it is not known to have succeeded, not that it did not happen. Before asking for it again, look at what the operation itself leaves: the list of connections for one issued, that connection's range for one widened, the slot's policy for a policy change, the file for an export.

Carrying it out counts as a call by the user principal: the events are the same as when a user session calls the operation directly.

### 3.4 The answer

```json
{
  "error": {
    "code": "reverification_required",
    "message": "this operation needs confirmation outside this page",
    "pending": "cf_7QM2XV9PKH4D0RAB",
    "expires_at": "2026-12-08T10:20:00.000Z",
    "confirm_url": "https://saveslot.example/confirm/Zk3vT8qLw1RyN5uXcB7dMg"
  }
}
```

- HTTP 403, without a `WWW-Authenticate` challenge. `reverification_required` is an error code of the contract ([`../04-contract-types.md`](../04-contract-types.md) "Errors") and appears only when a web or console session asks for an operation of §2; a connection cannot do these operations and a user session signed in on the command line does them directly, so no other caller sees it.
- `confirm_url` is the address of the confirmation page (§8), in server mode only. When it cannot be issued the answer goes without it and the service log records `confirm_url_failed`; the operation is recorded all the same, and can be confirmed on the command line.
- The answer **gives no command to run**: the page may be injected, and a command it shows may have been changed (with `--yes` added, for example). The page only says "run `saveslot approve` in a terminal"; the list and the parameters the user sees on the command line come from the service.
- The page then looks up the state with `GET /web/confirmations/{id}`, a deployer's front end with `GET /v1/confirmations/{id}` (§5), and reads the data again; it gets no result.
- **Idempotency**: repeated requests are recognised by the pending operation, the key being scoped to (user, web session, key), for a console session to (user, platform session, key), so that the console session that replaces it finds the same one, and **do not enter the contract's idempotency storage**. So a command line that runs the same operation directly with the same key does not get this 403 replayed, and the page cannot reach the receipt of one carried out. The request is judged again each time (§3.1), before the key is looked up, so one that would be refused by then gets that refusal. `GET /v1/export` takes an `Idempotency-Key` from a console session for this only. With an `Idempotency-Key`, the same session sending it again while the operation waits gets the same 403 for the same operation, and no other is recorded; once it no longer waits, using the key again records another. The same key with different content reports `invalid_argument` (`idempotency_key_reuse`, [`../04-contract.md`](../04-contract.md) §14). Without a key every request records one (within the limit of 10). A narrowing or a rename, carried out directly, does not look at the key: doing it again gives the same result.

## 4. Approval on the command line

```
$ saveslot approve
waiting for confirmation:
  cf_7QM2XV9PKH4D0RAB  issue a connection  name: 「Cursor bookkeeping」  asked for in the web viewer 2026-12-08T10:10:00.000Z
Look at one and confirm it with saveslot approve <cf_…>, or refuse it with --reject
$ saveslot approve cf_7QM2XV9PKH4D0RAB
issue a connection (cf_7QM2XV9PKH4D0RAB), asked for in the web viewer 2026-12-08T10:10:00.000Z
  name: 「Cursor bookkeeping」
  scope: saveslot.read saveslot.write
  slots: finance
Do it? [y/N] y
```

- `saveslot approve` lists the user's operations waiting; `saveslot approve <id>` shows the parameters, asks once and then carries it out; `<id> --reject` rejects it; `--reject-all` rejects every one waiting (for when a page was injected and the limit is used up).
- Each says where it was asked for: in the web viewer, or in the provider's web app (a console session).
- **The parameters are written out**:
  - text written by a page or an Agent (the names of connections and slots) stands where it is marked as a name, shown as [`../06-cli.md`](../06-cli.md) 6.4 says, control characters not output as they are;
  - a slot range of "all" says that it includes slots created later; a wider range says which are added;
  - a change of policy is written as what it adds and removes against the policy recorded;
  - an export says when it includes content waiting to be deleted (`include_pending_deletion`), and after which position it starts when it has `after_seq`;
  - a kind this version of the command line does not know is not carried out; it says to update.
- **When stdin is a terminal it always shows and asks**, with `--yes` too (an exception to [`../06-cli.md`](../06-cli.md) 5.4): this guards against an injected page having someone copy a command with `--yes`. Without a terminal `--yes` has to be given; otherwise it shows the parameters, does nothing and exits with 8.
- Only with a user session signed in on the command line, and a console session is refused by the service (§5); refused when `SAVESLOT_TOKEN` is set, as for `connect` ([`../06-cli.md`](../06-cli.md) 8.2).
- **The command line gives the result**: a token is printed once, as for `connect`; an export has to be given `-o <file>` (without it, a usage error with exit code 2, nothing is done and the operation still waits), and takes `--force`, `--encrypt` and `--passphrase-file` as `saveslot export` does ([`../06-cli.md`](../06-cli.md) 4.8).
- **Errors**: one that does not exist or is another user's reports `not_found`; one that does not wait reports `item_closed` (`reason` is `resolved` when it is executed, failed, rejected or executing, `expired` when it expired or was voided). `saveslot approve <id>` of one that does not wait says which state it is in, with exit code 3.
- **The command line does not ask for a recent sign-in**: in server mode a sign-in on the command line can be renewed for a long time. This is acceptable: the command line is outside the page's scripts, and an injected page cannot reach it.

## 5. Endpoints

In both modes. In server mode, whether or not the viewer is on (`SAVESLOT_WEB`); with neither a web nor a console session nobody asks for anything, and the list is empty.

| Endpoint | Credential | What it does |
|---|---|---|
| `GET /web/confirmations/{id}` | Web session | The state of this one |
| `GET /v1/confirmations` | User session | Lists the user's operations waiting, with their parameters, the earliest first: `{"confirmations": [WaitingConfirmation, …]}` |
| `GET /v1/confirmations/{id}` | User session | The state of this one, also in a final state until it is deleted |
| `POST /v1/confirmations/{id}/approve` | User session signed in on the command line | Carries it out; the result (the token, the export stream) is in this response, in the shape of calling the operation directly |
| `POST /v1/confirmations/{id}/reject` | User session | Rejects it, and gives its state |
| `POST /v1/confirmations/reject` | User session | Rejects every one waiting, and answers `{"rejected": n}` |

- Each sees only the operations of the credential's user; one that does not exist and one that is another's both answer 404 `not_found`.
- **A console session cannot approve**: neither what it asked for, nor what another session did; it is refused with `insufficient_scope`, `required_scope: "cli_session"`, whatever the ID. Otherwise a script injected into the deployer's front end would approve what it had asked for and read the result. It can list, look up and reject.
- A web session can do none of `/v1/…` ([`02-sessions.md`](02-sessions.md) §1) and can only look up the state: otherwise an injected script could approve what it had asked for. A connection can do none of them (`insufficient_scope`, `required_scope: "user_session"`).
- They take no parameters and no request body, and do not look at `Idempotency-Key`: an operation is carried out at most once, which its state ensures.

```ts
interface ConfirmationStatus {
  id: string;                          // cf_…
  kind: string;                        // the contract operation, such as "connections.issue"
  status: "waiting" | "executing" | "executed" | "failed" | "rejected" | "voided" | "expired";
  expires_at: Instant;
}

interface WaitingConfirmation extends ConfirmationStatus {
  created_at: Instant;
  from: "viewer" | "console";         // asked for by a web session, or by a console session
  params: Record<string, unknown>;     // the parameters recorded, without v; by kind, see the table
}
```

The state contains neither the parameters nor the result. The shapes of `params` (a slot is `{"id": "sl_…", "name": "…"}`, the name being the one it had when asked for, or its ID when it had none by then; a range is a list of these, or `"all"`):

| `kind` | `params` |
|---|---|
| `connections.issue` | `name`, `scopes`, `slots` (a range) |
| `connections.update` | `id`, `name` (the connection's), `slots` (the new range), `from` (the range it had) |
| `policy.set` | `slot`, `set` (the keys to change, as the request gave them), `policy` (the policy it had) |
| `export` | `after_seq` (when given), `include_pending_deletion` |

## 6. Storage

In server mode, the tables `pending_operations` and `recent_login_issues` (the marks of §2.1) in the remote authorization group of the control database ([`../02-architecture.md`](../02-architecture.md) §5), which do not depend on the viewer's tables; the first holds the items of §3.2 and the instants it began and ended, and no result. The parameters may contain user content (the names of connections and slots): they are kept only until the operation is deleted, and are not written to the service log or the call records.

Local mode has no control database: pending operations are only in the service process's memory, and none is there after a restart.

## 7. Residual risks

- **A program that can run `saveslot`**: an Agent with a shell that can read `~/.saveslot/` can run `saveslot approve` itself, in local mode and in server mode alike (the command line's sign-in of server mode is stored on the machine too). There is no guarding against such a program; the limit is the one [`../06-cli.md`](../06-cli.md) 8.3 states.
- **A deployer's own front end**: when it is injected, the script can do whatever a user session does other than the operations of §2 and approving them, deletions and the revoking of connections included; it can also reject what waits.
- **A recent sign-in** (§2.1): for that time after the person signed in, a script injected into the deployer's front end can connect up to 3 Agents of its own, each able to read, write and change the schema of the slots it lists, which may be all there are, and it sees their tokens. Such a connection lasts: signing out does not end it, only revoking it does. The list of connections marks it. A deployer that does not accept this sets `SAVESLOT_RECENT_LOGIN_SECONDS` to 0.
- **Using up the limit**: while a page is open, an injected script can keep the 10 places taken, and the person cannot ask for anything else from the page; `saveslot approve --reject-all` clears them, and so does signing out, of the platform for a console session, which voids what the session asked for.
- **Tricking someone into approving a device code**: an injected page can start a device code login of its own and lead the person to approve it on the device verification page, which gives it a user session of the command line's kind to approve with. The page says which client it is and that it asks for a command line login with full rights; the person is what stops it.
- **Renaming first, then widening**: renaming a connection needs no confirmation. An injected page can give a connection a name the person trusts, then ask to widen it, and the command line shows the new name. The connection's ID is beside it, for the person to compare.
- **The person does not read the parameters**: the command line can write them out and mark what was written elsewhere as names; it cannot stop someone who answers `y` without reading.

## 8. The confirmation page

In server mode only. It is the kind `operation` of the confirmation page for the user in person ([`../05-surfaces.md`](../05-surfaces.md) section 15): the object is the pending operation (`cf_…`), the version the hash of its parameters, the issuer the viewer, for a console session too. The link, the account, the tenant, `Origin`, the form token and the 1-second rule are as that section has them; what follows is this kind's own.

**What it can do**: each operation of §2 can be carried out on this page. For an `export` that is downloading the file ("Downloading an export" below).

**Where it was asked for**: the page says whether the operation was started from the web viewer or from the provider's web app. Once it is over (carried out, refused, or no longer possible) the page links back there: to the viewer's origin, or to the address the deployer set as `SAVESLOT_HOST_RETURN_URL` ([`../06-cli.md`](../06-cli.md) §4.1); without that setting there is no link. The address is never taken from the request.

**A fresh login**: carrying one out requires a login that **began after the operation was recorded**. Both of these have to hold, and a login without either instant is not fresh:

- the login was made (by the control database's clock) after the operation was recorded;
- the person finished signing in no earlier than 30 seconds before it was recorded. For a local account that is when the login was made; for an external login it is the assertion's `auth_time` ([`../02-architecture.md`](../02-architecture.md) §12), and the 30 seconds allow for the platform's clock. The first alone is not enough: a platform can reuse its own login state and sign a new assertion without the person signing in again.

**One login carries out one operation**: which signing in was used is recorded on the operation, for a local account the login, for an external login the user with the assertion's `auth_time`. A platform that does not ask the person again signs a new assertion of the same signing in, and the login made from it is no other one. A unique constraint of the database holds this, so that of two tabs submitting at once only one operation is carried out; the other still waits, and can be confirmed after signing in again. One that goes back to waiting because it had not begun (§3.3) has not used the login.

**Signing in again**: when the login is not fresh, or has carried one out already, the page shows the operation all the same, with "sign in again to continue" and refusing, and does not send the person away by itself.

- It is a link and not a form: a browser checks the redirects after a form's answer against `form-action`, and the platform's login page may be elsewhere. It only starts a login, one that asks the person to sign in again (`promptLogin`).
- After the login the page is **shown again**, and only then has the button that carries the operation out; signing in carries out nothing by itself.
- When such a login comes back and is still not fresh, or has carried one out already (the platform did not ask the person to sign in again, or the assertion has no `auth_time`), that is recorded on the operation. The way back carries a mark only this service can make, so no other visit records it. What the page then gives depends on the login:
  - **Its assertion has no `auth_time`**: the link is not offered again, and the page says to approve it on the command line.
  - **It has one**: signing in once more can still do. The link stays; the page says that a sign-in from before was used, and that the sign-in page has to verify the person again (with a password or a code, for example), without naming anything on that page, which is the platform's; and it gives the command line as the other way. From the second time on, the command line comes first.
- **Known beforehand**: where the assertion a web session came from had no `auth_time`, no login of that platform is fresh, and `WebSession` says so (`confirms_in_browser`, [`02-sessions.md`](02-sessions.md) §5), so that the viewer tells the person before they fill anything in. A platform that gives an `auth_time` but does not ask the person to sign in again cannot be told beforehand: only this page finds out. A local account signs in with its password here, and none of this concerns it.

**Refusing** does not need a fresh login: the user the operation is of can refuse it at any time, which closes it, and nothing is done.

**What the page says**, in this order:

1. which operation it is;
2. where it was started, how long ago and when it expires, and to refuse it if one did not start it. Instants are given as relative times, the expiry in UTC as well;
3. which account is logged in;
4. the parameters, by the rules of §4 "The parameters are written out". A name typed elsewhere is marked as not written by SaveSlot; line breaks and control characters become spaces, characters that change the direction of text or are invisible are left out, its direction is isolated from the page's own words, and a long one is cut, which is said;
5. what follows once it is carried out;
6. the buttons.

**Carrying it out**: one transaction of the control database checks that the login still holds, takes the operation from waiting to executing with the login recorded, and uses up the form token and the page's token; if any of these fails nothing changes, and the link is still good. The operation then runs as this user, with the parameters recorded.

**The result**, but for an export, is only on the page after the submission:

- a new token is shown once, saying that if it was not kept, the connection is to be revoked and another issued;
- changed since it was asked for (`confirmation_mismatch`): the page says that nothing was done and to start again;
- the tenant is not to be had: the operation goes back to waiting (§3.3), and the page issues a new link and shows it again;
- when it is not known whether it was carried out: the page says it may have been, and to look at the list before starting again; it does not say that nothing changed.

**Downloading an export**: the answer to the submission is the file itself, as an attachment (`Content-Disposition: attachment`, `application/x-ndjson`, `no-store`), named `saveslot-export-<date>.ndjson` with the date in UTC and nothing of the account. It has what `saveslot approve` would give, and goes from the service to the browser: neither front end gets it, nor an address for it.

- **Once**: as for the other operations, and there is no second address or token for the file. Executed (`executed`) means that the download began. The page stays in the browser with its button; pressed again, be it at once, before the first answer has begun, it says that the download was started before, and that the browser says whether it finished. No text says that the export is complete.
- **Not begun**: when it fails before the first line, no file is given; the page says so, and to start again.
- **Broken off**: the service closes the connection without ending the answer, and the browser reports a failed download. It is not resumed: the person starts again where they started, and signs in again.
- **Not encrypted**: a passphrase is not given to the server ([`../06-cli.md`](../06-cli.md) §4.8), and the page has no script to encrypt with. The page says that the file is not encrypted and not to leave it on a computer others use, and names the command line for an encrypted file, or for a large one over a poor connection.
- **Waiting for the browser**: when the browser takes nothing for 5 minutes, the download is cut; on `/v1` it is 30 seconds. A browser may stop taking the file while it asks whether, or where, to save it. Meanwhile no transaction is held; one of the tenant's places for requests in progress is.
- What ends after it began, such as the login, does not stop it (§3.2).
