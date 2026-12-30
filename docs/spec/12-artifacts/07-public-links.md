# SaveSlot · Artifacts · 07 Public links

English · [简体中文](../../zh-CN/spec/12-artifacts/07-public-links.md)

> Makes one Artifact public: anyone with the link sees its live results without signing in; they do not see the SQL and cannot read the slot. Sharing with a named account is in [`06-sharing.md`](06-sharing.md). Why it is designed this way is in the decision record [`sharing-in-one-go.md`](../../zh-CN/process/decisions/sharing-in-one-go.md) (Chinese).

A **public link** (`pl_…`) is the permission for anyone who holds the link to see one Artifact. The token in the link is the credential: whoever has it can look; nobody accepts, and nobody confirms again.

- **Who can publish**: the user of the tenant, through a user session or a web session. A connection cannot, and it is not on MCP.
- **Local mode does not have it**: there is no public address; these operations report `not_in_this_version`. The server mode has it only when a public origin is configured (§8).
- **At most one** public link in force for an Artifact. It and the shares with named accounts do not affect each other: withdrawing one leaves the other.
- **Visitors run no query**: the server evaluates as the owner and keeps the result in the process's memory, and visitors read that cache (§4).

## 1. Publishing, resuming and withdrawing

- **Publishing** (`artifact.publish`): names the Artifact, and sends back the `acceptance` the owner was shown. `acceptance` includes the Artifact ID and the share hash ([`06-sharing.md`](06-sharing.md) §3); when it does not match the present one, nothing is published and `confirmation_mismatch` (`changed`) is reported. What cannot be shared now ([`06-sharing.md`](06-sharing.md) §2) cannot be published either, with the same errors.
- **The link can be looked up again**: the result of publishing gives it, and later the owner looks it up on a page of the service origin (§8). `artifact.shares` does not give it, so that a script injected into the viewer cannot read it. The token itself is not stored, and is computed from the public link's ID and the handle signing key (§6). When it cannot be computed (that key is no longer in the key file), the page says that it cannot be copied again; links already sent go on working.
- **Already public**: publishing again reports `invalid_argument` (`already_public`) when the link is in force. When it is paused (§2), this **resumes** it: it records the new share hash, and the link stays the same.
- **Withdrawing** (`artifact.unshare`, naming the `pl_` ID) runs directly, without verifying again. Withdrawing one already withdrawn returns the same result. At most one second after the withdrawal has returned, no process gives a result any more (§3). What was already seen cannot be taken back.
- **Listing**: `artifact.shares` also gives the public link's ID, the instant it was published and its state, one of `active`, `paused`, `source_removed` and `restored` of [`06-sharing.md`](06-sharing.md) §5; a paused one comes with `changes` and `acceptance` as there. When there is no public link, only the `acceptance` to publish with is given.

**The order of the writes.** Publishing writes the index row in the control database first and the share in application-layer storage after it; when it stops in between, visitors see nothing. Before the share is written, the share hash is computed again and checked with the lock of the Artifact's row held, as in step 2 of [`06-sharing.md`](06-sharing.md) §1, and any other public share in force for this Artifact is ended in the same transaction: it has no index row, and was left by a withdrawal that stopped half way. Withdrawing deletes the index row first and ends the share after it, so a withdrawal cannot be undone once the index row is deleted.

## 2. The share hash and pausing

It uses the share hash of [`06-sharing.md`](06-sharing.md) §3 and the same comparison. When the queries, the parameters, the bound columns, the definitions of the referenced tables or the time zone change, the next refresh finds it and the link is **paused**: visitors cannot see it, until the content matches again, or the owner looks at the changes and publishes again.

**It is found later than for a share**: a share is evaluated at every view, a public link at most every 5 minutes. After a change and before the next refresh, visitors still see a result computed under the definition the owner confirmed. Changes to the title, the description, the text and the layout do not pause it, and appear at the next refresh as well.

## 3. The gate every visit passes first

Every request first checks the following, reading only the control database:

| Check | Otherwise |
|---|---|
| The hash of the token is in the index | `not_found` |
| The index row's restore count equals the tenant's present one | `not_found` |
| The tenant is active and the owner's account is not disabled | `not_found` |
| The tenant is not being imported into or restored | `unavailable`, with `retry_after` |

The gate also reads the tenant's **deletion count** (§6), and whether the register has a deletion in the state `intent` ([`../03-data-model/03-deletion.md`](../03-data-model/03-deletion.md) "The deletion register").

**A process keeps what the gate read for at most one second.** So a withdrawal, a confirmed privacy deletion, a restore from a backup, the disabling of the account and the deletion of the tenant take effect in every process within one second, without the processes notifying each other. When the control database cannot be read, the answer is `unavailable`; what the gate read more than a second ago is not used instead.

## 4. Refreshing and the cache

A process has at most one cached result for a public link. With it are kept the restore count and the deletion count read **before** the evaluation, and the instant of the evaluation.

- **When it can be used**: its restore count and deletion count both equal those the gate just read, and it was evaluated no more than 5 minutes ago.
- **Refreshing** happens only when someone visits and the cached result cannot be used; when nobody looks, nothing is queried. At most one refresh of a link is in progress in a process. When the result is only older than 5 minutes, requests arriving meanwhile get the old one. When the restore count or the deletion count does not match, the old one is dropped at once, and requests wait for the refresh, for at most 10 seconds, and then get `unavailable`.
- **The evaluation** follows the four steps of [`06-sharing.md`](06-sharing.md) §3 and "Evaluation" in its §4, with the default parameter values only. It takes one place among the requests in progress of the owner's tenant.
- **A result computed while a deletion is being confirmed is not kept**: when the register has a deletion in the state `intent` as a refresh starts, its result is used for at most one second. Confirming a deletion writes the register first and commits the tenant's transaction after it, so an evaluation at this moment may still read what is being deleted. If the confirming process stopped after the commit and before correcting the register, the deletion count would not change again, and a result that was kept would go on showing the deleted content. When the entry is still there at the next refresh, the register is first reconciled with the log, as when a tenant is opened, and the evaluation comes after that.
- **Paused, and source gone**, are kept in the cache too, for at most 30 seconds, so that visitors see it again soon after the owner publishes again.
- **When a refresh fails** (the tenant cannot be opened for the moment, or no place is free), an old result whose restore count and deletion count both match and which is no more than 15 minutes old is given; without one, the answer is `unavailable`.
- **The cache is only in memory.** It is written to no storage and is not an export; it is gone when the process stops.

**The time shown** (`at`) is the evaluation instant at which the result last changed. It does not move when a refresh gives the same result, so visitors cannot tell that something was written meanwhile. Each process keeps it for itself: it starts anew when the process restarts, and two processes may give different ones.

**How soon things take effect**

| What happens | When visitors no longer see the old result |
|---|---|
| A withdrawal, a restore from a backup, the owner's account disabled, the tenant deleted | Within one second |
| A privacy deletion is confirmed | Within one second of its commit. Results after that do not have the content, in the grace period and after it is carried out, and visitors are not told of a deletion |
| A deletion is cancelled | It is evaluated again within one second, and the content is back |
| The Artifact is deleted | Within one second of its index row being deleted |
| New data is written, a query or a table definition changes, the referenced slot is removed | At the next refresh, within 5 minutes |

The deletion of a whole slot is in the same row as a privacy deletion: it writes the deletion register too.

## 5. What visitors see

- **Given**: what [`06-sharing.md`](06-sharing.md) §4 lists as given, except the sharer's name (`from`) and the declarations of the parameters. Nor does SaveSlot give the owner's email address, account name or account ID in an answer, a page or an error; what the Artifact's own title, text and data say is shown as it is. The page has no controls for the parameters.
- **Not given**: what is listed there as not given, and also the public link's ID, the instant of the refresh and that of the next one.
- **Data marks and failed queries**: as there.
- **`etag`**: as there, with a key whose derivation includes the public link's ID; when the content is the same, the answer is that nothing changed. The cache answers it, and no evaluation runs.

| Case | Answer |
|---|---|
| The token is wrong, the link was withdrawn or is void after a restore, the Artifact was deleted, the owner's account is disabled, or the tenant is being deleted | `not_found` (`share`); they cannot be told apart |
| The link is paused, or the referenced slot is gone | `{"available": false}`; which one is not said, and no title is given. The page says that it cannot be seen now |
| The tenant or the control database cannot be read for the moment | `unavailable`, with `retry_after` |
| A rate limit is exceeded | `rate_limited`, with `retry_after` |

**Read records**: the evaluation of each refresh is recorded once, under the owner's user principal. Its read origin has the public link's ID as `share`, and no `viewer`. As in [`06-sharing.md`](06-sharing.md) §4, it does not count as the owner having read. Visits, and results given from the cache, are not recorded: the number of records is the number of refreshes, not of visits.

**Limits**, all counted by each process, so several processes together allow that many times as much:

| What is limited | At most | Beyond it |
|---|---|---|
| Requests of one source address ([`../02-architecture.md`](../02-architecture.md) §5), those with a wrong token included | 60 a minute | `rate_limited` |
| Requests of one link | 600 a minute | `rate_limited` |
| Refreshes in progress, of all links together | 4 | They wait for at most 10 seconds, and then it is as when a refresh fails |
| One result | 1 MiB | Cut as in [`03-evaluation.md`](03-evaluation.md) §4 "Response size" |
| All cached results together | 64 MiB | Those nobody has looked at for longest are dropped |

The source address is counted first and the gate comes after it, so trying tokens is limited, and does not read the control database first.

## 6. Where it is stored

- **The share** is in the application-layer storage of the owner's tenant, in the table `artifact_shares`, with the kind `public`. It has no viewer: the viewer ID always holds `public`, and as (Artifact, viewer ID) is unique among the shares in force, there is at most one. The options record the refresh interval. Withdrawing, being kept for 30 days, being deleted with the Artifact and being void after a restore are as in [`06-sharing.md`](06-sharing.md) §5 to §7.
- **The index** is in the control database, in the table `public_link_index`: the SHA-256 of the token (the primary key), the public link's ID, the tenant, the Artifact ID, the restore count, and the instant the row was made; (tenant, Artifact) is unique. The token is an HMAC-SHA256 of the public link's ID, with a key derived from the handle signing key ([`../02-architecture.md`](../02-architecture.md) §5 "Control plane storage") under a label of its own; which key was used is recorded in the options of the share. The token itself is in no database, so whoever gets a database or a backup has no link that works. A visit is checked by the hash alone, and the token is not computed again. **When the key is changed**, links already sent go on working. They can be copied again as long as the old key is in the key file; once it is taken out they only cannot be copied, and for one that can, the link is withdrawn and the Artifact published again, with a new link. **When the key has leaked, changing it is not enough**: whoever has the old key and knows a public link's ID can compute the token, and the ID is no secret (read records have it), so every link published with that key has to be withdrawn and published again. The table belongs to the control plane's own group, and is there whether the viewer is on or off.
- **The deletion count** is a column of the anchor (`deletion_count` in `anchors`). It goes up by 1 each time the tenant's deletion register changes, in the same transaction of the control database as that change: writing an `intent`, changing a state and removing an entry all count. It never goes down: when a restore or an import makes the anchor again, it goes on from where it was.
- **Both have to be there**: the gate goes by the index row, and a refresh also checks that application-layer storage has a share in force with the same ID; otherwise it is `not_found`.
- **Clearing index rows**: when an Artifact is deleted, its index row is deleted after the commit; when a tenant is deleted, in the transaction that clears the credentials ([`../02-architecture.md`](../02-architecture.md) §9 "Deleting a whole tenant (server mode)"). The tenant's periodic cleanup deletes the rows made more than 15 minutes ago that have no share in force, except those with an older restore count whose Artifact is still there, which are listed as `restored`. A newer row may be of a publishing in progress, its share not yet written. The cleanup also ends public shares that have no index row.

| Put back from a backup | Public links |
|---|---|
| The tenant database | All void, listed as `restored`; the Artifact has to be published again, with a new link |
| Only the control database | For one withdrawn after the backup, the index row returns but the share has ended, and visitors see nothing. One published after the backup has no index row, cannot be seen, and has to be published again |
| Both, from backups of the same moment | One withdrawn after the backup comes back, as with the revocation of a connection ([`../02-architecture.md`](../02-architecture.md) §8); the links have to be checked after the restore |

## 7. Verifying again, and the deletion preview

Started from a web session or a console session, publishing and resuming have to be verified again outside the page ([`../13-web-viewer/08-reverification.md`](../13-web-viewer/08-reverification.md)); a user session signed in on the command line runs them directly. Withdrawing does not need it. When the person signed in within `SAVESLOT_RECENT_LOGIN_SECONDS`, the confirmation page does not ask them to sign in again, but they still click once on that page: an injected page in the viewer cannot reach it.

The confirmation page states: which Artifact; that anyone with the link sees it without signing in, and can pass the link on; that they see live results, data written later included, and can tell that the data changes; which columns they see; that titles and text an Agent changes later are shown at once; and that it can be stopped at any time, but what was seen before that cannot be taken back. When resuming, also everything in `changes`, as in [`06-sharing.md`](06-sharing.md) §8.

**The deletion preview** marks, among the Artifacts it lists, those that are public: the title and text are not in the cascade ([`04-lifecycle.md`](04-lifecycle.md) §4), and content retold there is still shown to anyone with the link.

## 8. The public origin and the endpoints

The public page is on an origin of its own, different from the service origin and from the viewer's: the **public origin** (`SAVESLOT_PUBLIC_ORIGIN`), another host name the deployer configures. Without it nothing can be published, and `invalid_argument` (`no_public_origin`) is reported. It does not depend on the viewer being on.

**Why it is separate**: what a public page shows was written by someone else's Agent. On the viewer's origin, a visitor who is signed in would open it on the same origin as their own web session, and an error in the renderer would cost them that session.

- **Only the public page and its one endpoint are there.** `/v1`, `/web`, the login page and the confirmation page are not. Requests are told apart by `Host`, by the rules of [`../13-web-viewer/01-origins.md`](../13-web-viewer/01-origins.md) §1.
- **It sets no cookie and reads none**; a request with `Authorization` is refused.
- **Checked at start**: its host name differs from those of the service origin and the viewer's origin, and from every entry of `SAVESLOT_API_ALIASES` and `SAVESLOT_ALLOWED_ORIGINS`; otherwise the server does not start. It is one of the settings that must be the same in every process. **It has to be a different origin, not another registrable domain.** Under the same registrable domain as the service origin and the viewer (a subdomain each, for example), browsers treat them as the same site and `SameSite` does not stop requests sent from the public page, so these have to hold: the cookies of every service under that domain are limited to their own host, without `Domain` (SaveSlot's own meet this, as they all have `__Host-` names on HTTPS; the deployer checks those of the platform and the console); every request that changes something by a cookie is also checked by its `Origin` or a form token, not by `SameSite` alone; and the public origin itself neither sets nor reads a cookie. Where they cannot hold, use another registrable domain.
- **The link** is the public origin followed by `/s/#t=<token>`. The token is in the fragment, which a browser does not send to the server, so it is in no access log and no `Referer`.
- **The response headers** are those of the viewer's pages, with two differences: `frame-ancestors` is open and any website can embed the page, as it has no session and no operation; and `X-Robots-Tag: noindex` is added.
- **The page always states** that this is content published by a user and does not speak for the site, set apart visually from the user's content.

| Origin | Endpoint | Operation | Who |
|---|---|---|---|
| Service | `POST /v1/artifacts/{id}/public` | `artifact.publish`: `{acceptance}` | The tenant user's own session |
| Service | `DELETE /v1/artifacts/{id}/shares/{pl_…}` | `artifact.unshare` | The same |
| Public | `POST /s/evaluate` | `public.evaluate`: `{token, if_none_match?}` | Anyone, without a credential |

**The page to look the link up again** is on the service origin, `/public-links/{pl_…}`. It requires signing in with the owner's account: when that was within `SAVESLOT_RECENT_LOGIN_SECONDS` the link is shown at once, otherwise the person signs in again first. It only shows the link and changes nothing; it cannot be embedded, and its response has `Cache-Control: no-store`. For a link that is someone else's, was withdrawn or does not exist, the answer is 404.

`/web` has the same as the first two, called by a web session. The token is in the request body and not in the address. The response has `Cache-Control: no-store`. The server's log records neither the token nor its hash.
