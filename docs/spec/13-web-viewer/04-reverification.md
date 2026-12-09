# saveslot · Web viewer · 04 Re-verification

English · [简体中文](../../zh-CN/spec/13-web-viewer/04-reverification.md)

## 1. What it defends against

The viewer shows what Agents wrote: an Artifact's title and text, query results, the names of slots and connections. Even with a content security policy ([`01-origins.md`](01-origins.md) §3), a script may have to be assumed injected into the page, carrying the user's web session. Re-verification defends against three things:

- an injected script getting an operation with heavy consequences executed with parameters the person did not see;
- a script carrying off the result (a newly issued token, exported data);
- using one confirmation of the person's to let another operation through.

The approach follows the same idea as the kernel invariant K14 "a confirmation is bound to its content" ([`../02-architecture.md`](../02-architecture.md) §3):

- the service first records the operation to be done and its parameters, and what the person confirms is that record;
- the confirmation happens outside the viewer's scripts: in server mode on the confirm page of the service origin, and in both modes on the command line;
- the result does not pass through the viewer: a newly issued token and exported data are delivered on the confirm page or on the command line.

## 2. The operations that need re-verification

| Operation | Why |
|---|---|
| `connections.issue` | Whoever can issue a credential can give themselves any scope ([`../06-cli.md`](../06-cli.md) 8.3) |
| `connections.update`, when it widens the slot range | Whoever can widen a range can extend an Agent's own connection to all slots (as above). A new range that is a subset of the current one (including changing "all" to a list) counts as narrowing and is executed directly; renaming is executed directly too |
| `export` | Takes all the data and the source data's original text in one go |
| `policy.set` | Changes which changes take effect without confirmation, which amounts to changing the confirmation rules |

Sharing an Artifact with another account, making it public, creating a snapshot, making a snapshot public, and resuming a paused share or public link also need re-verification; they join this table with their own specifications. Adding one adds only a kind of operation and does not change the table's structure.

**The steps of a person get no re-verification**: confirming, deciding conflicts, reverting and confirming a deletion are what the viewer is for. An injected page can click confirm in the person's place; a deletion can still be cancelled within the 24-hour grace period ([`../03-data-model/03-deletion.md`](../03-data-model/03-deletion.md)).

## 3. Pending confirmations

### 3.1 Starting one

When a web session starts an operation of the table above, the service does not execute it but records a **pending confirmation**, and answers 403 `reverification_required` (§3.4).

- **Started only by POST**: on `/web` these operations are always POST, and `Origin` and the CSRF token are checked by the rules of web sessions ([`02-sessions.md`](02-sessions.md) §2). Export, which is `GET /v1/export` on `/v1`, becomes `POST /web/export` on `/web` (the query parameters go into the request body); `GET /web/export` answers 405. Otherwise another page of the same site, or the browser's prefetching, could create a pending export with one GET that carries the cookie.
- **Names are resolved to IDs when it is started**: the slot names in the parameters (`slots` of `connections.issue` and `connections.update`, `slot` of `policy.set`) are resolved to `slot_id` when it is started, and recorded together with the names; executing goes by ID, and the names are only for display. So if, after it is started, the slot is removed and someone creates a slot of the same name, executing does not land on the new one but reports `not_found` as the contract says.
- **Changing a policy records the policy at the start**: `policy.set` gives the whole set after the change. The slot's `auto_apply` at the time is recorded when it is started; if the current one differs when executing, it is not executed and reports `confirmation_mismatch` (`changed`), so that approving an old set does not silently undo other changes made in between.

### 3.2 What is recorded

| Item | Content |
|---|---|
| ID | `cf_` followed by 16 random characters (Crockford base32) |
| User | The user the web session belongs to |
| The web session that started it | The web session's ID; locally, the short-lived token's ID |
| Kind | The contract operation's name, such as `connections.issue` |
| Parameters | Versioned JSON (`{"v": 1, …}`): the contract operation's parameters, with slots resolved to IDs (§3.1); `policy.set` also carries the policy at the start |
| Parameter hash | The SHA-256 of the parameters' canonical JSON |
| Created at | The control database's `now()` (locally, the service process's clock); all the instants below are taken from the same clock, not from each process's own |
| Status | See §3.3 |
| The login that executed it | Recorded when executed through the confirm page (§4.2 "One login confirms only one") |

- It expires when not executed within 10 minutes.
- A user has at most 10 waiting at a time; starting another reports `rate_limited` (`quota`), with `retry_after` the seconds until the earliest one expires.
- **When a web session is voided** ([`02-sessions.md`](02-sessions.md) §2 "Voiding"), the waiting items it started are voided with it. When the user notices the page is wrong and signs out of the viewer, the items created during the injection do not stay in the command line's list waiting to be approved by mistake.

### 3.3 Status

| Status | Meaning |
|---|---|
| Waiting | Just created; can be executed or rejected |
| Executing | Execution has begun; the change from waiting to executing is one conditional update, so when the confirm page and the command line submit at the same time only one succeeds |
| Executed | Executed successfully. For an export executed on the confirm page, "executed" means the download has begun (§4.3) |
| Failed | Executing reported an error as the contract says (for example, the slot no longer exists at issuing); the error is shown on the confirm page or on the command line; to do it again, start it again |
| Rejected | The person rejected it on the confirm page or on the command line |
| Voided | The web session that started it was voided |
| Expired | Not executed within 10 minutes |

Only waiting can change to another status; items in a final status are kept for one day and then deleted. Executing counts as a call of the user principal: the events are the same as when a user session calls the same operation; the call record's route records the confirm page or `/v1/confirmations/…`.

### 3.4 The answer on `/web`

```json
{
  "error": {
    "code": "reverification_required",
    "message": "This operation needs confirmation outside the viewer.",
    "pending": "cf_7QM2XV9PLKH4D0RA",
    "expires_at": "2026-12-08T10:20:00Z",
    "confirm": "https://saveslot.example.com/confirm/cf_7QM2XV9PLKH4D0RA"
  }
}
```

- HTTP 403. `confirm` is given only in server mode. This error code appears only on `/web/…`, and is not in the contract's `ErrorCode` ([`../04-contract-types.md`](../04-contract-types.md)).
- The answer **gives no command line command**: the viewer may be injected, and a command it shows could be changed into another (for example with `--yes` added). The viewer only says "run `saveslot approve` in a terminal"; the list and the parameters the user sees on the command line come from the service.
- On receiving it, the viewer in server mode navigates as a whole page to `confirm`; in local mode it tells the person to go to the terminal, and polls the status with `GET /web/confirmations/{id}`.
- **Idempotency**: when `Idempotency-Key` is given on `/web`, the key deduplicates only "starting": resending with the same key returns the same 403 for the same item, and does not create another. `/web` never returns the result of executing; executing (the confirm page, `/v1/confirmations/{id}/approve`) is not recorded under this key.

## 4. The confirm page (server mode)

### 4.1 Who can confirm, and when

On the service origin, `GET /confirm/{id}`. Judged in order:

1. **No login**: sent to log in ("Logging in again" below), and judged again on return.
2. **The login is not of the user this item belongs to**, or the item does not exist: both show the same sentence, "this operation was not found", without the parameters, and without telling the two cases apart.
3. **The item is not waiting**: its status is shown, with no form.
4. **The login is not fresh enough**: sent to log in again.
5. The parameters and the form are shown.

**A fresh enough login** means this login **began after this operation was created**, judged by the instants the service recorded:

- **Local accounts**: this login's instant of establishment in `web_logins` is later than the item's creation instant ([`../02-architecture.md`](../02-architecture.md) §5).
- **External login**: both must hold:
  - this login's instant of establishment in `external_logins` is later than the item's creation instant (the service's clock; this stops "log in normally first, create the item a few seconds later": that login is earlier than the item);
  - `auth_time` in the identity assertion (the instant the person completed login on the platform, [`../02-architecture.md`](../02-architecture.md) §12) is not earlier than the item's creation instant minus 30 seconds (the assertions' clock skew, as in §12). The first alone is not enough: the platform can sign a new assertion on the strength of its own login state without having the person log in again, and such an assertion's `auth_time` is old.
- A login left over from before the upgrade, with no instant of establishment or no `auth_time`, always counts as not fresh enough.

**Logging in again**: through the identity provider's `beginLogin` with `fresh` ([`../02-architecture.md`](../02-architecture.md) §12), returning to `/confirm/{id}`:

- Local accounts: the login form is shown even when already logged in, with the login page's rate limiting and lockout rules; a successful login makes a new login.
- External login: the login address carries `prompt=login` besides `state`, asking the platform to really have the person log in again.
- **Sent only once**: if this item has already been sent once to log in again, and on return the login is still not fresh enough (the platform ignored `prompt=login`), or the assertion carries no `auth_time`, there is no further redirect; the page only states "on this deployment this operation needs approval on the command line", and gives `saveslot approve`. It does not bounce back and forth.

### 4.2 The page

- **The parameters written clearly**:
  - the kind of operation and the scope are shown with the service's own descriptions;
  - text written by an Agent or a page (a connection's name, a slot name, an Artifact's title) is put in a place labelled "name", so that it does not read like saveslot's own description;
  - a slot range of "all" is written "all slots, including those created later", as on the authorization page; widening a range states which slots are added;
  - changing a policy is written as what is added to and removed from the current policy;
  - an export with `include_pending_deletion` gets a separate warning, "includes content waiting to be deleted", and one with `after_seq` states from which position the increment starts.
- **Two buttons**: execute, reject. **The answer form is good once**: the form token is bound to this login, to this item's ID and to the parameter hash, is valid for 10 minutes, and is voided by one submission; when it does not match, has expired or has been used, nothing is executed and a new form is shown again. A submission needs an `Origin` equal to the service origin, as on the login page.
- **Against clickjacking**: the one script in the page, allowed by its hash, makes "execute" usable only 1 second after the page is visible and has focus; the service also refuses a submission that arrives within 1 second of the form being shown. The response headers also carry `Cross-Origin-Opener-Policy: same-origin`, so the page that opened it cannot reach this window.
- **One login confirms only one**: executing records which login was used; once a login has executed one item, confirming another needs logging in again. So after the person logs in again for a legitimate operation, an injected script cannot use that login to have the person click through another item.
- **Every item must be submitted explicitly once on its own confirm page**: confirming one does not let another through, and a fresh enough login does not let one through by itself.
- The response headers are the same as the authorization page's ([`../05-surfaces.md`](../05-surfaces.md) section 15): no external content and none of the viewer's code loaded, cannot be embedded, not cached.
- When the tenant is unavailable at the moment, it answers 503 with `Retry-After`, as the authorization page does.

### 4.3 Delivering the result

The result is only on the confirm page:

| Operation | Delivery |
|---|---|
| `connections.issue` | The new token is shown only once, on the page after executing, as `saveslot connect` shows it, with the host's setup snippet. Reloading does not show it again; the page's script clears the token when the page is left (`pagehide`), so a page coming back from the back/forward cache does not show it either |
| `export` | The page after executing gives a download button: `POST /confirm/{id}/download`, carrying this page's form token, and needing the same login. It can be used only once, is valid for 10 minutes, and downloads as an attachment; when the download begins the item is "executed", and if interrupted it has to be started again. A large export is better done on the command line, which can resume from a position ([`../06-cli.md`](../06-cli.md) 4.8) |
| `connections.update`, `policy.set` | Shows the range or policy after the change |

The page also gives a "back to the viewer" link, whose address is always `SAVESLOT_WEB_ORIGIN`, not taken from the request (no open redirect). Back in the viewer, it reads the status again, and takes no result from the confirm page.

## 5. Approval on the command line

```
$ saveslot approve
Pending confirmations (from the web viewer):
  cf_7QM2XV9PLKH4D0RA  issue connection  name: 「Cursor bookkeeping」  3 minutes ago
$ saveslot approve cf_7QM2XV9PLKH4D0RA
Issue connection
  name: 「Cursor bookkeeping」
  scope: saveslot.read saveslot.write
  slot: finance
Execute? [y/N] y
Issued. The token is shown only this once: …
```

- `saveslot approve` lists this user's waiting operations; `saveslot approve <id>` shows the parameters (shown by the rules of §4.2), asks once, then executes; `--reject` rejects; `--reject-all` rejects every waiting item (for when the page was injected and the quota is used up).
- **When standard input is a terminal it always shows, then asks**, even with `--yes` ([`../06-cli.md`](../06-cli.md) 5.4, the exception): this defends against an injected page getting the person to copy a command with `--yes`. In non-interactive use `--yes` must be given, otherwise exit code 8. Names are shown as [`../06-cli.md`](../06-cli.md) 6.4 says, and control characters are not output as they are.
- Only with the user session; refused when `SAVESLOT_TOKEN` is set, as `connect` is ([`../06-cli.md`](../06-cli.md) 8.2).
- **The result is delivered by the command line**: the token is printed once, as by `connect`; an export must be given `-o <file>` (without it, a usage error, exit code 2, and nothing is executed), with `--encrypt` available, as with `saveslot export` (4.8).
- **Errors**: an item that does not exist or belongs to another user reports `not_found`; one that is not waiting reports `item_closed` (`reason` is `resolved` when executed, failed or rejected, and `expired` when expired or voided); the exit codes follow the mapping of the contract's errors ([`../06-cli.md`](../06-cli.md) section 6). After the local service restarts, the earlier items no longer exist.
- **Local mode** confirms with it; **server mode can use it too**, and when the identity provider cannot give a fresh enough login, it is the way out.
- **The command line does not require "a fresh enough login"**: a command line login in server mode can be renewed for a long time. This is acceptable: the command line is outside the viewer's scripts, and an injected page cannot reach it.

## 6. Endpoints

Only in deployments with the viewer turned on (`SAVESLOT_WEB=on`; in local mode, after the first `saveslot open`).

| Endpoint | Where | Credential | What it does |
|---|---|---|---|
| `GET /web/confirmations/{id}` | The viewer origin | Web session | This one's kind, status and expiry instant, without the parameters or the result of executing. The viewer uses it to wait for the confirmation; one that does not exist or does not belong to this user answers 404 |
| `GET /confirm/{id}`, `POST /confirm/{id}` | The service origin (server mode) | The login on the service origin | The confirm page of §4 and its answer form |
| `POST /confirm/{id}/download` | The service origin (server mode) | The same login and the form token | The export's download of §4.3 |
| `GET /v1/confirmations` | `/v1` | Only a user session | Lists this user's waiting operations and their parameters |
| `POST /v1/confirmations/{id}/approve` | `/v1` | Only a user session | Executes; the result (a token, an export stream) is in this response, in the same shape as calling that operation directly |
| `POST /v1/confirmations/{id}/reject` | `/v1` | Only a user session | Rejects; with no `{id}`, as `POST /v1/confirmations/reject`, it rejects every waiting item |

What `GET /web/confirmations/{id}` returns (the states as in §3.3):

```ts
interface WebConfirmationStatus {
  id: string;                          // cf_…
  kind: string;                        // the contract operation's name, such as "connections.issue"
  status: "waiting" | "executing" | "executed" | "failed" | "rejected" | "voided" | "expired";
  expires_at: Instant;
}
```

`/v1/confirmations` is not in `/web/…`: a web session cannot list or approve pending confirmations.

## 7. Storage

In server mode, in the "web" set of the control database ([`02-sessions.md`](02-sessions.md) §4):

| Table | Content |
|---|---|
| `web_confirmations` | The items of §3.2; the result of executing is not stored |
| `web_confirmation_forms` | The hash of a confirm page's form token → the login, the operation ID, the parameter hash, the instant it was shown, the expiry instant; deleted once submitted. Kept apart from `web_forms` of the remote authorization set |
| `web_downloads` | The hash of an export's download token → the operation ID, that login, the expiry instant; deleted once used |

The parameters may hold user content (a connection's name, a slot name): it is stored only until the item is deleted, and is not written to the service log or the call records.

Local mode has no control database: pending confirmations are only in the service process's memory, and no longer exist when the service restarts.

## 8. What remains

- **Programs that can run `saveslot`**: an Agent with a shell that can read `~/.saveslot/` can run `saveslot approve` itself, in local mode and in server mode alike (the command line login of server mode is stored on this machine too). Such programs cannot be defended against, the same boundary as written in [`../06-cli.md`](../06-cli.md) 8.3.
- **Using up the quota**: while the page is open, an injected script can keep the 10 places taken, and the person cannot start anything else from the viewer; clear them with `saveslot approve --reject-all`, or sign out of the viewer (which voids the items it started).
- **A hosted front end**: when a hosted deployment turns the viewer off and uses its own front end to call `/v1` with the user session, it is not bound by this ([`01-origins.md`](01-origins.md) §2).
- **A person not reading the parameters**: what the confirm page can do is write the parameters clearly and label the text Agents wrote as names; a person who clicks execute without looking cannot be stopped.
