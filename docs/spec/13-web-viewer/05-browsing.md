# SaveSlot · Web viewer · 05 Browsing and the steps that need a person

English · [简体中文](../../zh-CN/spec/13-web-viewer/05-browsing.md)

What a web session reads when a person browses their slots and data, which of its calls write, and how the steps that need a person go: confirming, deciding conflicts, reverting, and a deletion's preview, confirmation and cancellation. Pages, navigation and visual design are not specified here ([`README.md`](README.md)); managing connections and slots is in §11, sharing in §13, and how the service handles the operations that need confirmation is in [`08-reverification.md`](08-reverification.md).

## 1. What is read

Every page reads through the operations of the "What it does" table in [`README.md`](README.md), on `/web` with the semantics of `/v1` ([`02-sessions.md`](02-sessions.md) §3). By what is shown:

| What is shown | Operation and parameters |
|---|---|
| The slots, each with its number of rows and of open pending items | `catalog` (`list`, `counts: true`) |
| A slot's tables and fields, with their display names | `catalog` (`list`, then `table`); `label` is picked by the page's language (03-data-model/07-schema-evolution.md "Display names") |
| A table's records: a page of them, filtered and sorted | `query` with `where`, `order`, `limit` and `cursor` |
| One record | `query` with `row` (event and timeless tables) or `entity` (state tables) |
| A record's history | `history` (`timeline`; `as_of` for how it was at a moment) |
| A record's source data | `sources` (`get`): its text and what it produced (at most 50, with the total) |
| Pending items: the list | `pending` (list, `summary: true`) |
| Pending items: one item | `pending` (details) |
| The read audit | `reads.list` |
| The connections, with their scope, slot range and last use; one issued soon after the person signed in, without a confirmation (`issued_via`, [`08-reverification.md`](08-reverification.md) §2.1), says so, and to revoke it when it is not recognized | `connections.list` (what is done with one: §11) |

A page reads only what it shows; a list does not fetch each item's details to fill itself.

**Who did it**: wherever a principal is shown (`Actor`, [`../04-contract-types.md`](../04-contract-types.md) §1.6), the user signed in is written "You", not by name or ID; they are told by the user ID, not by the name, in both modes. Any other principal is written as `Actor.name` gives it. What the user's own connections wrote still carries the connection's name: which agent wrote it has to be visible.

## 2. Reads and the read record

- **A web session's reads are not in the read record, and past reads are not taken as seen**: none of the reads of §1 writes `read_log` or updates `last_read`, and none falls back on an earlier read ([`02-sessions.md`](02-sessions.md) §1) (03-data-model/02-integrity-and-records.md "The read record"). The person reads their own data; the read record keeps what connections read, and what a user session reads on the command line or the API. Where the deployer turns call records on, in server mode, they show the deployer when a web session called which operation, not what it read; the user does not see them, and local mode has none ([`../02-architecture.md`](../02-architecture.md) §9 "Call records").
- **A list carries no values**: `pending` with `summary` gives each item's fields, number of changes or the size of a deletion, never a value. `item_ver` is given only by an item's details ([`../04-contract.md`](../04-contract.md) section 2), so only then can the page offer its decisions; nothing on `/web` falls back on an earlier read ([`02-sessions.md`](02-sessions.md) §1).
- **The read audit page** lists what connections and the user session read; it does not include what the person looked at in the viewer, and says so. Filtered by slot, it says that the lists and searches made before 0.7.0 that did not record their slots ([`../04-contract.md`](../04-contract.md) section 17 `reads.list`) are not in it.
- **A page does not read again by itself** (§7).

## 3. Data marks and the items behind them

- **Every value shown carries its marks**, as the row gives them (04-contract-types.md `Marks`; `InputMarks` on a derived row): disputed, awaiting confirmation, flagged, corrected, revoked, partially deleted, pending deletion, and the marks of a referenced row. `possibly_affected` (and its count in `marks_summary`) is worked out from what a caller read and is not given on `/web` ([`02-sessions.md`](02-sessions.md) §1). A page does not drop a mark, nor merge marks of different kinds into one.
- **A value a deletion took is not shown as an empty one**: where a row marked partially deleted does not give a field (an empty value is given as `null`), the page says that the value was deleted; in a record as it was at a moment, not where the field may have been added since. It says the same of a start or an end such a row does not give, and does not show it as open.
- **A mark that names an item links to it**: `disputed`, `awaiting`, `flagged` and `pending_deletion` link to the details of their `item`; a derived row's `InputMarks.items` link to theirs. The link uses the item's ID (§8).
- A linked table's row is marked `linked`; it names no item and links to none.

## 4. No edits to data

- No page edits a cell, adds a record or removes one. Agents and programs write data; to change a record, a person tells an Agent to ([`README.md`](README.md)).
- The only writes are `resolve` (§5) and `delete` (§6), and the Artifact operations that change an Artifact (`artifact.update`, `artifact.restore`, `artifact.delete`; [`../12-artifacts/`](../12-artifacts/)), recorded under the user principal with `via` as `call` ([`02-sessions.md`](02-sessions.md) §1). `deletion_preview` writes nothing to the data: it gives the code that `delete` confirms.

## 5. Confirming, deciding conflicts, reverting

- An item's details give its decisions (`decisions`), and the page offers those only. A decision is sent with `resolve`, carrying the `item_ver` of the details shown: on `/web` nothing falls back on a read ([`02-sessions.md`](02-sessions.md) §1). When the impact preview of a `schema_change` item carries `source_deletion_lost`, the page says before the confirmation of which tables a source that recorded something there can then no longer be deleted, with anything it recorded in other tables, and that what is to go is deleted first, waiting until that deletion has run; after the confirmation it says so again from the receipt.
- **A decision the item gives only to a user session** (`user_session_only`) is not taken from the viewer: `resolve` refuses it to a web session ([`02-sessions.md`](02-sessions.md) §3). The page shows the item, and where to decide it: in server mode its `confirm_url`, the service origin's own confirmation page; in local mode the command line (`saveslot pending resolve <pi_…> <decision>`).
- When the item changed since, `resolve` answers `confirmation_mismatch` with `current`, the item's details at that moment; the page shows them and asks again, and does not resend the decision by itself. An item closed since answers `item_closed`.
- These steps take no re-verification: deciding is what the viewer is for (decision record [`viewer-and-artifacts.md`](../../zh-CN/process/decisions/viewer-and-artifacts.md) (Chinese), §2, "Residue").

## 6. Deleting: preview, confirmation, cancellation

- **By source data** (a privacy deletion): the page shows `deletion_preview`'s result before anything is deleted: the rows affected, the sources, the Artifacts that read them, and `grace_until`, when the grace period would end, with what ends the way back before it: a write to a row the deletion changes. Where another deletion of the same row ends it sooner (`cancellable_until`), the page counts down to that time instead, links that deletion, and gives when the content is erased apart from it. Once that time has come, it says so, and that the other deletion is being carried out, in place of the countdown; the page of the open item is read again at growing intervals, not while it is hidden, until the service says what became of it, and keeps the button for as long as the service offers it. The receipt and the open item say the same; one that can no longer be cancelled (`uncancellable`) says so with the reason and when the content is erased, and has no button to cancel. A cancellation that did not go through (`uncancelled`) says first that the deletion is not cancelled and when it is carried out, then which others to cancel first where that may help, each with a link, and then the service's message. A source waiting to be deleted gives the same time, or says that the deletion can no longer be cancelled; past its expiry and not yet carried out (`overdue`), it says that the grace period has ended. The person confirms with `delete`, carrying the preview's `dc_`. During the grace period the deletion's item offers `cancel` through `resolve`; its details list the sources and rows it deletes (at most 50 of each), and the deletions to cancel before it (`cancel_first`), each with when it is due, until when it can be cancelled where that is sooner, or that it can no longer be, and a link to its item; after a cancellation the page lists the same way those left on the same or connected rows (`still_pending`), and the rows it brought back that another deletion had taken, with the fields that have a value again (`came_back`).
- The preview and the confirmation take no re-verification; the grace period is the safeguard.
- **A whole slot's deletion** is not done from the viewer: `deletion_preview` and `delete` of a whole slot, with `immediate` or without, are refused to a web session ([`02-sessions.md`](02-sessions.md) §3), as the viewer could not cancel it (03-data-model/03-deletion.md "Deleting a whole slot").
- A slot frozen by a whole slot's deletion does not exist for the viewer, as for any caller (03-data-model/03-deletion.md "Deleting a whole slot"): its pages answer as for a slot that never existed (§8).

## 7. Reading again after a change

The viewer learns of changes through `activity` on `/web`, with the limits and rules of [`02-sessions.md`](02-sessions.md) §3. When an entry names a table a browsing page shows, or the slot of the pending items it lists, the page says that newer data may be there and reads again only when the person asks. Artifact pages follow their own rule ([`02-sessions.md`](02-sessions.md) §3).

A page's long poll counts toward the bound on the user's sessions together ([`02-sessions.md`](02-sessions.md) §3); a `rate_limited` (`busy`) answer is tried again after its `retry_after`.

## 8. Page addresses

Pages have fixed addresses built from IDs only, so a link an Agent gives keeps working after a rename:

| Page | Address on the viewer origin |
|---|---|
| A slot | `/slots/{slot_id}` |
| A table | `/slots/{slot_id}/tables/{table_id}` |
| A record | `/slots/{slot_id}/tables/{table_id}/rows/{id}`: `id` is the row ID (`r_…`) or the entity ID (`e_…`) |
| A pending item | `/pending/{item_id}` |
| An Artifact | `/artifacts/{artifact_id}` ([`01-origins.md`](01-origins.md)) |
| Shared with me | `/shared` (§13) |
| Opening an Artifact someone else shares: the relay page | `/shared/open` ([`../12-artifacts/07-public-links.md`](../12-artifacts/07-public-links.md) §8) |
| The sharing dialog | `/artifacts/{artifact_id}#share` (§13) |

- Names are only shown, never part of an address. `table_id` comes from `catalog`.
- The filters, the order, the page, the place scrolled to and the record open beside the list of a table's records are not in its address, as a filter carries values. They are kept in the browser's history entry (`history.state`), so going back from a record finds the list as it was; an address given to someone else opens the table without them. The entry says whose it is, and another person who signs in in the same tab does not find them by going back. A page that leaves to sign in again keeps them for its return ([`02-sessions.md`](02-sessions.md) §2.3).
- A slot, table, record or item that was removed, is frozen, is outside what the session can see, or never existed is answered by the same "not found" page; the page does not say which.

## 9. Residue

What a web session that is not the person's (a stolen cookie in server mode, or a script injected into a viewer page) can do with this chapter's operations, beyond the Artifacts released first:

- **Read**: every slot's data, its history and source data, the pending items, the read audit and the connections, as the user can. It leaves no read record (§2); in server mode, where the deployer turned call records on, the deployer sees which operations were called, and otherwise nothing is left but the moment it last called `activity` (`activity_last_seen`) and, in server mode, a `confirmations` row for each `confirm_url` issued.
- **Decide**: confirm, reject, decide conflicts and revert, except the decisions given only to a user session (§5).
- **Delete by source data**, and cancel such a deletion. A confirmed deletion has its grace period, during which the person can cancel it from the viewer or the command line (§6).
- **Change two names** (server mode, `tenants.rename`): the one the user gave themselves (§13), and the tenant's, which the people invited as members see. The pages change only the first; the session can change both. They can be changed back, and give no data.
- **Share an Artifact** (server mode): adding people, publishing, resetting the link and resuming take effect at once. The access given outlives the session, until the owner removes or stops it; the dialog and the head of the page always say who can see it (§13, [`../12-artifacts/06-sharing.md`](../12-artifacts/06-sharing.md) §8).
- **Not**: a whole slot's deletion (§6), the decisions given only to a user session (§5), anything that needs re-verification, or any call on `/v1` ([`02-sessions.md`](02-sessions.md) §1).

The defences are those of the viewer as a whole: the viewer origin apart from the service origin, its content security policy ([`01-origins.md`](01-origins.md)), and a web session voided with the login it came from ([`02-sessions.md`](02-sessions.md) §2.3).

## 10. Drawers and dialogs

What opens over a page (a source's details, a deletion, an Artifact's revisions, health, layout and deletion, a step of management) is modal, for the keyboard and a screen reader too: opening it moves the focus into it; until it closes nothing of the page behind can be reached; closing it returns the focus to what opened it (to the menu's button, when that was an item of a menu). When one is open over another this holds for the one on top, and closing that returns to the one below. Escape closes the one on top, except the layout editor, which holds an edit that is not saved.

## 11. Managing connections and slots

A connection is revoked, renamed or narrowed from its row in the list of connections, and an empty slot is removed from its own page. What the service takes is in [`02-sessions.md`](02-sessions.md) §3.2.

- **Each step is asked about once**, in a dialog that says what follows from it. Revoking a connection and removing a slot say that they cannot be undone. Removing a slot also says that a connection which reaches only this slot then sees nothing, and does not get a slot created later with the same name.
- **A revoked or disabled connection has no buttons**: it gives no access, so there is nothing to manage on it here; renaming it is left to the command line.
- **No button that is certain to be refused**: a connection that sees a single slot or none is not narrowed; a slot that has rows or open items now has no button to remove it. A slot with neither now may still have had records: the service judges it, and the page says what the refusal means.
- **Narrowing** offers the slots in the range, for a connection with all slots every slot there is, and says that a slot created later is then not seen. It does not send an empty choice. It says that a slot waiting to be deleted is taken out as well, and names the command that gives it back.
- **When a step is done** the page says so, moves the focus there, and reads the list again; after a slot is removed it goes to the list of slots, which says so.

### Operations that need confirmation

Issuing a connection and widening a slot range are asked for in the list of connections; changing a policy, on the page of that slot; exporting, in the list of slots, since it is of the whole account and not of one slot. The page can only ask: the service records the operation, and it is carried out once the person confirms it outside this page ([`08-reverification.md`](08-reverification.md)).

- **Before asking**, a dialog says what is to be done, what follows from it, and that this step does not carry it out yet: it is confirmed elsewhere.
  - **Issuing**: it begins by saying that this token is for a program of the person's own (a connector, a script), and that an existing agent is connected with `saveslot connect` or by authorizing it from there, not here. The person gives the name, the scopes and the slot range; no scope or range is chosen beforehand, and without a range it cannot be sent, since a request without `slots` means all. Each scope has a sentence on what it allows; "all" says that it includes slots created later. It says that the new token is shown once, where the operation is confirmed, and that this page does not get it.
  - **Widening**: only the slots outside the range are offered to be added, and "all". One step does not both add and take away; taking away is narrowing. When slots are added, it says as narrowing does that a slot waiting to be deleted is taken out as well, and names the command that gives it back; with "all" it need not.
  - **Changing a policy**: the present policy is shown, and only the keys that were changed are sent; without a change it cannot be sent. Each change says what then no longer passes a person, or what a person has to confirm from then on.
  - **Exporting**: it says that the export has the data and the source data in full of every slot, without what waits to be deleted, Artifacts and the read records, and that the file is given where the export is confirmed, not on this page. The page sends no parameters.
  - **Where it cannot be confirmed in the browser** (`confirms_in_browser` is `false`, [`02-sessions.md`](02-sessions.md) §5): each of the four says so before its first field, with `saveslot approve` to copy. It can be asked for all the same, as the command line carries it out.
- **Worked out from the latest state**: widening, narrowing and changing a policy each send the whole new value (`slots` is the full range, `auto_apply` the full set), and the service records the state at the moment of asking, so it cannot tell that the page showed an older one. The range or the policy is therefore read again when the dialog opens, and what is sent is worked out from that; when it cannot be read, nothing can be sent. Worked out from a list read earlier, it would leave out a slot the command line has just added, or undo a change of the policy made elsewhere.
- **Narrowing may need confirmation too**: when the range has become smaller by the moment of the write, so that the new one widens it, the service records it and does not carry it out ([`08-reverification.md`](08-reverification.md) §3.1). The page shows it as waiting, as below, and not as an error. Narrowing therefore sends an `Idempotency-Key` too.
- **What waits is shown on the page it was asked for on**, above the list or the policy, each on its own, with no notice across the site. Each says which operation it is, when it expires, and that after a reload it is no longer shown here but still waits until it expires, and where to go:
  - When the answer has a `confirm_url`, a link the person opens, in a new tab; the page does not go there by itself and does not embed it. Beside the link it says first that confirming takes signing in once more. There is no link where it cannot be confirmed in the browser: one asked for by mistake is then refused on the command line (`--reject`), or left to expire.
  - It always says that `saveslot approve` can be run in a terminal, and does not spell out a command with arguments.
- **While it waits**, the page asks for the state every few seconds (`GET /web/confirmations/{id}`). It stops while it is not visible or the person is on another page, and asks at once when they are back; it stops at a final state. When asking fails it says that the state is not known, and does not take it as rejected or expired.
- **What it says of each state**. A state changes by itself, not by what the person just did: it is written so that a screen reader announces it, and the focus is not moved.
  - **Executing**: "Being carried out, no result yet"; it cannot be asked for again meanwhile.
  - **Executed**: what was done, and the lists it concerns are read again. After issuing, it reminds the person that the token is where the operation was confirmed, and that one not saved is dealt with by revoking the connection and issuing another. An export counts as executed once its stream starts: "The download has begun; whether the file is whole is said where you confirmed it, by the browser or the terminal." It does not say that the export is done.
  - **Failed**: "No successful result came back, but it may have taken effect. Look at the list of connections before asking again." For issuing it adds: when the connection is in the list and its token was not seen, revoke it and issue another. For a policy it names the present policy; an export has no list to look at: "Look at the file that was written". It says that the reason, if there is one, is where the operation was confirmed: the page does not get it, and an operation cut off while it was carried out has none.
  - **Rejected, expired, voided**: that it was not carried out, and can be asked for again.
  - **Not found** (`not_found`: the local service was restarted, or it is past the time it is kept): that the result is not known, and to look at the list, the present policy or the file that was written first. It is not taken as expired.
- **It does not ask again by itself**: only when no answer came is the request retried, with the same `Idempotency-Key`. Once there was an answer, the person asking again uses a new key.
- **Asking is answered `rate_limited` (`quota`)**: there may be too many requests, or too many operations waiting for confirmation, and the answer does not tell which. The page says both: to try again after `retry_after`, and that `saveslot approve` in a terminal lists the operations that wait, where confirming or refusing some of them makes room.
- **Leaving the page** does not cancel it: on coming back in the same tab it is still shown. Signing out voids what still waits; what is being carried out goes on to its end. When there is such an operation, the page says so when signing out, each as it stands.

## 12. The time zone of what is shown

- **A slot's content and its history are shown in the slot's time zone**: the instants in the fields of its records (in a table, on a record's page, in an Artifact's blocks, in what a pending item proposes), the start and end of a state table kept by instant, a linked table's earliest and latest time, and in a record's history when a change was recorded, who read it when, and how it was at a moment. It is the zone in which a day is counted, in which the service reads a moment given without an offset ([`../04-contract.md`](../04-contract.md) section 4), and which the results of `history` name (`timezone`). A moment copied from a record's history into "how it was at" is therefore the same moment.
- **Every other instant is shown in the time zone of the reader's device**: when a pending item was opened and resolved, until when something can be cancelled or decided, when source data was recorded and stated, when a connection was made and last used, the list of reads, when an Artifact, a revision of it or one of its `insight` blocks was written, the moment an Artifact was evaluated at, when the tables it uses last changed.
- **A date is never converted**: a `date` field, the day a query groups by, the start and end of a state table kept by day.
- **The offset is the one the zone has at the instant shown**, not the one it has now: it changes over the year where there is daylight saving time.
- **The page says which zone it is** when the device's time zone and the slot's are not the same by name. A line before the content names the slot's zone as that of the data and, when the page also has instants of the other kind, the device's as theirs. The line is text, enough by itself on a touch screen and for a screen reader; hovering over an instant only adds the whole of it, with its offset. When the two are the same, nothing is added; nor is it on a page that is not about one slot (the pending items' list, the connections, the list of reads), where every instant is in the device's.
- **A deadline carries its zone beside it** when the two are not the same: read in the wrong zone, it would be missed.

## 13. Sharing

Server mode only. The rules are in [`../12-artifacts/06-sharing.md`](../12-artifacts/06-sharing.md); this is what the pages do.

### One's own name

**A dialog opened from the account's name in the header** shows the name the user gave themselves (`user_name`, [`../04-contract-types.md`](../04-contract-types.md) §1.6), to change or clear. It is read again when the dialog opens, and when it cannot be read nothing can be sent. The dialog says that it stands in one's own records, for the connections that can read them, and that it may be left empty. It is not what the others see when an Artifact is shared (below).

### Sharing one's own Artifact

**One dialog**, opened from the Artifact's page, at the address `/artifacts/{artifact_id}#share`; every "Share" elsewhere leads here. The address only opens the dialog: anything else in the fragment is ignored, so no address is filled in and "public" is not chosen beforehand. In order, the dialog has:

1. **Adding a person**: a field for an email address and "Add". Below it, who the other person will see as the sharer (`shown_as`; when absent, "A SaveSlot user"), and "See what they will see" (`artifact.share_preview`). In a deployment that cannot add people by address (`can_add` is `false`), the reason stands here and there is no field, so that nobody learns it only after filling one in. With `verified_email_expired`, the page signs in again before anything is typed ([`02-sessions.md`](02-sessions.md) §2.3).
2. **Who can see it now**: the owner first, then one line for each person: the address added, the account name too for one who opened it, the date added, and "Remove". One not opened yet is marked; one that expired says that it can no longer be opened and can be added again; a paused one says that it cannot be seen now.
3. **Who can open it**, one of two: only the people added; anyone with the link.
4. **Copy link**, and **Save as a picture** (below). Under "More", "Reset the link".

When it opens it calls `artifact.shares`, and `artifact.link` when there is no link yet; when there is one that cannot be computed (`link_lost`), it says that the link has to be reset before it can be copied; when they cannot be read it says so, does not take it as none, and nothing can be sent.

- **Everything takes effect at once**, without leaving the dialog or signing in again ([`../12-artifacts/06-sharing.md`](../12-artifacts/06-sharing.md) §8). Afterwards it reads again and says what was done.
- **After adding**, it says that SaveSlot sends no email: the owner sends the link themselves, and the person sees the Artifact after signing in with this address; "Copy link" stands beside that sentence. When the address was on the list already, it says so, and whether they can see it now; for a paused one, that it has to be resumed first.
- **When the content changed after it was looked at** (`confirmation_mismatch`), nothing was done: it is shown again, saying that this Artifact was changed just now and to look once more; the address stays in the field, and the person presses again. The dialog remembers what the owner was last shown (its `acceptance` and the revision on the page): it reads both again when it opens and after each act, and when they are not the same it says that this Artifact was changed after they looked, and lists what is given now, unfolded, before anything can be sent.
- **When someone was removed elsewhere while being added** (`not_found`, `share`), it says that they were not added, and reads the list again.
- **Removing** is carried out directly, asked about once, saying that the person no longer sees it and that what was already seen cannot be taken back. When the Artifact is public (`still_public`), it says that this person still sees it by the link.
- **Before publishing, the dialog says once** that anyone with the link can see it without signing in and can pass it on, and that who looked is not shown; that data written later and changed titles and texts appear by themselves; that people who had this link before can see it again; and what will be seen (`gives`), folded, to be opened; and that what is taken out of the page later usually can no longer be seen at once, in some cases only after up to 15 minutes, and that stopping first makes sure of it. Choosing "only the people added" again stops it (`artifact.unpublish`), without asking.
- **Before resetting the link it asks once**: the old link stops working at once; the people added can still see it, those who opened it from "Shared with me", while those who did not have to be sent the new link.
- **Resuming** is done in the dialog: it gives everything in `changes`, with the old SQL above the new, folded; outside, one sentence says what changed, and when a query changed, that the other person may see more rows. One that cannot be resumed (without `acceptance`) has no button, and says why.
- **What things are called**: columns, query names, share IDs, parameters and revisions are not on the outside. What will be seen is called by the titles of the blocks that use the query, with the fields' real names beside them, saying that the titles were given by an Agent; without a title, the query's name is used.

**Who can see it shows without opening the dialog**. Opening the Artifact's page reads `artifact.shares` once, and a failure of this read does not affect the page. The head of the page says:

- When it is public, "Anyone with the link can see this"; when its title or texts changed since it was published (`text_changed_at`), that too.
- When people can see it, how many; those who have not opened it yet count, those that expired do not.
- When one is paused, that the other person cannot see it now, with "See what changed"; when one is no longer in force because the tenant was restored from a backup (`restored`), that it has to be added or published again. `account_unknown` and `source_removed` are not mentioned: nobody can use the former, and for the latter this page already says that the data source is gone.
- With none of these, nothing. The list of Artifacts marks those whose link is set to "anyone with the link" (`ArtifactSummary.public`); it does not say whether that is paused, which the dialog does.

`restored` and `account_unknown` can be used by nobody any more: in the dialog each says what happened to it, and its button is "Take off the list", not "Remove".

**The dialog that deletes an Artifact** says with how many accounts it is being shared and whether it is public, and that others no longer see it after the deletion; when that cannot be read, it says that whether it is being shared could not be found out.

### Saving it as a picture

What a picture has, and its layouts, are in [`../12-artifacts/06-sharing.md`](../12-artifacts/06-sharing.md) §10. It is opened from the sharing dialog, in local mode from the head of the Artifact's page, and only on the owner's own page.

- **The preview is the picture**: what is saved, copied or sent is what is drawn there, from the evaluation the page shows. It begins upright, in the colors of the page, with the first numbers and charts of the page.
- **What can be chosen**: the layout, where there is more than one; upright or wide; light or dark. Each number and each chart on it is a button that lists the others of the page; one chosen is on the picture at once, and one that is on it already changes places. A choice stays when the layout, the shape or the colors change. A place with nothing else to hold is no button.
- **The code**: it has one only while the public link is in force; the dialog says whether it has one. When something was chosen on the page (a parameter), it says that the link opens the page without it.
- **Taking it away**: saving as a PNG file named after the title and the day of the data; copying, where the browser can; on a touch screen, sending it with the system's own sheet. When one of these fails it says so. The dialog says that a picture that has been sent cannot be taken back.
- **A page with no number or chart a picture can have** says so, and there is nothing to save.

### Shared with me

- **The list** (`/shared`, `shared.list`) is reached from the list of Artifacts, and is there when nothing is shared too, saying that it is empty. A page has at most 20 entries, and the person can go on to the next. Each entry has the title, the sharer (`from`; when absent, "A SaveSlot user") and the instant of adding. It is on a page with the session, so it has only these, all drawn as plain text.
  - One with `available: false` has no title: it has the sharer, the instant of adding and "Not available now; you can ask the person who shared it". It does not say why, as the service does not either.
  - One with `unavailable: true` says "Could not be read just now; try again later".
- **Opening an entry** goes through the relay page to the sandboxed page ([`../12-artifacts/07-public-links.md`](../12-artifacts/07-public-links.md) §8); someone else's Artifact is never shown on a page with the session. The earlier address `/shared/{share_id}` leads to the relay page too.
- **The sandboxed page** shows the title, the description, the sharer, the parameters, the blocks and the evaluation instant, and can be refreshed by hand; it says that this is content written by a user, and that the person who shared it can see who looked and when. Nothing on it leads to the owner's records, pending items, slot, revisions or health status; an `insight` is not marked as having newer data, which is for the owner only.
- **Refreshing**: the other account does not get the owner's `activity` ([`02-sessions.md`](02-sessions.md) §3.1), so the page checks with its `etag` every 5 minutes, in the foreground only; back in the foreground, it checks once when the last check was at least 30 seconds ago. No more often: every check runs the queries and leaves a read record for the owner. On `rate_limited` it tries again after `retry_after`, also when the page went to the background and came back meanwhile. Parameters changed while an evaluation has not been answered yet are sent once it is, only the ones chosen last; the ones chosen when it is limited are kept, and sent after the wait.
- **What can no longer be seen is taken away**:
  - `available: false`: what is shown is taken away at once, and the page says "Not available now; you can ask the person who shared it". It goes on checking as above, and shows the content again by itself once the share is resumed.
  - `not_found`: taken away at once; the page says that this cannot be seen now, does not check again, and leaves trying again to the person. Opened with the token of a link, it goes to the relay page instead ([`../12-artifacts/07-public-links.md`](../12-artifacts/07-public-links.md) §8).
  - `unauthenticated` (`view_expired`): it goes back to the relay page by itself for a new view credential, as in the same section.
  - `unavailable`, `rate_limited` and no answer: what is shown stays, and the page says that it could not be updated and as of when the content is; when what is shown is not for the parameters chosen last, it says that too.
  - Signing out, or a session that is void: the view credential is void with it, and what is shown is taken away at the next check. Content shared by others is not written to the browser's storage.
