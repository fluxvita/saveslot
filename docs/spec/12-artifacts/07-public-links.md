# SaveSlot · Artifacts · 07 Public links

English · [简体中文](../../zh-CN/spec/12-artifacts/07-public-links.md)

> The link of an Artifact, and making it public: anyone with the link sees the live results without signing in; they do not see the SQL and cannot read the slot. Sharing with named people is in [`06-sharing.md`](06-sharing.md). Why it is designed this way is in the decision record [`sharing-in-one-go.md`](../../zh-CN/process/decisions/sharing-in-one-go.md) (Chinese).

- **Who can publish**: the user of the tenant, through a user session or a web session. A connection cannot, and it is not on MCP.
- **Local mode does not have it**: there is no public address; these operations report `not_in_this_version`. The server mode has it only when the viewer is on (§8).
- **Being public and sharing with named people do not affect each other**: stopping one leaves the other.
- **When it is public, visitors run no query**: the server evaluates as the owner and keeps the result in the process's memory, and visitors read that cache (§4).

## 1. One link, two ways to open it

**Each Artifact has one link** (`pl_…`), made when someone is first added or the link is first copied. Who can open it is a setting of the owner's:

| Setting | Who can open it |
|---|---|
| **Only people added** (the default) | The accounts added, signed in ([`06-sharing.md`](06-sharing.md)) |
| **Anyone with the link** | Without signing in; this is what "public" means in this document |

- **Switching does not change the link**: published, stopped and published again, it is the same link. So whoever had it before can see the Artifact again once it is published again; to avoid that, the link is reset first.
- **Publishing** (`artifact.publish`) names the Artifact and gives back the `acceptance` the owner was shown. It covers the Artifact ID and the share hash ([`06-sharing.md`](06-sharing.md) §3); when it is not that of the present, nothing is published and `confirmation_mismatch` (`changed`) is reported. What cannot be shared now ([`06-sharing.md`](06-sharing.md) §2) cannot be published either, with the same errors. Publishing one in force again reports `invalid_argument` (`already_public`); publishing a paused one (§2) **resumes** it, recording the new share hash.
- **Stopping** (`artifact.unshare`, naming the public share's ID) goes back to "only people added"; the people added are not affected. Stopping one already stopped gives the same result. At most one second after it returns, no process gives the result any more (§3). What was already seen cannot be taken back.
- **Resetting the link** (`artifact.reset_link`): nobody can open the old link any more, and the people added need the new one too; the setting of who can open it stays. It is for a link that reached the wrong people, or when the key links are computed from has leaked (§6).
- **Listing**: `artifact.shares` gives the link, who can open it, the public share's ID, the instant it was published and its state, one of `active`, `paused`, `source_removed` and `restored` of [`06-sharing.md`](06-sharing.md) §5; a paused one comes with `changes` and `acceptance` as there. When it is not public, the `acceptance` to publish with is given. When the link cannot be computed (that key is no longer in the key file), it is not given, and the answer says that the link has to be reset before it can be copied again.

**Order of writing.** Publishing first writes the share in application-layer storage, then records its ID on the link's index row; stopped in between, visitors see nothing. Before writing the share, the share hash is computed again as in [`06-sharing.md`](06-sharing.md) §1 step 2 and checked while holding the lock on the Artifact's row, and the same transaction ends any other public share in force of this Artifact. Stopping first clears the share's ID on the index row, then ends the share, so it cannot be undone from the clearing on.

## 2. The share hash and pausing

It uses the share hash of [`06-sharing.md`](06-sharing.md) §3 and the same comparison. When the queries, the parameters, the bound columns, the definitions of the referenced tables or the time zone change, the next refresh finds it and the link is **paused**: visitors cannot see it, until the content matches again, or the owner looks at the changes and publishes again.

**It is found later than for a share**: a share is evaluated at every view, a public link at most every 5 minutes. After a change and before the next refresh, visitors still see a result computed under the definition the owner confirmed. Changes to the title, the description, the text and the layout do not pause it, and appear at the next refresh as well.

## 3. The gate every visit passes first

Every request first checks the following, reading only the control database:

| Check | Otherwise |
|---|---|
| The hash of the token is in the index, on a row that names a public share | `not_found` |
| That row's restore count equals the tenant's present one | `not_found` |
| The tenant is active and the owner's account is not disabled | `not_found` |
| The tenant is not being imported into or restored | `unavailable`, with `retry_after` |

The gate also reads the tenant's **deletion count** (§6), and whether the register has a deletion in the state `intent` ([`../03-data-model/03-deletion.md`](../03-data-model/03-deletion.md) "The deletion register").

**A process keeps what the gate read for at most one second.** So stopping, resetting the link, a confirmed privacy deletion, a restore from a backup, the disabling of the account and the deletion of the tenant take effect in every process within one second, without the processes notifying each other. When the control database cannot be read, the answer is `unavailable`; what the gate read more than a second ago is not used instead.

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
| Stopping, resetting the link, a restore from a backup, the owner's account disabled, the tenant deleted | Within one second |
| A privacy deletion is confirmed | Within one second of its commit. Results after that do not have the content, in the grace period and after it is carried out, and visitors are not told of a deletion |
| A deletion is cancelled | It is evaluated again within one second, and the content is back |
| The Artifact is deleted | Within one second of its index row being deleted |
| New data is written, a query or a table definition changes, the referenced slot is removed | At the next refresh, within 5 minutes |

The deletion of a whole slot is in the same row as a privacy deletion: it writes the deletion register too.

## 5. What visitors see

- **Given**: what [`06-sharing.md`](06-sharing.md) §4 lists as given, except the sharer's name (`from`) and the declarations of the parameters. Nor does SaveSlot give the owner's email address, account name or account ID in an answer, a page or an error; what the Artifact's own title, text and data say is shown as it is. The page has no controls for the parameters.
- **Not given**: what is listed there as not given, and also the IDs of the link and of the share, the instant of the refresh and that of the next one.
- **Data marks and failed queries**: as there.
- **`etag`**: as there, with a key whose derivation includes the public share's ID; when the content is the same, the answer is that nothing changed. The cache answers it, and no evaluation runs.

| Case | Answer |
|---|---|
| The token is wrong, the Artifact is not public or no longer is after a restore, the Artifact was deleted, the owner's account is disabled, or the tenant is being deleted | `not_found` (`share`); they cannot be told apart |
| The link is paused, or the referenced slot is gone | `{"available": false}`; which one is not said, and no title is given. The page says that it cannot be seen now |
| The tenant or the control database cannot be read for the moment | `unavailable`, with `retry_after` |
| A rate limit is exceeded | `rate_limited`, with `retry_after` |

**Read records**: the evaluation of each refresh is recorded once, under the owner's user principal. Its read origin has the public share's ID as `share`, and no `viewer`. As in [`06-sharing.md`](06-sharing.md) §4, it does not count as the owner having read. Visits, and results given from the cache, are not recorded: the number of records is the number of refreshes, not of visits.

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

- **The share** is in the application-layer storage of the owner's tenant, in the table `artifact_shares`, with the kind `public`. It has no viewer: the viewer ID always holds `public`, and as (Artifact, viewer ID) is unique among the shares in force, there is at most one. The options record the refresh interval. Stopping, being kept for 30 days, being deleted with the Artifact and being void after a restore are as in [`06-sharing.md`](06-sharing.md) §5 to §7.
- **The link** is in the control database, in the table `artifact_links`: the SHA-256 of the token (the primary key), the link's ID (`pl_…`), which key the token was computed with, the tenant, the Artifact ID, the instant the row was made, and the ID of the public share in force with its restore count; while these two are empty, it is "only people added". (Tenant, Artifact) is unique. The table belongs to the control plane's own group.
- **The token** is an HMAC-SHA256 of the link's ID, with a key derived from the handle signing key ([`../02-architecture.md`](../02-architecture.md) §5 "Control plane storage") under a label of its own. The token itself is in no database, so whoever gets a database or a backup has no link that works. A visit is checked by the hash alone, and the token is not computed again. **When the key is changed**, links already sent go on working. They can be copied again as long as the old key is in the key file; once it is taken out, the link has to be reset before it can be copied again. **When the key has leaked, changing it is not enough**: whoever has the old key and knows a link's ID can compute the token, and the ID is no secret, so every link computed with that key has to be reset (§1 "Resetting the link").
- **The deletion count** is a column of the anchor (`deletion_count` in `anchors`). It goes up by 1 each time the tenant's deletion register changes, in the same transaction of the control database as that change: writing an `intent`, changing a state and removing an entry all count. It never goes down: when a restore or an import makes the anchor again, it goes on from where it was.
- **Both have to be there**: the gate goes by the share's ID on the index row, and a refresh also checks that application-layer storage has a share in force with that ID; otherwise it is `not_found`.
- **Cleanup**: when an Artifact is deleted, the row of its link is deleted after the commit; when a tenant is deleted, in the transaction that clears the credentials ([`../02-architecture.md`](../02-architecture.md) §9 "Deleting a whole tenant (server mode)"). The tenant's periodic cleanup deletes the rows whose Artifact is gone, and ends the public shares that no index row names and that were written more than 15 minutes ago. A newer one may be of a publishing in progress.

| Put back from a backup | Public links |
|---|---|
| The tenant database | Nothing is public any more: it is listed as `restored` and is back to "only people added"; published again, it has the same link |
| Only the control database | For one stopped after the backup, the index row names the share again, but the share has ended, and visitors see nothing. One published after the backup cannot be seen, and has to be published again. For a link reset after the backup, the old one works again and the new one does not, and it has to be reset once more |
| Both, from backups of the same moment | One stopped after the backup is public again, and an old link that was reset works again, as with the revocation of a connection ([`../02-architecture.md`](../02-architecture.md) §8); the links have to be checked after the restore |

## 7. In effect at once, and the deletion preview

Publishing, resuming, stopping and resetting the link are executed directly for the owner's web session or user session, without the confirmation page and without signing in again; so are adding and removing people ([`06-sharing.md`](06-sharing.md)). Issuing connections, widening scopes, exporting and changing policies stay as they are in [`../13-web-viewer/08-reverification.md`](../13-web-viewer/08-reverification.md).

- **What the interface says**: when the setting is changed to public, the sharing dialog says once that anyone who has the link can see it without signing in, and can pass it on; that they see the live result, including data written later, and can tell that data changes; which columns they see; and that titles and text the agent changes later are shown directly. On resuming it shows everything in `changes`. The dialog and the head of the Artifact's page always say who can see it now.
- **The risk that remains**: a script injected into the viewer could publish in the owner's name. What stands against it: an Artifact's content has no HTML and no scripts; the viewer's content security policy; `/web` checks `Origin` and the CSRF token; connections do not have these operations; and the public page can reach nobody's session (§8).

**The deletion preview** marks an Artifact it lists as public: titles and text are not in the cascade ([`04-lifecycle.md`](04-lifecycle.md) §4), and what they retell is still shown to anyone who has the link.

## 8. The public page and the endpoints

The public page is on the viewer's origin, at the path `/s/`. A deployment without the viewer has no links and cannot publish; `invalid_argument` (`no_viewer`) is reported.

**The public page cannot reach the visitor's session.** Its content was written by someone else's agent, and the visitor may be signed in; if rendering ever goes wrong, it must not act with the visitor's session. So the response for `/s/` adds `sandbox allow-scripts allow-top-navigation-by-user-activation` to the viewer's content security policy, without `allow-same-origin`: the browser treats it as a page without an origin, which cannot read the viewer's storage, and whose requests have the `Origin` `null`, which `/web` always refuses.

- **What is opened for it**: `/s/evaluate` and the static files named by their content's hash have `Access-Control-Allow-Origin: *`, with no credentials allowed; a page without an origin could not read them otherwise. `/s/` does not send `Cross-Origin-Opener-Policy`, which cannot be used together with `sandbox`. The headers of all other paths stay as they are.
- **`/s/evaluate` neither sets nor reads a cookie**, and refuses a request with `Authorization`.
- **It cannot be embedded**, by the viewer's `frame-ancestors 'none'`; `X-Robots-Tag: noindex` is added.
- **The link** is the viewer's origin with `/s/#t=<token>`. The token is in the fragment, which browsers do not send to the server, so it reaches neither the access log nor `Referer`.
- **When it cannot be opened**: on `not_found` the page says "sign in to view" and gives a link to view it signed in, with the token still in the fragment. That page is outside the `sandbox` and uses the visitor's web session to check, by [`06-sharing.md`](06-sharing.md), whether they are one of the people added. A wrong token is answered in the same way, so someone not signed in cannot tell them apart.
- **The page always says** that this is content published by a user and does not speak for the site, visually apart from the user's content.

| Origin | Endpoint | Operation | Who |
|---|---|---|---|
| Service origin | `POST /v1/artifacts/{id}/public` | `artifact.publish`: `{acceptance}` | A user session of the tenant |
| Service origin | `DELETE /v1/artifacts/{id}/shares/{share ID}` | `artifact.unshare` | The same |
| Service origin | `POST /v1/artifacts/{id}/link/reset` | `artifact.reset_link` | The same |
| The viewer's origin | `POST /s/evaluate` | `public.evaluate`: `{token, if_none_match?}` | Anyone, without credentials |

`/web` has the same as the first three, called by a web session. The token is in the request body, not in the address. Responses have `Cache-Control: no-store`. The service's logs record neither the token nor its hash.
