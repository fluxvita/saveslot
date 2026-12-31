# SaveSlot · Artifacts · 07 Public links

English · [简体中文](../../zh-CN/spec/12-artifacts/07-public-links.md)

> The link of an Artifact, and making it public: anyone with the link sees the live results without signing in; they do not see the SQL and cannot read the slot. Sharing with named people is in [`06-sharing.md`](06-sharing.md). Why it is designed this way is in the decision record [`sharing-in-one-go.md`](../../zh-CN/process/decisions/sharing-in-one-go.md) (Chinese).

- **Who can publish**: the user of the tenant, through a web session only (§7). Neither a connection nor the command line can, and it is not on MCP.
- **Local mode does not have it**: there is no public address; these operations report `not_in_this_version`. The server mode has it only when the viewer is on (§8).
- **Being public and sharing with named people do not affect each other**: stopping one leaves the other.
- **When it is public, visitors run no query**: the server evaluates as the owner and keeps the result in the process's memory, and visitors read that cache (§4).

## 1. One link, two ways to open it

**Each Artifact has one link** (`pl_…`), made when someone is first added or the sharing dialog is first opened (`artifact.link`). Who can open it is a setting of the owner's:

| Setting | Who can open it |
|---|---|
| **Only people added** (the default) | The accounts added, signed in ([`06-sharing.md`](06-sharing.md)) |
| **Anyone with the link** | Without signing in; this is what "public" means in this document |

- **Switching does not change the link**: published, stopped and published again, it is the same link. So whoever had it before can see the Artifact again once it is published again; to avoid that, the link is reset first.
- **Publishing** (`artifact.publish`) names the Artifact and gives back the `acceptance` the owner was shown. It covers the Artifact ID and the share hash ([`06-sharing.md`](06-sharing.md) §3); when it is not that of the present, nothing is published and `confirmation_mismatch` (`changed`) is reported. What cannot be shared now ([`06-sharing.md`](06-sharing.md) §2) cannot be published either, with the same errors. Publishing one in force again reports `invalid_argument` (`already_public`); publishing a paused one (§2) **resumes** it, recording the new share hash.
- **Stopping** (`artifact.unpublish`, naming the Artifact) goes back to "only people added"; the people added are not affected. It does the same when nothing is public, with the same result: a publishing stopped half way is voided by it ("Order of writing" below). At most one second after it returns, no process gives the result any more (§3). What was already seen cannot be taken back. **It works when the tenant cannot be opened**: it takes effect by the link's index row, without opening the tenant first; only when there is no such row is the tenant asked whether it has this Artifact.
- **Resetting the link** (`artifact.reset_link`): nobody can open the old link any more, and the people added need the new one too; the setting of who can open it stays. It is for a link that reached the wrong people, or when the key links are computed from has leaked (§6).
- **Listing**: `artifact.shares` only reads and makes no link; it gives the link (when there is one), who can open it, the public share's ID, the instant it was published and its state, one of `active`, `paused`, `source_removed` and `restored` of [`06-sharing.md`](06-sharing.md) §5; a paused one comes with `changes` and `acceptance` as there. When the title or the text has changed since it was published or resumed, `text_changed_at` gives the instant of the revision from which they are as they are now, or of the oldest revision kept when that one is gone; a change of the layout only, and words changed back, do not count. When it is not public, the `acceptance` to publish with is given. When the link cannot be computed (that key is no longer in the key file), it is not given, and the answer says that the link has to be reset before it can be copied again.

**The publication count** is on the link's index row and never goes down: publishing, resuming, stopping and resetting the link each raise it by 1, and so does stopping when nothing is public. **Saving a new revision of the Artifact** raises it by 1 as well, while it is public: the control database is written separately, after the revision's transaction has committed; when that write fails, the revision is saved all the same, and it is not tried again.

**Order of writing.**

- **Publishing and resuming** first read the publication count of the index row; then write the share in application-layer storage (resuming keeps the share ID and records the new share hash); then, on the condition that the count is still the one read at the start, record the share's ID on the index row and raise the count by 1; and last read the share once more while holding the lock on the Artifact's row. When a first publishing stops in between, visitors see nothing; when resuming, the index row names this share already, and it takes effect as the tenant's transaction commits.
  - When the condition fails, someone stopped, published, resumed or reset the link meanwhile, and the index row is read again. When resuming, and it still names this share (the link was reset, or another resuming finished), it is written once more with the new count, and the answer is that of success. When it does not name it, this share is ended and `confirmation_mismatch` (`changed`) is reported. Without the condition, a publishing held up between two steps would still make the Artifact public after the owner had seen "only people added", or had even stopped it.
  - When the last read finds the share no longer in force, it is cleared from the index row, on the condition that the row still names it, and `unavailable` (`busy`) is reported.
- Before the share is written, the share hash is computed again as in [`06-sharing.md`](06-sharing.md) §1 step 2 and checked while holding the lock on the Artifact's row. With the lock held the publication count is read once more: when it is no longer the one read at the start, nothing is written or ended and `confirmation_mismatch` (`changed`) is reported, as another publishing may have finished meanwhile. The same transaction ends any other public share in force of this Artifact.
- **Stopping** first clears the share's ID on the index row and raises the count by 1, then ends the public shares of this Artifact, so it cannot be undone from the clearing on. When the tenant cannot be opened at this point, the answer is still that it has stopped, and the cleanup ends the share (§6). **Resetting the link** changes the index row first too, without opening the tenant first.
- **Whatever ends a public share takes the lock on the Artifact's row first**, reads the index row while holding it, and does not end the share that row names: the Artifact may have been published again after the stop, and one that comes late must not end the new share. Stopping, tidying up after a publishing that failed, and the periodic cleanup all do so. A read of the control database while holding the lock waits for at most 5 seconds, and beyond that `unavailable` (`busy`) is reported.

## 2. The share hash and pausing

It uses the share hash of [`06-sharing.md`](06-sharing.md) §3 and the same comparison. When the queries, the parameters, the bound columns, the definitions of the referenced tables or the time zone change, the next refresh finds it and the link is **paused**: visitors cannot see it, until the content matches again, or the owner looks at the changes and publishes again.

**It is found later than for a share**: a share is evaluated at every view, a public link at most every 5 minutes. After a change and before the next refresh, visitors still see a result computed under the definition the owner confirmed, at most 15 minutes ago (§4). **A change of the Artifact itself usually shows within one second**: saving a new revision raises the publication count by 1 (§1), and the result kept can no longer be used. When that write failed, 15 minutes is still the limit, so to be sure that a column is taken back at once, stop first. Changes to the title, the description, the text and the layout do not pause it, and appear at the next refresh as well.

## 3. The gate every visit passes first

Every request first checks the following, reading only the control database:

| Check | Otherwise |
|---|---|
| The hash of the token is in the index, on a row that names a public share | `not_found` |
| That row's restore count equals the tenant's present one | `not_found` |
| The tenant is active and the owner's account is not disabled | `not_found` |
| The tenant is not being imported into or restored | `unavailable`, with `retry_after` |

The gate also reads the link's **publication count** (§1), the tenant's **deletion count** (§6), and whether either register has an entry in the state `intent`: the deletion register ([`../03-data-model/03-deletion.md`](../03-data-model/03-deletion.md) "The deletion register") and the Artifact deletion register ([`04-lifecycle.md`](04-lifecycle.md) §2).

**A process keeps what the gate read for at most one second.** So stopping, resetting the link, a confirmed privacy deletion, a restore from a backup, the disabling of the account and the deletion of the tenant take effect in every process within one second, without the processes notifying each other. When the control database cannot be read, the answer is `unavailable`; what the gate read more than a second ago is not used instead.

## 4. Refreshing and the cache

A process has at most one cached result for a public link. With it are kept the publication count, the restore count and the deletion count read **before** the evaluation, and the instant of the evaluation.

- **When it can be used**: its publication count, restore count and deletion count all equal those the gate just read, and it was evaluated no more than 5 minutes ago.
- **Refreshing** happens only when someone visits and the cached result cannot be used; when nobody looks, nothing is queried. At most one refresh of a link is in progress in a process. While the result is older than 5 minutes but not than 15, requests arriving meanwhile get the old one; an older one is not given, and requests wait for the refresh. When one of these three does not match, the old one is dropped at once, and requests wait as well. They wait for at most 10 seconds, and then get `unavailable`.
- **The gate is passed again after the evaluation**: before a result is given or kept, it is read afresh, not from what is kept. When one of these three has changed, the result is dropped and everything starts over: an evaluation may take seconds, and meanwhile a privacy deletion may be confirmed, or the owner may stop, remove a column and publish again.
- **The evaluation** follows the four steps of [`06-sharing.md`](06-sharing.md) §3 and "Evaluation" in its §4, with the default parameter values only. It takes one place among the requests in progress of the owner's tenant.
- **A result computed while a deletion is being confirmed is not kept**: when either register has an entry in the state `intent` as a refresh starts, it is reconciled first, and the evaluation comes after that: the deletion register with the log, as when a tenant is opened, and the Artifact deletion register as in [`04-lifecycle.md`](04-lifecycle.md) §2; when it cannot be reconciled, the result is used for at most one second. Confirming a deletion writes the register first and commits the tenant's transaction after it, so an evaluation at this moment may still read what is being deleted. If the confirming process stopped after the commit and before correcting the register, the deletion count would not change again, and a result that was kept would go on showing the deleted content.
- **Paused, and source gone**, are kept in the cache too, for at most 30 seconds: when the owner resumes it, the count changes and visitors see it within one second; when the content comes to match again on its own, they wait for these 30 seconds.
- **When a refresh fails** (the tenant cannot be opened for the moment, or no place is free), an old result for which these three all match and which is no more than 15 minutes old is given; without one, the answer is `unavailable`.
- **A result is kept as the bytes it is sent as.** It is written as JSON once, when it is evaluated, and not for every visit: with a result of nearly 1 MiB, that would hold up all other requests of the process.
- **The cache is only in memory.** It is written to no storage and is not an export; it is gone when the process stops.

**The time shown** (`at`) is the evaluation instant at which the result last changed. It does not move when a refresh gives the same result, so visitors cannot tell that something was written meanwhile. Each process keeps it for itself: it starts anew when the process restarts, and two processes may give different ones.

**How soon things take effect**

| What happens | When visitors no longer see the old result |
|---|---|
| Stopping, resetting the link, a restore from a backup, the owner's account disabled, the tenant deleted | Within one second |
| A privacy deletion is confirmed | Within one second of its commit. Results after that do not have the content, in the grace period and after it is carried out, and visitors are not told of a deletion |
| A deletion is cancelled | It is evaluated again within one second, and the content is back |
| The Artifact is deleted | Within one second: that raises the deletion count by 1 too (§6) |
| A new revision of the Artifact is saved (queries, title, text, layout) | Usually within one second; when the publication count could not be written, as in the next row |
| New data is written, a table definition changes, the referenced slot is removed | After the next refresh. It comes with the first visit once 5 minutes have passed, so visitors until then see a result computed at most 15 minutes ago; 15 minutes is the limit when a refresh fails, too |

The deletion of a whole slot is in the same row as a privacy deletion: it writes the deletion register too.

## 5. What visitors see

- **Given**: what [`06-sharing.md`](06-sharing.md) §4 lists as given, except the sharer's name (`from`) and the declarations of the parameters. Nor does SaveSlot give the owner's email address, account name or account ID in an answer, a page or an error; what the Artifact's own title, text and data say is shown as it is. The page has no controls for the parameters.
- **Not given**: what is listed there as not given, and also the IDs of the link and of the share, the instant of the refresh and that of the next one.
- **Data marks and failed queries**: as there.
- **`etag`**: as there, with a key whose derivation includes the public share's ID; when the content is the same, the answer is that nothing changed. The cache answers it, and no evaluation runs.

| Case | Answer |
|---|---|
| The token is wrong, the Artifact is not public or no longer is after a restore, the Artifact was deleted, the owner's account is disabled, or the tenant is being deleted | `not_found` (`share`); they cannot be told apart |
| The link is paused, or the referenced slot is gone | `{"available": false}`; which one is not said, and no title is given. The page says that it cannot be seen now, and offers "Sign in to view" (§8) |
| The tenant or the control database cannot be read for the moment | `unavailable`, with `retry_after` |
| A rate limit is exceeded | `rate_limited`, with `retry_after` |

**Read records**: the evaluation of each refresh is recorded once, under the owner's user principal. Its read origin has the public share's ID as `share`, and no `viewer`. As in [`06-sharing.md`](06-sharing.md) §4, it does not count as the owner having read. Visits, and results given from the cache, are not recorded: the number of records is the number of refreshes, not of visits.

**Limits**, all counted by each process, so several processes together allow that many times as much:

| What is limited | At most | Beyond it |
|---|---|---|
| Requests of one source address ([`../02-architecture.md`](../02-architecture.md) §5), those with a wrong token included | 60 a minute | `rate_limited` |
| Requests of one link | 600 a minute | `rate_limited` |
| Requests of one source address with a view credential (§8), those that do not verify included | 60 a minute | `rate_limited` |
| Refreshes in progress, of all links together | 4, and 2 of the links of one tenant: one owner's many links do not hold up everybody else's | They wait for at most 10 seconds, and then it is as when a refresh fails |
| One result | 1 MiB | Cut as in [`03-evaluation.md`](03-evaluation.md) §4 "Response size" |
| All cached results together, by those bytes (§4) | 64 MiB | Those nobody has looked at for longest are dropped |

The limits by the minute are token buckets, as the per-tenant one ([`../02-architecture.md`](../02-architecture.md) §5 "Rate limiting and quotas"): each holds at most a minute's number and is refilled evenly at that number a minute. After a quiet spell, up to a minute's number is let through at once, so within one minute at most twice the number is; over a longer time, the number a minute.

The source address is counted first and the gate comes after it, so trying tokens is limited, and does not read the control database first.

## 6. Where it is stored

- **The share** is in the application-layer storage of the owner's tenant, in the table `artifact_shares`, with the kind `public`. It has no viewer: the viewer ID always holds `public`, and as (Artifact, viewer ID) is unique among the shares in force, there is at most one. The options record the hash of the title and the text shown when it was published or resumed (§1 "Listing"). Stopping, being kept for 30 days, being deleted with the Artifact and being void after a restore are as in [`06-sharing.md`](06-sharing.md) §5 to §7.
- **The link** is in the control database, in the table `artifact_links`: the SHA-256 of the token (the primary key), the link's ID (`pl_…`), the tenant, the Artifact ID, the instant the row was made, and the ID of the public share in force with its restore count; while these two are empty, it is "only people added"; and the publication count (`generation`, §1). (Tenant, Artifact) is unique. The table belongs to the control plane's own group.
- **The token** is an HMAC-SHA256 of the link's ID, with a key derived from the handle signing key ([`../02-architecture.md`](../02-architecture.md) §5 "Control-plane storage") under a label of its own. The token itself is in no database, so whoever gets a database or a backup has no link that works. A visit is checked by the hash alone, and the token is not computed again. To copy the link again, the token is computed with each key in the key file, and the one whose hash is that in the database is it. **When the key is changed**, links already sent go on working. They can be copied again as long as the old key is in the key file; once it is taken out, the link has to be reset before it can be copied again. **When the key has leaked, changing it is not enough**: whoever has the old key and knows a link's ID can compute the token, and the ID is no secret, so every link computed with that key has to be reset (§1 "Resetting the link").
- **The deletion count** is a column of the anchor (`deletion_count` in `anchors`). It goes up by 1 each time the tenant's deletion register changes, in the same transaction of the control database as that change: writing an `intent`, changing a state and removing an entry all count. Registering the deletion of an Artifact raises it by 1 too. It never goes down: when a restore or an import makes the anchor again, it goes on from where it was.
- **Both have to be there**: the gate goes by the share's ID on the index row, and a refresh also checks that application-layer storage has a share in force with that ID; otherwise it is `not_found`.
- **Cleanup**: when an Artifact is deleted, the row of its link is deleted after the commit; when a tenant is deleted, in the transaction that clears the credentials ([`../02-architecture.md`](../02-architecture.md) §9 "Deleting a whole tenant (server mode)"). The tenant's periodic cleanup deletes the rows whose Artifact is gone, and ends the public shares that no index row names and that were written more than 15 minutes ago. A newer one may be of a publishing in progress. The other way round, when an index row names a public share that has ended, as after the control database alone was put back from a backup, those two columns are cleared, on the condition that the row still names that share; a row with an older restore count is not cleared, and stays listed as `restored`. Before the list of Artifacts, the details of one and a deletion preview say that an Artifact is public, they also check that the tenant's share has not ended.

| Put back from a backup | Public links |
|---|---|
| The tenant database | Nothing is public any more: it is listed as `restored` and is back to "only people added"; published again, it has the same link |
| Only the control database | For one stopped after the backup, the index row names the share again, but the share has ended, and visitors see nothing. One published after the backup cannot be seen, and has to be published again. For a link reset after the backup, the old one works again and the new one does not, and it has to be reset once more |
| Both, from backups of the same moment | One stopped after the backup is public again, and an old link that was reset works again, as with the revocation of a connection ([`../02-architecture.md`](../02-architecture.md) §8), open to anyone and without an end. After a whole service is put back from a backup and before it serves again, `saveslot server web revoke-all` has to be run, which stops everything public as well and raises the publication count of every link by 1, so that a publishing held up half way is voided |

## 7. In effect at once, and the deletion preview

Publishing, resuming and resetting the link are executed directly in the sharing dialog of the viewer, **for the owner's web session only**, without the confirmation page and without signing in again. A user session (the command line, `/v1`, a console session) is always refused with `insufficient_scope` (`web_session`) and the address of the dialog: on a computer where the command line is signed in, an Agent can run the same command, and the token of a console session is in the scripts of the deployer's front end, which the viewer's content security policy does not reach. Stopping and listing stay available to a user session. Issuing connections, widening scopes, exporting and changing policies stay as they are in [`../13-web-viewer/08-reverification.md`](../13-web-viewer/08-reverification.md).

- **What the interface says**: when the setting is changed to public, the sharing dialog says once that anyone who has the link can see it without signing in, and can pass it on without views being shown; when a link or prior sharing already existed, that the link stays the same so anyone who had it before can see the page again; that they see the live result, including data written later, and can tell that data changes; and that titles and text the Agent changes later are shown directly. Right below in the same dialog sit two folded sections: which blocks and columns they see (with the real query and field names one step further in, unfolded automatically if the Artifact changed since it was last seen) and the removal/caching delay note. On resuming it shows everything in `changes` (with the technical diff folded below the summary). The dialog and the head of the Artifact's page always say who can see it now.
- **The risk that remains**: a script injected into the viewer could publish in the owner's name. What stands against it: an Artifact's content has no HTML and no scripts; the viewer's content security policy; `/web` checks `Origin` and the CSRF token; connections do not have these operations; and the public page can reach nobody's session (§8).

**The deletion preview** marks an Artifact it lists as public: titles and text are not in the cascade ([`04-lifecycle.md`](04-lifecycle.md) §4), and what they retell is still shown to anyone who has the link.

## 8. The sandboxed page, the relay page and the endpoints

Someone else's Artifact is only ever shown on the **sandboxed page**; public ones and those shared with named people use the same page. It is on the viewer's origin, at the path `/s/`. A deployment without the viewer has no web sessions, so it has no links and cannot publish (§7); the error has no address of the dialog.

**The sandboxed page cannot reach the visitor's session.** Its content was written by someone else's Agent, and the visitor may be signed in; if rendering ever goes wrong, it must not act with the visitor's session. So the content security policy in the response for `/s/` also has `sandbox allow-scripts allow-top-navigation-by-user-activation`, **without `allow-same-origin`**: the browser treats it as a page without an origin, which cannot read the viewer's cookies and storage, and whose requests carry no cookies and have the `Origin` `null`, which `/web` always refuses.

- **What is opened for it**: the two endpoints under `/s/` and the static files named by their content's hash have `Access-Control-Allow-Origin: *`, with no credentials allowed; a page without an origin could not read them otherwise. The errors of the endpoints have it too, or the page could not tell which error it is. Before the sandboxed page sends JSON, the browser asks with `OPTIONS`, and both endpoints answer it: `POST` and the request header `Content-Type` are allowed, credentials are not. The content security policy of this page names the viewer's origin instead of `'self'`, which some browsers do not match on a page without an origin. All its headers are in [`../13-web-viewer/01-origins.md`](../13-web-viewer/01-origins.md) §3. It does not send `Cross-Origin-Opener-Policy`, which cannot be used together with `sandbox`. The headers of all other paths stay as they are.
- **It has an entry file of its own**, without the rest of the viewer's code, and does not use the browser's storage.
- **The two endpoints neither set nor read a cookie**, and refuse a request with `Authorization`.
- **It cannot be embedded**, by the viewer's `frame-ancestors 'none'`; `X-Robots-Tag: noindex` is added.
- **The title and the content are not written into the HTML**; they come from the endpoints only. The page, the endpoints and the "not found" answers have `Cache-Control: no-store`.
- **It always says** that this is content published by a user and does not speak for the site, visually apart from the user's content.

**The link** is the viewer's origin with `/s/#t=<token>`. The token is in the fragment, which browsers do not send to the server, so it reaches neither the access log nor `Referer`. For a public Artifact, the sandboxed page gets the result with the token. On `not_found` it says nothing and goes to the relay page by itself, with the token still in the fragment; it does the same for a wrong token, so someone not signed in cannot tell them apart. On `available: false` it does not go by itself: it offers "Sign in to view", which takes the token to the relay page when the person presses it. While a public link is paused, someone added by name can still see the Artifact, and the first time they have to pass the relay page to claim their share.

**The relay page** (`/shared/open`) is outside the sandbox and uses the visitor's web session. Its fragment is one of two: `#t=<token>` or `#s=<share ID>`, the latter optionally with `&p=<the parameters chosen>` (JSON). It shows nothing of what is shared, not even the title. To someone not signed in it says "sign in to view" and asks them to sign in; it checks, by [`06-sharing.md`](06-sharing.md), whether the account is one of the people added, and explains it here when it is not; the owner goes to their own page of the Artifact; for someone added, it gets a **view credential** and goes to the sandboxed page at `/s/#v=<credential>`. It only goes to this fixed address, and takes no parameter for where to return. With `#t=`, it also offers to try again, which takes the token back to `/s/` when the person presses it: the owner may have made it public meanwhile. Opening an entry of the "shared with me" list goes through it as well, with the share ID.

**The view credential** is signed by the service with a key derived from the handle signing key under a label of its own, and is in no database. It holds the share ID, the user, a hash of the web session and the instant it expires, is valid for 1 hour, and can only be used to evaluate this one share. It is signed and not encrypted, and the sandboxed page can read what it holds, so the session's token is never in it. Each use checks the share as in [`06-sharing.md`](06-sharing.md) §4, and also that the user is still enabled and the web session still there, so requests that start after a removal, a disabling or a sign-out read nothing. As soon as the sandboxed page has read the credential, it replaces the fragment of its address with `#s=<share ID>`, and sends the credential in the request body from then on. The share ID is not a credential; it stays in the address so that the page, loaded again, knows which share it is: opened with `#s=`, it takes that to the relay page at once for a new credential. The parameters chosen are in the fragment too (`&p=`) and go along both ways, so that they do not return to the defaults with a new credential; the service checks them as always, and the defaults are used in place of ones that are not valid.

**A credential that has expired or does not verify** (also because the key it was signed with has been removed) is answered `unauthenticated` (`view_expired`), and the sandboxed page goes back to the relay page by itself for a new one; when a credential just obtained gets this answer at its first use, it does not go again, and says that this cannot be seen now. On `not_found` it never goes by itself: it says that this cannot be seen now and leaves trying again to the person, so that the two pages do not send each other back and forth.

| Origin | Endpoint | Operation | Who |
|---|---|---|---|
| The viewer's origin | `POST /web/artifacts/{id}/public` | `artifact.publish`: `{acceptance}` | The owner's web session |
| The viewer's origin | `POST /web/artifacts/{id}/link/reset` | `artifact.reset_link` | The same |
| Service origin | `DELETE /v1/artifacts/{id}/public`, and the same on `/web` | `artifact.unpublish` | The owner's user session; on `/web`, the web session |
| The viewer's origin | `POST /web/artifacts/{id}/link` | `artifact.link`: gives the link, making it when there is none | The owner's web session |
| Service origin | `POST /v1/artifacts/{id}/public`, `/link`, `/link/reset` | Always `insufficient_scope` (`web_session`) | The owner's user session |
| The viewer's origin | `POST /web/shared/open` | `shared.open`: `{token}` or `{share}`, answered `{view, expires_at}`; for the owner it is `{own}`, their own Artifact's ID | The web session of any account |
| The viewer's origin | `POST /s/evaluate` | `public.evaluate`: `{token, if_none_match?}` | Anyone, without credentials |
| The viewer's origin | `POST /s/shared/evaluate` | `shared.evaluate`: `{view, params?, if_none_match?}` | Whoever holds the view credential |

The token and the view credential are in the request body, not in the path or the query of the address, nor in a header. The service's logs record neither them nor their hashes.
