# SaveSlot · Artifacts · 06 Sharing with a named account

English · [简体中文](../../zh-CN/spec/12-artifacts/06-sharing.md)

> Shares one Artifact with another account of the same deployment. After signing in, that account sees its live results; it does not see the SQL and cannot read the slot. Why it is designed this way is in the decision record [`sharing-in-one-go.md`](../../zh-CN/process/decisions/sharing-in-one-go.md) (Chinese).

A **share** (`sh_…`) is the permission for one account to see one Artifact. It is not a credential: on its own it does nothing, and it is used only together with the other account's own session.

- **Who can share**: the user of the tenant. **Giving new access** (adding a person, resuming, and the publishing and resetting of the link of [`07-public-links.md`](07-public-links.md)) goes through a web session only and takes effect at once, without the confirmation page and without signing in again (§8); a user session gets `insufficient_scope` (`web_session`) with the address of that dialog in the viewer (`url`; a deployment without the viewer has none, and cannot give new access). Listing and removing are open to a user session too. A connection can do none of it, and it is not on MCP.
- **Local mode does not have it**: there is only one user; these operations report `not_in_this_version`.
- **The other account has no other access to the tenant**: nothing is written to the tenant log, and it has no principal.

## 1. Adding a person, and opening the link

**Adding an email address gives the share.** When the other person first opens the Artifact's link ([`07-public-links.md`](07-public-links.md) §1), that only claims the share for their account. There is no step that waits for them to accept, and none that waits for the owner to confirm.

### Adding

`artifact.share`: the Artifact ID, `email`, and the `acceptance` that `artifact.shares` gave (§5).

- **`acceptance` comes from the Artifact ID and the share hash of the moment (§3)**. When it is not that of the present, nobody is added and `confirmation_mismatch` (`changed`) is reported: the content changed after the owner looked, and has to be looked at again.
- **The address** is first put in the form used for comparing: the domain turned into ASCII by IDNA, the ASCII letters of the whole address in lower case, the part before the `@` in Unicode NFC; dots are not taken out, nor is what follows a plus sign. One that cannot be put in this form reports `invalid_argument` (`malformed`). This form is what is stored and what is compared.
- **What cannot be added**: the owner's own address, `invalid_argument` (`own_email`); what cannot be shared now (§2); when there are 20 index rows with the present restore count that have not expired, not counting this address's own, `too_many_shares` (counted in the control database only, not by the shares in the tenant: one that expired, or is void after a restore, takes no place); in a deployment that gives no verified email address ([`../02-architecture.md`](../02-architecture.md) §12 "The verified email address"), `invalid_argument` (`no_verified_email`). In a web session whose own address counts no more ("Opening", "This session's address"), nobody is added, `invalid_argument` (`verified_email_expired`): neither the sharer's name nor whether the address is their own could be told. Resuming a paused share needs no address.
- **Whether there is such an account is not said**: adding an address with an account and one without get the same answer.
- **One added before** keeps its row. When it is claimed and its share is in force (a paused one too; resuming is in §3), it is returned as it is now and nothing changes. Any other (never claimed, expired, void after a restore, its share ended) gets a new share: a new share ID, the share hash of the moment, the account emptied, and the instant of adding and the restore count written as they are now; the old share is ended in the same transaction as step 2. Whether a share is in force is asked of the tenant before the control database is written, so the ID is changed only on the condition that the row's share ID and account are still what was read, and otherwise it is judged again: it would clear a claim just made. With the ID changed, when it stops in between, the old share can neither be claimed nor be seen by.

The order of writing:

1. **The control database**, in one transaction: checks the above and writes the index row (§6), with the share ID, the viewer ID, the address and the name shown for the sharer, the account left empty. Addings to one Artifact queue here, as the limit could not be counted otherwise.
2. **Application-layer storage**: writes the share. The share hash is computed again first: the revision number and the schema version are read and the hash computed, then the write transaction takes the lock of the Artifact's row and writes only when both are unchanged; otherwise it is computed again. With the lock held, **the index row is read first**: when this share ID is no longer there, nothing is written and nothing ended, and it is answered as in step 3. When it is there, the other shares in force of this viewer ID are ended and this one is written; when the hash does not match `acceptance`, none is written, only the old ones are ended, the index row is deleted by this share ID, and `confirmation_mismatch` (`changed`) is reported. It is read here because two addings of one address can interleave: the later one has written its share and returned success, and were the earlier one to end it now, both would be gone; one that changes the ID only after this read has to wait for the lock, and ends this share itself. As step 1 is preceded by a check of the hash, this happens only when it changed just in between.
3. **The index row is read once more, by the share ID**: the ID is compared, not only whether there is a row. When it is no longer there, the share just written is ended: when another adding changed the ID, that one is returned as it is now if it is in force, and `unavailable` (`busy`) is reported if it has not been written yet, as its success is not this one's to announce; when it was removed, `not_found` (`share`) is reported.

Stopped between steps 1 and 2, nobody sees anything, and adding once more finishes it; when nobody does, the cleanup deletes it (§6).

**Ending a share**: the instant of withdrawal is recorded on it, and what its hash covers is cleared. It can be redone, and there being no such share is not an error.

**At most one**: in the control database (tenant, Artifact, address) is unique, and so is (tenant, Artifact, account); in application-layer storage, (Artifact, viewer ID) is unique among the shares in force. The viewer ID is assigned in step 1, and the one the same address already has in this tenant is used.

### Opening

The relay page ([`07-public-links.md`](07-public-links.md) §8) calls `shared.open` with the visitor's web session, giving the link's token, or a share ID (when it was opened from "Shared with me"). In order:

1. The link's row is found by the token, or the index row by the share ID, which gives the Artifact; the owner's tenant is in use and their account not disabled. When one of these does not hold it goes to step 4, with the same answer as in the other cases. When this account is the owner's, the answer is `{own}`, and the page goes to their own page of the Artifact.
2. Two rows are looked for among the index rows of this Artifact, both only with the tenant's present restore count: the one this account has claimed; and the one with this web session's verified address, no account, and not expired. When there is only the first, that is it.
3. When there is the second, it is **claimed**: its account is changed from empty to this one, and the account name recorded with it (any part of it in the form of an email address masked as in §4 first), on the condition that the account is still empty and the share ID still the one read, so of two accounts coming at once only one succeeds. When no row was changed, or the unique constraint on (tenant, Artifact, account) was met, it starts again from step 2: the same account may have two tabs open, or have signed in with two addresses, and the other one may have claimed it by now. The transaction first reads this account's row with a shared lock, and goes to step 4 when the account has been deleted; otherwise its account name could be written after the deletion. The same transaction first deletes the row this account has for this Artifact that is of no use: one with an older restore count, or whose share is no longer in force (a removal that stopped half way; the tenant is asked first). When the first row is in force it is used, and the second is left as it is.
4. Otherwise `not_found` (`share`) is reported, with `no_verified_email: true` when this session has no verified address, and then also `verify_email_url` when the deployer set the address for verifying one. When this session is of an external login and its address counts no more ("This session's address" below), `verified_email_expired: true` is given instead of these two. They say something only about this session, and are given whether the link is real or not.

When it succeeds the answer is `{view, expires_at}`: the view credential and the instant it expires.

- **Until one of the rows matches, only the control database is read**, and the owner's tenant is not opened, so an account that has the link cannot make the service open someone else's database. After it matches the view credential is given, and whether the share is in force is checked at the evaluation (§4).
- **Once claimed, only the account counts**, and the address is not looked at again: a person who changes their address goes on seeing it; when that address gets a new owner, the new one does not.
- **The relay page calls it by itself once open**, so opening an address claims: another site can lead somebody there, and the sharer then sees their account name.
- **This session's address** is the one the login it was derived from gave, and counts for 12 hours from the session's redemption, however long the session lasts ([`../13-web-viewer/02-sessions.md`](../13-web-viewer/02-sessions.md) §2.3): so after an address is changed on the platform, the old one opens nothing, and names no sharer, for more than 12 hours. After that the session has no address until the person signs in again, which the page does by itself.

**When one expires**: a row never claimed cannot be opened once 30 days have passed since it was added; it is listed as `expired` and can be added again. The control database's clock decides. One that was claimed does not expire.

**What the relay page says when nothing matches**: "This page is not shared with the account you are signed in with", with which account that is, and "Sign in with another account"; to someone with no verified address, also that they have to verify one first and then come back to this link and sign in again, with a link when the deployer set the address for it ([`../06-cli.md`](../06-cli.md) §4.1 `SAVESLOT_VERIFY_EMAIL_URL`). **The title, the sharer and which address was added are not given**, not masked either; a wrong link, one removed, one expired and one never added are all told in the same words.

## 2. What cannot be shared

- **One that uses linked tables**: when any query reads a linked table, directly or through derived tables (to any depth, following the `depends_on` of their rules), sharing reports `invalid_argument` (`share_linked_table`). `tables` lists the names of these linked tables, and for one read through a derived table, which derived table. Otherwise each time the other account opened it, data would be fetched from the provider as the owner.
- **One whose share hash cannot be computed now**: the referenced slot is gone, or a query does not bind; reports `invalid_argument` (`share_unavailable`).

When a linked table comes into use only after sharing, by a change to a query or to a derivation rule, the share hash changes with it and the share is paused; resuming it is rejected as above.

## 3. The share hash

A share records the **share hash** of the moment it was added or resumed. It has a version number, and covers everything that decides which data the other account can get:

| Covers | Notes |
|---|---|
| `queries` and `params` | Compared byte by byte after normalization, normalized as in [`../04-contract.md`](../04-contract.md) §18 |
| The bound columns of each query | "Bound columns" as in [`02-blocks.md`](02-blocks.md) §1, counting only the blocks given to the other account: action blocks and blocks with `hidden` do not count (§4) |
| The table IDs and field IDs they resolve to | The same name now meaning something else counts as a change |
| The definition of each referenced table | Taken from the slot's current compiled schema. For a derived table, with everything upstream in its `depends_on`, to any depth |
| The slot's time zone | It decides which day a piece of data falls on |

**A table's definition** means the parts that decide what its data means and which values it takes: the kind of table; each field's ID, name, type, unit, precision, enum values, whether it is required, and which table a `ref` field points to; the time fields, the time granularity and the entity key of a state table; a derivation rule's SQL and version. A change to any of them pauses the share, and so does adding a field. Descriptions, aliases, examples and display names **do not count**, and neither do the external key, the duplicate keys and the bounds on values, which only govern writes: they do not change what existing data means, and an Agent rewording a description should not stop a share. Display names are given to the other account with the columns, and like the title, the new ones are shown at once.

**It is compared at every evaluation, and checked once more at the end**:

1. One revision is read, and this evaluation's comparison, queries and blocks given all use it.
2. The slot's schema version is noted, and the share hash computed and compared with the share's. When it does not match, or cannot be computed, the share is **paused** and no query runs.
3. The queries run.
4. Before a result is handed over or "nothing changed" is answered, the schema version and the share are read again. When the schema version has changed, the result is dropped and it starts again from step 1, once; when it changes again, `unavailable` (`busy`) is reported. When the share was withdrawn, is gone, or now records another hash, nothing is handed over either.

Step 4 is there because each query binds again by name ([`03-evaluation.md`](03-evaluation.md) §4): when the schema switches between two of them, the same name may already mean another field.

**Paused is not a stored state**: when the Artifact and the table definitions go back to content that matches, the share goes on by itself. Otherwise the owner **resumes** it: they look at what changed (§5) and call `artifact.share` again, naming the share ID, without an address, and sending back `acceptance`; the share then records the new share hash.

**It does not cover the title, the description, the text and the layout**. When an Agent changes them later, the other account sees the new ones at once, and the share is not paused. The text of `insight` and `text` blocks is written by an Agent and may say things that are not in the queries; the sharing dialog says so (§8). A block with text only is likewise shown at once when it is no longer hidden. A column referenced in text by `{{query.column}}` is a bound column, so a new reference pauses the share.

## 4. What the other account sees

The other account reads through `shared.evaluate`, by the share ID and not by the Artifact ID; in the viewer, the sandboxed page calls it with a view credential, which holds this share ([`07-public-links.md`](07-public-links.md) §8).

- **Given**: the name shown for the sharer (`from`, "How the sharer is shown" below; absent when there is none), the title, the description, the declarations of the parameters, the blocks (except action blocks and blocks with `hidden`), the bound columns of each query with their rows, `timezone`, the evaluation instant, and when each `insight` was written.
- **Not given**: hidden blocks and their text, queries with no bound column (not their names or numbers of rows either: they are taken out of the `based_on` of an `insight`, which may become an empty array, and a `hero` whose `query` names one is given without `query`), the SQL and the `args` of the queries, columns that are not bound, the Artifact ID, the slot ID, table IDs, `tables_changed_at`, the revision number and the list of revisions, the health status, `stale`, the records of actions, read records, and the IDs of pending items.
- **Data marks only as present or not**: when a result includes disputed (`disputed`) or unconfirmed (`awaiting`) data, it carries `marked: true`, and the block shows that it includes disputed or unconfirmed data, without a number. No other mark counts: a changed premise (`premise_changed`) and partly deleted (`partially_deleted`) appear when data is deleted elsewhere, and giving them would tell the other account of a deletion.
- **A failed query says only that it failed**: no error code and no reason code.
- **Parameters**: only the parameters and values the Spec declares are taken, checked as in [`03-evaluation.md`](03-evaluation.md) §3.

**How the sharer is shown**: as their masked email address, which the service works out; the full address is in no answer to the other account. It is the verified address of the web session that adds, and its masked form is written on the index row; when there is none it is not given, and the page says "A SaveSlot user". The `name` of the identity assertion is not used (a platform may put the full address there), and neither is the name set with `tenants.rename`.

There is one way of masking: of the part before the `@`, the first 2 characters stay when it has at least 3, and 1 when it has fewer, followed by `***`; the domain stays as it is. Unicode code points are counted, not bytes.

| Address | Shown |
|---|---|
| `lin@example.com` | `li***@example.com` |
| `li@example.com` | `l***@example.com` |
| `l@example.com` | `l***@example.com` |

**Evaluation** runs as the user principal of the owner's tenant, with the visible range narrowed to the referenced slot as always ([`03-evaluation.md`](03-evaluation.md) §2). An evaluation by the other account does not write the Artifact's health status.

**`etag`** is a keyed hash over the content given (without the evaluation instant `at`, and with `from`), with a key whose derivation includes the share ID. Every check evaluates, under the same rules as for a connection ([`03-evaluation.md`](03-evaluation.md) §7), but without `tables_changed_at`.

**Read records** are kept under the owner's user principal. The rule that a web session's reads are not recorded does not apply here: the one looking is not the owner. The read origin also carries the share ID (`share`) and the viewer ID (`viewer`). The viewer ID (`vw_…`) is random, and is the same for the shares of one address added in one tenant; it is not the user ID, and the user ID cannot be derived from it. These reads only write the read record: they **do not count as the owner having read**, do not update `last_read`, and take no part in the fallback for `ver`, `item_ver` and `sv` or in `my_last_read` ([`../04-contract.md`](../04-contract.md) section 2). They are also left out of the correction impact query, so they get no `possibly_affected` flag ([`../03-data-model/02-integrity-and-records.md`](../03-data-model/02-integrity-and-records.md) "Querying the reads a correction affects").

**Rate limits**: every request first counts towards the rate limit of the caller's own tenant, one with a share ID that does not exist too, so trying IDs is limited as well; `shared.list` counts only there. Evaluations are also limited by share: at most 1 at a time and 30 a minute for each. An evaluation takes one place among the requests in progress of the owner's tenant. Whichever limit is exceeded, the same `rate_limited` is reported without saying which, as the other account could otherwise tell that the owner is busy.

### When it cannot be seen

Judged in this order: the share, then paused or source gone, then the parameters. If the parameters came first, an error on one during a pause would say that the parameters changed.

| Case | Answer |
|---|---|
| Not signed in | Asked to sign in, by the rules of sessions; for the relay page of a link see §1 "Opening" |
| There is no such share, it is someone else's, it was withdrawn, the Artifact was deleted, or the owner's account is disabled or their tenant is being deleted | `not_found` (`share`) |
| The share is paused, or the referenced slot was removed or deleted as a whole | `{"share": "sh_…", "available": false}`; which one is not said, and no title is given |
| The owner's tenant, or the control database, cannot be read for the moment | `unavailable`, with `retry_after` |

## 5. Listing and removing

- **`artifact.shares`** gives the link and who can open it ([`07-public-links.md`](07-public-links.md) §1), the name the others see for the sharer (`shown_as`, §4), and whether people can be added, with the reason when not (`no_verified_email`), and `verified_email_expired: true` in place of `shown_as` when the caller has to sign in again first; and it lists the shares, with the address added, the other account's name when it claimed the share, the instant of adding and the state. The address is given to the owner only. When several states fit, the one higher in the table is given:

  | State | Meaning |
  |---|---|
  | `account_unknown` | The control plane has no index row for it, so whose it is is not known; most likely the other account was deleted. Nobody can use it |
  | `restored` | No longer in force because the tenant was restored from a backup; has to be added again (§7) |
  | `source_removed` | The referenced slot is gone |
  | `expired` | Not opened for 30 days; cannot be opened any more, and can be added again |
  | `paused` | The share hash does not match. Also gives `changes` and `acceptance`, sent back to resume; when it cannot be shared now (§2), the reason is given (`blocked`) instead of `acceptance` |
  | `not_opened` | The other person has not opened it yet; a wrong address shows here |
  | `active` | The other person can see it |

  A share from before the upgrade has no address, only an account name.
- **It also gives what sharing would give now** (`gives`): the columns the other account would see, by query, which are the bound columns the share hash covers (§3): those of action blocks and hidden blocks do not count, those a body refers to as `{{query.column}}` do, and a query with no bound column is not in it; and the parameters it could switch. The whole answer is worked out once, of one revision and one schema version: `gives` and every `acceptance` in it are of the same share hash, so what the owner is shown is what is given; adding, publishing and resuming still work it out again, and report `confirmation_mismatch` when it does not match. When it cannot be shared now (§2), the reason is given in place of `gives` (`blocked`), and then no `acceptance` is given at all. Exactly one of the two is given.
- **`artifact.share_preview`** gives what the other person sees when they open it, through the same code as `shared.evaluate` (§4), with `from` being `shown_as`. It does not need a share in force; its read records are kept as the owner's own reads are, without `share` and `viewer`.
- **`artifact.unshare`** removes a share, and runs directly. Removing one already removed returns the same result; when the person was added again meanwhile, so that the same viewer ID has another row now, that row is removed: otherwise someone removing from an old list would be told that it is done while the person can still see it. A person added again after every share they had in this tenant was removed has a new viewer ID, which removing from an old list does not recognise: the list read again shows that row. It is only for the people added; stopping a public link is `artifact.unpublish` ([`07-public-links.md`](07-public-links.md) §1). It also takes the shares nobody can use off the list. When the Artifact is public, the answer has `still_public: true`: the other person still sees it by the link.
- **`changes` lets the owner see what they resume**: for a changed query, the old and new SQL, `args` and `max_rows`; for a changed parameter, the old and new declaration; the bound columns added and removed; and the names of the tables whose definition changed, with what changed in each. Saying only that a query changed is not enough: with a filter taken away the columns are the same, and the other account sees more rows.
- **A removal takes effect when the application-layer transaction commits**: the share is ended first (§1), and the index row is deleted after it. When the tenant does not have the share (an adding stopped between steps 1 and 2), the index row is deleted directly, and what step 2 writes is ended by step 3. **A request that starts after the removal has returned gets no data**; an answer that passed its last check (§3 step 4) before that may still be on its way. When the tenant cannot be opened the removal fails with `unavailable`, and nothing changes.
- **A share that has ended is kept for 30 days**, and is then deleted.

What was already seen cannot be taken back.

## 6. Where it is stored

- **Shares** are in the application-layer storage of the owner's tenant, in the table `artifact_shares`: the share ID, the Artifact ID, the kind, the viewer ID, the principal who gave it and when, the share hash and what it covers, the restore count, the instant of withdrawal, and options (JSON with a version). The other person's user ID, name and address are not stored there. The kinds are `account` (this document) and `public` (public links, [`07-public-links.md`](07-public-links.md)); the rules here are only for those of `account`, and a kind that is not known is treated as no share. Shares are deleted with the Artifact.
- **The index** is in the control database, in the table `artifact_share_index`: the share ID, the address added, the other person's user ID and account name when they claimed it (both empty until then), the owner's tenant, the Artifact ID, the viewer ID, the name shown for the sharer (masked), the restore count, and the instant of adding. At least one of the address and the user ID is there, and the user ID and the account name are either both there or both empty. It is used to check who opens a link, to find the tenant, to list what is shared with an account, and to tell the owner who the other person is. It is there whether the viewer is on or off.
- **Both have to be there**. Every read by the other account checks two things: an index row for this account in the control plane, and a share in force with the same share ID in application-layer storage. Without either it is `not_found`.
- **Clearing index rows** (they hold the address and the account name). The index row is read in the control database first, and then the tenant is asked whether the share is in force:

  | The share | The index row |
  |---|---|
  | In force | Stays, an expired one too, until the owner adds it again or removes it |
  | Not in force, with an older restore count | Stays, listed as `restored` (§7) |
  | Not in force, with the current restore count, added less than 1 hour ago | Stays: it may be between the two steps |
  | Not in force, with the current restore count, 1 hour or more | Deleted |

  When the tenant cannot be opened the row stays until the next time. When an Artifact is deleted, all its index rows are deleted after the commit; the tenant's periodic cleanup compares once more and deletes those missed, those whose Artifact is gone included. An index row is always deleted by its share ID. The other way round, the cleanup ends a share in force without an index row once 1 hour has passed since it was written; this direction reads the tenant first and the index after it, the opposite of the above: the index row is always written first, so only when it is not found afterwards is there none.

**"Shared with me"** (`shared.list`) lists what was claimed: it finds the tenants by the index, checks for each entry that the share is still in force, and gives the share ID, the title, the name shown for the sharer (§4) and the instant of adding. One that is paused, or whose slot is gone, has no title and is marked `available: false`. When a tenant cannot be opened for the moment, its entry is marked `unavailable: true`. A page has at most 20 entries.

## 7. Other changes

| What happens | The share |
|---|---|
| The Artifact is deleted | Its shares are deleted in the same transaction, and its index rows after it |
| The referenced slot is removed | The other account cannot see it, and this does not come back |
| The deletion of the whole slot is confirmed | The other account cannot see it; when the deletion is cancelled in the grace period, it goes on as before |
| A privacy deletion is confirmed | From the next evaluation the content is not there, the same in the grace period as after it is carried out, and the other account is not told of a deletion. The title and text are not in the cascade ([`04-lifecycle.md`](04-lifecycle.md) §4): content retold there is still shown to the other account, and the deletion preview marks, among the Artifacts it lists, those being shared |
| The other account is disabled | The share is not touched. Its sessions end and signing in is refused, so it cannot see it; enabled again, it sees it once it has signed in. The owner's list does not show that it is disabled |
| The other account is deleted | When it is deleted, its index rows are deleted in the control database's transaction that clears the credentials, and from then on it cannot see it. Nobody can use the share that is left, and the owner's list marks it `account_unknown` |
| The owner's tenant is in the grace period of its deletion | The other account cannot see it, with the same answer as after a withdrawal; the index rows stay, and when the deletion is cancelled it goes on as before |
| The owner's tenant is deleted | The index rows are deleted in the transaction that clears the credentials ([`../02-architecture.md`](../02-architecture.md) §9 "Deleting a whole tenant (server mode)") |
| The owner's tenant is restored from a backup | Every share made before the restore is void: one whose recorded restore count differs from the present one is not accepted, and the restore flow deletes them. Otherwise a share withdrawn after the backup would come back with it. The index rows stay, so those made after the backup can be listed too: the owner's list marks them `restored`, until the same address is added again, or `artifact.unshare` takes them off; one from before the upgrade has no address, and is added anew after being removed. The index rows of an Artifact that is not there after the restore are deleted |
| The tenant database and the control database are restored together from backups of the same moment | A share withdrawn after the backup comes back, as with the revocation of a connection ([`../02-architecture.md`](../02-architecture.md) §8): nothing is left that records the withdrawal. The list of shares has to be checked after the restore |
| Only the control database is put back from an old backup | One removed after the backup does not come back: it has ended in application-layer storage, and the index row returning changes nothing. One claimed after the backup is unclaimed again: added less than 30 days ago, opening it once more with the same address is enough; after that it has to be added again. One added after the backup has no index row, so the other person cannot see it and has to be added again; the cleanup ends the old share |
| An import into an empty tenant | Brings no shares |

## 8. In effect at once

Adding, removing and resuming start from the dialog in the viewer and run directly, without the confirmation of [`../13-web-viewer/08-reverification.md`](../13-web-viewer/08-reverification.md). How the dialog works is in [`../13-web-viewer/05-browsing.md`](../13-web-viewer/05-browsing.md) §13. It has to say:

- That the other person sees live results, data written later included; that titles and text an Agent changes later are shown to them at once; that what was seen cannot be taken back.
- The name they see for the sharer (`shown_as`).
- When resuming, everything in `changes`; when a query changed, that the other person may see more rows, also when it cannot be told whether they do.

**Why a user session cannot give new access**: on a computer where the command line is signed in, an Agent running the same command acts with the person's session; by a mistake, or led by content it read, one command would give the data to someone else. The token of a console session is in the deployer's own front end, and works anywhere once taken out of it. This is what the rule stops, and not everything: an Agent that can use that computer can read the data already. A deployer's front end that offers "Share" opens `/artifacts/{artifact_id}#share` of the viewer.

**The risks that remain**:

- A script injected into the viewer could add people in the owner's place, and the access given outlives the page. What stands against it: an Artifact's content has no HTML and no scripts; the viewer's content security policy; `/web` checks `Origin` and the CSRF token; and the dialog and the head of the page always say who can see it now.
- When the address is wrong, and belongs to someone who also gets the link, that person can see it until they are removed; when the address gets a new owner within the 30 days and before it is claimed, the new one can claim it.
- When the platform marks addresses as verified that it did not verify, the check is worth nothing, so a deployer makes sure before turning that setting on ([`../02-architecture.md`](../02-architecture.md) §12 "The verified email address").

## 9. Endpoints

| Endpoint | Operation | Who |
|---|---|---|
| `GET /v1/artifacts/{id}/shares` | `artifact.shares` | The tenant user's user session |
| `DELETE /v1/artifacts/{id}/shares/{share}` | `artifact.unshare` | The same |
| `POST /web/artifacts/{id}/shares` | `artifact.share`: to add a person, `{email, acceptance}`; to resume, `{share, acceptance}` | The tenant user's web session |
| `POST /web/artifacts/{id}/shares/preview` | `artifact.share_preview`: `{params?}`, in the body as for the other evaluations | The same |
| `POST /web/shared/open` | `shared.open`: `{token}` or `{share}` | The web session of any account |
| `GET /v1/shared` | `shared.list` | Any user session |
| `POST /v1/shared/{share}/evaluate` | `shared.evaluate` | A user session of the account the share is for |

The first two and `shared.list` have the same on `/web`, called by a web session. In the viewer, what others share is evaluated by the sandboxed page with a view credential ([`07-public-links.md`](07-public-links.md) §8); `/web` has no `shared.evaluate`. `POST /v1/artifacts/{id}/shares` is still known, and always answers `insufficient_scope` (`web_session`); `artifact.share_preview` and `shared.open` have no endpoint under `/v1`. The response of an evaluation has `Cache-Control: no-store`.

## 10. A picture to share

The owner can make a picture of an Artifact and save it. It is drawn in the browser from the results the page shows, and nothing of it goes to the service. A picture that has been sent cannot be taken back, neither by unpublishing nor by removing a person.

- **What is on it**: the title, numbers and charts of the page, and at the foot the instant the results are of ("Data as of"). Numbers and charts are those the page has, from the same evaluation. Hidden blocks, results that are cut off, and results that failed are left out.
- **The code**: a picture of an Artifact that has a public link ([`07-public-links.md`](07-public-links.md)) has a QR code of that link. One of an Artifact that is not public has none, and nothing on it says where the page is. Once the link is reset or withdrawn, the code on a picture made before opens nothing.
- **Layouts**, each upright (1080 × 1440) and wide (1600 × 1000), light and dark:
  - **Number**: one number large, with one chart; where the page has no chart, with up to three more numbers.
  - **Overview**: three numbers and two charts; where the page has no number, one or two charts.
  - **Against last year**: one bar chart added up from its first day in this year on, beside the same days of the year before.
- **Which layouts are offered**: those the page has enough for. A page with a number or a chart that can be drawn has at least one; a page with neither has no picture. A picture begins with the overview, else with the number; never with "against last year", which a person has to choose.
- **Which charts**: `line`, `area`, `bar`, `stacked_bar`, `scatter`, `hbar` and `donut` ([`02-blocks.md`](02-blocks.md)). A chart whose series' names need more than two lines cannot be chosen, nor can `hbar` or `donut` with several series.
- **Against last year** is offered for `bar` with one series over `date`, when the year before has data from the same day on, and only where each bar is a day or a calendar month, as far as its dates tell: by month, all are on the first and some are one month apart; by day, they are not all a multiple of the same number of days apart within a year, and some are less than a week apart. It is not offered for bars by week, by quarter or of any other length: they do not cover the same stretch of both years. The words say what was added up ("total Jan – Nov"). The day or the month that is not over, in the time zone of the data, is left out. No percentage is given where a value is below zero or the sum of the year before is zero.
- **What stands out**: nobody can point at a picture, so in a chart with one series the largest bar, or the last point of a line, has another color and its value written beside it. The value is left out where it would be on the line.
- **What has no room**: a title that is too long ends in an ellipsis; an `hbar` chart says how many rows are left out, and does not add them up.
