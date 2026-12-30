# SaveSlot · Artifacts · 06 Sharing with a named account

English · [简体中文](../../zh-CN/spec/12-artifacts/06-sharing.md)

> Shares one Artifact with another account of the same deployment. After signing in, that account sees its live results; it does not see the SQL and cannot read the slot. Why it is designed this way is in the decision record [`viewer-and-artifacts.md`](../../zh-CN/process/decisions/viewer-and-artifacts.md) §5 (Chinese).

A **share** (`sh_…`) is the permission for one account to see one Artifact. It is not a credential: on its own it does nothing, and it is used only together with the other account's own session.

- **Who can share**: the user of the tenant, through a user session or a web session. A connection cannot, and it is not on MCP.
- **Local mode does not have it**: there is only one user; these operations report `not_in_this_version`.
- **The other account has no other access to the tenant**: nothing is written to the tenant log, and it has no principal.

## 1. How a share is made

It goes through the common flow of inviting and confirming ([`../02-architecture.md`](../02-architecture.md) §9 "Inviting and confirming"): a link is made, the other account accepts after signing in, the owner sees who accepted and confirms once more, and only then is the share made. Before that the other account sees nothing. Someone without an account first gets one in the way this deployment provides, and then opens the same link.

The time limit, the quota, withdrawing an invitation and stopping half way are those of the common flow. The kind `artifact` adds:

- **Inviting** (`artifact.share_invite`): names the Artifact; the link is given once, in the result. What cannot be shared now is rejected at once (§2).
- **Who cannot accept**: an account that can already see this Artifact; the page says "You can already see this page". The owner is rejected by the common flow.
- **The accepting page says**: the title of the Artifact (in the place marked as a name); that what is seen are live results; that the SQL and other data are not seen; that viewing is recorded and the sharer can see the records.
- **`acceptance` also includes** the Artifact ID and the share hash at that moment (§3). It is computed when the invitations are listed and again when confirming; if either changed in between, no share is made and `confirmation_mismatch` (`changed`) is reported.
- **Who can invite, list, confirm and withdraw**: the user of the tenant; the operations are in §5 and §8.
- **Already having this access** (`already_has_access`): this account has an index row for this Artifact, and that share is in force in application-layer storage. An index row with an older restore count, or left over from a withdrawal, does not count.
- **Step 1 also checks** that the Artifact is there (otherwise `not_found`, `artifact`), that it can be shared now (§2), and that fewer than 20 shares are in force (otherwise `too_many_shares`). All are checked in this step, so that a rejection does not come only in step 2 and leave it stopped half way. The result ID is the share ID, and this step writes the index row (§6).
- **Step 2** writes the share in application-layer storage. The share hash is computed again first: the revision number and the schema version are read and the hash computed, then the write transaction takes the lock of the Artifact's row and writes only when both are unchanged; otherwise it is computed again. When the hash does not match `acceptance`, nothing is written, `confirmation_mismatch` (`changed`) is reported, and the invitation has stopped half way: listing again gives the new `acceptance`, and it is confirmed once more. With this lock held it also checks once more: when this viewer already has a share in force for this Artifact under another share ID, and its index row is there too, nothing is written either, and `invalid_argument` (`already_has_access`) is reported; this happens when this invitation has expired, another one has replaced its index row (§6), and its step 2 comes to write only then. One void after a restore, and one whose index row is not there, do not count, and are ended in the same transaction before the new one is written: after the control database is put back from an old backup, a share made after the backup has no index row, the other account cannot see it, and it has to be possible to share again (§7). The index row is read only after that share was seen, not taken from before the lock: an index row is always written before its share, so when it is not found then, there is none. It is looked up by the ID of that share, not by the account and the Artifact, which would find the row just written for the new one. Failing to read the index does not mean there is none: all of it is rolled back, nothing is written or ended, and `unavailable` is reported. When `already_has_access` is reported, this invitation has stopped half way too, and is not withdrawn by itself: the other account can already see the Artifact, so the owner just withdraws it, and one not withdrawn is cleared by the scan when it expires; neither affects the share already there.
- **Recording the instant of writing** follows the common flow: with the invitation and the lock of (tenant, user) held, it is recorded only when the index row of this share ID is still there. When it is not, nothing is recorded and the share is ended; `invitation_withdrawn` is reported when the invitation was withdrawn, `invitation_used` otherwise. So a confirmation either gives access or fails plainly, and the tenant is not left with a share in force that has no index row: were the control database later put back from an old backup, it would let the other account see the Artifact again.
- **What a share ID is now**: in force, withdrawn (void after a restore counts too), or none. One already written is returned as it is now, and no second one is made; one withdrawn is rejected with `invalid_argument` (`share_withdrawn`).
- **Ending a share**: the instant of withdrawal is recorded on it, and what its hash covers is cleared. It can be redone, and there being no such share is not an error. When an invitation stopped half way is withdrawn, and when the other account is deleted, the common flow ends the share in this way, and does not only delete the index row: otherwise, if the control database were later put back from an old backup, the index row would return and the other account would see it again without a confirmation.
- **At most one**: in application-layer storage, (Artifact, viewer ID) is unique among the shares in force. The viewer ID is assigned in the transaction that writes the index row: with the (tenant, user) lock of the common flow held, the one this account already has in this tenant is used, and one is made only when there is none.

## 2. What cannot be shared

- **One that uses linked tables**: when any query reads a linked table, directly or through derived tables (to any depth, following the `depends_on` of their rules), starting to share reports `invalid_argument` (`share_linked_table`). `tables` lists the names of these linked tables, and for one read through a derived table, which derived table. Otherwise each time the other account opened it, data would be fetched from the provider as the owner.
- **One whose share hash cannot be computed now**: the referenced slot is gone, or a query does not bind; reports `invalid_argument` (`share_unavailable`).

When a linked table comes into use only after sharing, by a change to a query or to a derivation rule, the share hash changes with it and the share is paused; resuming it is rejected as above.

## 3. The share hash

A share records the **share hash** at the moment of confirmation. It has a version number, and covers everything that decides which data the other account can get:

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

**Paused is not a stored state**: when the Artifact and the table definitions go back to content that matches, the share goes on by itself. Otherwise the owner **resumes** it: they look at what changed (§5) and confirm once more (`artifact.share_confirm`, naming the share ID and sending back `acceptance`); the share then records the new share hash.

**It does not cover the title, the description, the text and the layout**. When an Agent changes them later, the other account sees the new ones at once, and the share is not paused. The text of `insight` and `text` blocks is written by an Agent and may say things that are not in the queries; the owner has to be shown this when confirming (§8). A block with text only is likewise shown at once when it is no longer hidden. A column referenced in text by `{{query.column}}` is a bound column, so a new reference pauses the share.

## 4. What the other account sees

The other account reads through `shared.evaluate`, by the share ID and not by the Artifact ID.

- **Given**: the name the sharer gave themselves (`from`, the same as in `shared.list`; absent when there is none), the title, the description, the declarations of the parameters, the blocks (except action blocks and blocks with `hidden`), the bound columns of each query with their rows, `timezone`, the evaluation instant, and when each `insight` was written.
- **Not given**: hidden blocks and their text, queries with no bound column (not their names or numbers of rows either: they are taken out of the `based_on` of an `insight`, which may become an empty array, and a `hero` whose `query` names one is given without `query`), the SQL and the `args` of the queries, columns that are not bound, the Artifact ID, the slot ID, table IDs, `tables_changed_at`, the revision number and the list of revisions, the health status, `stale`, the records of actions, read records, and the IDs of pending items.
- **Data marks only as present or not**: when a result includes disputed (`disputed`) or unconfirmed (`awaiting`) data, it carries `marked: true`, and the block shows that it includes disputed or unconfirmed data, without a number. No other mark counts: a changed premise (`premise_changed`) and partly deleted (`partially_deleted`) appear when data is deleted elsewhere, and giving them would tell the other account of a deletion.
- **A failed query says only that it failed**: no error code and no reason code.
- **Parameters**: only the parameters and values the Spec declares are taken, checked as in [`03-evaluation.md`](03-evaluation.md) §3.

**Evaluation** runs as the user principal of the owner's tenant, with the visible range narrowed to the referenced slot as always ([`03-evaluation.md`](03-evaluation.md) §2). An evaluation by the other account does not write the Artifact's health status.

**`etag`** is a keyed hash over the content given (without the evaluation instant `at`, and with `from`), with a key whose derivation includes the share ID. Every check evaluates, under the same rules as for a connection ([`03-evaluation.md`](03-evaluation.md) §7), but without `tables_changed_at`.

**Read records** are kept under the owner's user principal. The rule that a web session's reads are not recorded does not apply here: the one looking is not the owner. The read origin also carries the share ID (`share`) and the viewer ID (`viewer`). The viewer ID (`vw_…`) is random, and is the same for the shares one account has in one tenant; it is not the user ID, and the user ID cannot be derived from it. These reads only write the read record: they **do not count as the owner having read**, do not update `last_read`, and take no part in the fallback for `ver`, `item_ver` and `sv` or in `my_last_read` ([`../04-contract.md`](../04-contract.md) section 2). They are also left out of the correction impact query, so they get no `possibly_affected` flag ([`../03-data-model/02-integrity-and-records.md`](../03-data-model/02-integrity-and-records.md) "Querying the reads a correction affects").

**Rate limits**: every request first counts towards the rate limit of the caller's own tenant, one with a share ID that does not exist too, so trying IDs is limited as well; `shared.list` counts only there. Evaluations are also limited by share: at most 1 at a time and 30 a minute for each. An evaluation takes one place among the requests in progress of the owner's tenant. Whichever limit is exceeded, the same `rate_limited` is reported without saying which, as the other account could otherwise tell that the owner is busy.

### When it cannot be seen

Judged in this order: the share, then paused or source gone, then the parameters. If the parameters came first, an error on one during a pause would say that the parameters changed.

| Case | Answer |
|---|---|
| Not signed in | Asked to sign in, by the rules of sessions |
| There is no such share, it is someone else's, it was withdrawn, the Artifact was deleted, or the owner's account is disabled or their tenant is being deleted | `not_found` (`share`) |
| The share is paused, or the referenced slot was removed or deleted as a whole | `{"share": "sh_…", "available": false}`; which one is not said, and no title is given |
| The owner's tenant, or the control database, cannot be read for the moment | `unavailable`, with `retry_after` |

## 5. Listing and withdrawing

- **`artifact.shares`** lists the invitations of one Artifact that have not become shares (with the states of the common flow, `used` and `withdrawn` not listed; an accepted one carries the short code `code`) and its shares, with the other account's name, the instant of confirmation and the state:

  | State | Meaning |
  |---|---|
  | `active` | The other account can see it |
  | `paused` | The share hash does not match. Also gives `changes` and `acceptance`, sent back to resume; when it cannot be shared now (§2), the reason is given (`blocked`) instead of `acceptance` |
  | `source_removed` | The referenced slot is gone |
  | `restored` | No longer in force because the tenant was restored from a backup; has to be shared again (§7) |
  | `account_unknown` | The control plane has no index row for it, so whose it is is not known; most likely the other account was deleted. Nobody can use it |

- **It also gives what sharing would give now** (`gives`): the columns the other account would see, by query, which are the bound columns the share hash covers (§3): those of action blocks and hidden blocks do not count, those a body refers to as `{{query.column}}` do, and a query with no bound column is not in it; and the parameters it could switch. The whole answer is worked out once, of one revision and one schema version: `gives` and every `acceptance` in it are of the same share hash, so what the owner is shown is what they confirm. A confirmation still works it out again, and one that does not match reports `confirmation_mismatch`. When it cannot be shared now (§2), the reason is given in place of `gives` (`blocked`), and then no `acceptance` is given, not for an accepted invitation either. Exactly one of the two is given.
- **`artifact.unshare`** withdraws a share, or an invitation that has not become one. It runs directly, without verifying again. Withdrawing one already withdrawn returns the same result. It also takes shares in the last two states off the list.
- **`changes` lets the owner see what they confirm**: for a changed query, the old and new SQL, `args` and `max_rows`; for a changed parameter, the old and new declaration; the bound columns added and removed; and the names of the tables whose definition changed, with what changed in each. Saying only that a query changed is not enough: with a filter taken away the columns are the same, and the other account sees more rows.
- **A withdrawal takes effect when the application-layer transaction commits**: the share is ended first (§1), and the index row is deleted after it; the whole order, and what is done when the tenant does not have the share, are in [`../02-architecture.md`](../02-architecture.md) §9 "Inviting and confirming", "The kind". **A request that starts after the withdrawal has returned gets no data**; an answer that passed its last check (§3 step 4) before that may still be on its way.
- **A withdrawn share is kept for 30 days**, only so that a confirmation sent again is rejected, and is then deleted. An invitation expires after 7 days and cannot be confirmed once expired, so after 30 days there is none left to send again.

What was already seen cannot be taken back.

## 6. Where it is stored

- **Shares** are in the application-layer storage of the owner's tenant, in the table `artifact_shares`: the share ID, the Artifact ID, the kind, the viewer ID, the principal and instant of confirmation, the share hash and what it covers, the restore count, the instant of withdrawal, and options (JSON with a version). The other account's user ID and name are not stored there. The kinds are `account` (this document) and `public` (public links, [`07-public-links.md`](07-public-links.md)); the rules here are only for those of `account`, and a kind that is not known is treated as no share. Shares are deleted with the Artifact.
- **The index** is in the control database, in the table `artifact_share_index`: the share ID, the other account's user ID, its account name when it accepted, the owner's tenant, the Artifact ID, the viewer ID, the restore count, and the instant the row was made. (Owner's tenant, Artifact, other account's user) is unique: when step 1 of a confirmation writes a new row it replaces the old one and keeps its viewer ID; the old share is no longer in force by then (one in force is refused by the checks), so no access is lost. When an invitation stopped half way is confirmed again, the share ID stays the same and step 1 rewrites this row too, with the restore count as it is now: with the old one kept, the share would be wrongly listed as `restored` once withdrawn. Whether the share was written is not recorded here, only on the invitation: two records of it could disagree. The index is used to find the tenant, to list what is shared with an account, and to tell the owner who the other account is. It is there whether the viewer is on or off.
- **Both have to be there**. Every read by the other account checks two things: an index row for this account in the control plane, and a share in force with the same share ID in application-layer storage. Without either it is `not_found`. The index is written first and the share after it, so when it stops in between, the other account sees nothing; withdrawing an invitation stopped half way deletes the index row first, from when there is no access, and the share is ended after it (§1).
- **Clearing index rows** (they hold the other account's name). The index row is read in the control database first, together with the invitation whose result ID it is, and then the tenant is asked whether the share is in force:

  | The share | The invitation | The index row |
  |---|---|---|
  | In force | Any | Stays |
  | Not in force, and the index row has an older restore count | The instant of writing recorded, or no such invitation | Stays, listed as `restored` (§7) |
  | Not in force | No instant of writing recorded, with an older restore count too | Stopped half way: stays. Withdrawing it, and settling it after it expired, are the common flow's, which deletes the index row with it |
  | Not in force, and the index row has the current restore count | The instant of writing recorded, or no such invitation | Left over from a withdrawal: deleted |

  The order must not be reversed: with the tenant asked first and the invitation read after it, a step 2 finishing in between would make a share just in force look left over. No such invitation never means stopped half way: an invitation stopped half way is deleted only once it is dealt with ([`../02-architecture.md`](../02-architecture.md) §9 "Inviting and confirming"). When the tenant cannot be opened the row stays until the next time. A read judges by this table; when an Artifact is deleted, all its index rows are deleted after the commit; the tenant's periodic cleanup compares once more and deletes those missed, those whose Artifact is gone included. An index row is always deleted by its share ID, never by the account and the Artifact: an expired invitation can still be withdrawn after its index row was replaced, and deleting by those would delete the new one's.

**"Shared with me"** (`shared.list`) finds the tenants by the index, checks for each entry that the share is still in force, and gives the share ID, the title, the name the sharer gave themselves and the instant of confirmation. One that is paused, or whose slot is gone, has no title and is marked `available: false`. When a tenant cannot be opened for the moment, its entry is marked `unavailable: true`. A page has at most 20 entries.

## 7. Other changes

| What happens | The share |
|---|---|
| The Artifact is deleted | Its shares are deleted in the same transaction, and its index rows after it |
| The referenced slot is removed | The other account cannot see it, and this does not come back |
| The deletion of the whole slot is confirmed | The other account cannot see it; when the deletion is cancelled in the grace period, it goes on as before |
| A privacy deletion is confirmed | From the next evaluation the content is not there, the same in the grace period as after it is carried out, and the other account is not told of a deletion. The title and text are not in the cascade ([`04-lifecycle.md`](04-lifecycle.md) §4): content retold there is still shown to the other account, and the deletion preview marks, among the Artifacts it lists, those being shared |
| The other account is disabled | The share is not touched. Signing in and its sessions are refused, so it cannot see it; enabled again, it goes on as before. The owner's list does not show that it is disabled |
| The other account is deleted | When it is deleted, its index rows are deleted in the control database's transaction that clears the credentials, and from then on it cannot see it. Nobody can use the share that is left, and the owner's list marks it `account_unknown` |
| The owner's tenant is in the grace period of its deletion | The other account cannot see it, with the same answer as after a withdrawal; the index rows stay, and when the deletion is cancelled it goes on as before |
| The owner's tenant is deleted | The index rows are deleted in the transaction that clears the credentials ([`../02-architecture.md`](../02-architecture.md) §9 "Deleting a whole tenant (server mode)") |
| The owner's tenant is restored from a backup | Every share made before the restore is void: one whose recorded restore count differs from the present one is not accepted, and the restore flow deletes them. Otherwise a share withdrawn after the backup would come back with it. The index rows stay, so those made after the backup can be listed too: the owner's list marks them `restored`, until the Artifact is shared with the same account again, or `artifact.unshare` takes them off. The index rows of an Artifact that is not there after the restore are deleted |
| The tenant database and the control database are restored together from backups of the same moment | A share withdrawn after the backup comes back, as with the revocation of a connection ([`../02-architecture.md`](../02-architecture.md) §8): nothing is left that records the withdrawal. The list of shares has to be checked after the restore |
| Only the control database is put back from an old backup | A share withdrawn after the backup does not come back: it has ended in application-layer storage, and the index row returning changes nothing. One made after the backup has no index row, so the other account cannot see it and it has to be shared again; the old one is marked `account_unknown` |
| An import into an empty tenant | Brings no shares |

## 8. Verifying again

Started from a web session or a console session, inviting and confirming have to be verified again outside the page ([`../13-web-viewer/08-reverification.md`](../13-web-viewer/08-reverification.md)); a user session signed in on the command line runs them directly. Withdrawing does not need it.

| Operation | The confirmation page states |
|---|---|
| `artifact.share_invite` | Which Artifact, which slot it uses, which columns the other account will see, which parameters it can switch; that after the other account accepts, it takes effect only when confirmed once more |
| `artifact.share_confirm` | The same, and the account that accepted with the short code (`code`, the same as on the page where it was accepted, so that the two can compare it elsewhere), saying to refuse when it is not the person meant. When resuming a paused share, also everything in `changes`, with the old SQL above the new; when a query changed, that the other account may see more rows |

Both state three things: the other account sees live results, data written later included; titles and text an Agent changes later are shown to the other account at once; what was seen before a withdrawal cannot be taken back.

Of an invitation, the recorded parameters hold only the ID and `acceptance`; the account name and the short code are read when shown. The link is shown once, on the result page of the invitation. If it was not copied, that invitation is withdrawn and another made.

## 9. Endpoints

| Endpoint | Operation | Who |
|---|---|---|
| `GET /v1/artifacts/{id}/shares` | `artifact.shares` | The tenant user's own session |
| `POST /v1/artifacts/{id}/shares` | `artifact.share_invite` | The same |
| `POST /v1/artifacts/{id}/shares/confirm` | `artifact.share_confirm`: `{invitation, acceptance}`; to resume a paused share, `{share, acceptance}` | The same |
| `DELETE /v1/artifacts/{id}/shares/{share or invitation}` | `artifact.unshare` | The same |
| `GET /v1/shared` | `shared.list` | Any user session |
| `POST /v1/shared/{share}/evaluate` | `shared.evaluate` | A user session of the account the share is for |

`DELETE` tells the two by the prefix: `sh_` is a share, `in_` an invitation. `/web` has the same set, called by a web session. A deployer's own front end uses the `/v1` set; the accepting page is on the service origin and is common to both front ends. In the viewer, the other account's page is `/shared/{share}`. The response of an evaluation has `Cache-Control: no-store`.
