# saveslot · Web viewer · 07 Someone else's tenant, and managing members

English · [简体中文](../../zh-CN/spec/13-web-viewer/07-tenants-and-members.md)

In the viewer a person can look at their own tenant and at the tenants they are a member of ([`../04-contract.md`](../04-contract.md) section 12, "Members"); a person with management permission manages the members of their tenant here. Local mode has one tenant and no members, and nothing in this file applies to it.

Pages, navigation and looks are not specified ([`README.md`](README.md)); what is written here is which tenant a page looks at, what it has to say, and which steps are confirmed.

## 1. Which tenant is looked at

**The page's address decides it, not a state kept in the browser.**

| Address | Looks at |
|---|---|
| The addresses of [`05-browsing.md`](05-browsing.md) §8 | The signed-in person's own tenant |
| `/t/{tenant_id}` before the same address, such as `/t/tn_…/slots/{slot_id}` | That tenant; it may be one's own |

- **Changing the tenant is changing the address**: the current tab goes to another address, and other tabs are not affected. No page keeps a "current tenant" in `localStorage`, a cookie or the service, and there is no "tenant looked at last". After changing it in one tab, an older tab still reads and writes the tenant in its own address.
- **Every request carries the tenant of the address**: the header `Saveslot-Tenant`, or a query parameter on a `GET` that cannot carry a header ([`../05-surfaces.md`](../05-surfaces.md) section 13, "Naming the tenant"). Without a tenant in the address it is not carried. One place in the page adds it for all; the separate calls do not add it themselves.
- **Changing the tenant drops everything of the one before**: data read, paging positions, handles, drafts, requests not answered yet. An answer of the earlier tenant that comes late is dropped, not shown.
- **What tabs share is kept apart by (user, tenant)**: the long poll of `activity` and its messages, and the locks and results of Artifact evaluations ([`02-sessions.md`](02-sessions.md) §3.1). Kept apart by user alone, the positions and entries of one tenant would be taken by a page of another as its own.
- **After signing in one is back at the same address**, tenant included ([`02-sessions.md`](02-sessions.md) §2.1). Changing the tenant takes no new sign-in.
- The address has the tenant ID only, no name. A malformed tenant ID and a tenant that is not there both give the "not found" page, the same one as in [`05-browsing.md`](05-browsing.md) §8.
- **What is not found is not looked for in other tenants**: when one's own tenant does not have an ID, the page does not try it in each of the other tenants the person can enter.

**The links an Agent gives** name the tenant as well: the `link` a connection issued by a member gets is an address that begins with `/t/{tenant_id}` ([`01-origins.md`](01-origins.md) §2).

**Which tenants can be entered** is given by `tenants.list` ([`../04-contract.md`](../04-contract.md) section 17). When there is only one's own, the page offers no change of tenant. A tenant where the person's membership was just revoked may still be listed, and entering it gives the "not found" page.

## 2. Saying whose data it is

While someone else's tenant is looked at, **every page** says two things, visible also while scrolling and with a drawer or a dialog open:

- **Whose it is**: the tenant's name; without one, "someone else's data" and the tenant ID. The name is untrusted text: it is put where a name goes, and does not read as something saveslot says.
- **Read-only.**

The title of the browser's tab carries the tenant's name too, so that several tabs can be told apart.

On first entering, the page also says once: **what is read here is recorded, and the people who manage this tenant can see it**. A member's reads through a web session are recorded ([`02-sessions.md`](02-sessions.md) §1), unlike when looking at one's own tenant.

Only the viewer itself is bound by this section. When another host page shows someone else's data with the component package, saying whose it is is that page's own matter ([`04-host-components.md`](04-host-components.md) §2).

**Who did it** (history, source data, pending items, the read audit):

- When it was the person looking, the page says "you", with or without a name; their connections go by the connection's name as before.
- When it was a disabled user (`Actor.state` is `disabled`, from an import), the page says "a user from before the import" and the first characters of the ID, whoever is looking.
- When it was the tenant's present user (no `state`) and not the person looking, the page gives the name they filled in; when there is none, "this tenant's user" and the first characters of the ID, not a bare ID.
- A write receipt has the ID only (contract-types §1.6); the page shows it by the same rules, with the name as last read.

## 3. The pages a member sees

What a member can do is decided by the table of what each operation gives a member in [`../04-contract.md`](../04-contract.md) section 12, and a web session intersects it with its own set of operations ([`02-sessions.md`](02-sessions.md) §3). The pages go by that, and **show no button that is certain to be refused**:

| Page | What a member sees |
|---|---|
| Slots, tables, records, history, source data | What is in the range, as usual; no deleting by source |
| Pending items | The items in the range, with their detail. No buttons to handle them, and no pointer to a confirmation page or the command line; the page says that the person who manages this tenant handles them |
| Artifacts | Those whose slots are all in the range can be looked at, their parameters switched, and refreshed; no adjusting the layout, restoring a revision or deleting |
| Queries that use an external read-only table | The table is listed in the catalog as usual, marked as not readable here; in an Artifact only the blocks that use it say so, and the rest are as usual |
| Read audit | Only the member's own reads and those of the connections it issued |
| Connections | Only those the member issued, which it can revoke; no renaming and no changing the slot range |
| Managing members | No way in; its address gives the "not found" page |

- What the page goes by is what the service gives, not whether the tenant is one's own: the buttons of an item go by the detail's `decisions`, and the way in to managing by management permission. The page keeps no list of its own of what a member cannot do.
- Leaving the button out only avoids misleading people; **what stops a step beyond the permission is the service**.

**When access changes meanwhile**:

| The service answers | What the page does |
|---|---|
| `not_found` (`tenant`): the membership was revoked, or the tenant is gone | At once clears what it shows of this tenant, shows the "not found" page, stops the long poll, and does not try again by itself. It gives a link back to one's own tenant |
| `unavailable` (`tenant_unavailable`) | Also clears what it shows, says it is not available for now without guessing why, and tries again after `retry_after` |
| The slot range changed (the change of the member's own range in `activity`) | Reads the list of slots and the current page again; when the page's slot is no longer in the range, it is the "not found" page |

It is cleared only when the page gets one of these answers: a page that is offline goes on showing it, and what was downloaded, copied or captured is not recovered either.

## 4. The page for managing members

Its address is `/members` (or `/t/{tenant_id}/members`). It is only for people with management permission (`saveslot.manage`). Its operations are `members.*` and `tenants.rename` ([`../04-contract.md`](../04-contract.md) section 17), and it goes by `manage` in `tenants.list`.

**The members** (`members.list`), each with:

- The label, and the account name beside it. The label was chosen by the person who manages, the account name is the one the control plane recorded when the person accepted, and does not follow a later change; the two are shown apart, not joined into one.
- What it may do: "read-only", and whether it may let its own Agent in (`saveslot.connect`).
- The slot range: "all slots, including ones created later", or each of them. An empty range says "no slot can be seen now".
- When it was registered, how many connections it issued, and a link to its read records (`member` of `reads.list`).
- Its state: valid, revoked, or disabled (after an import).

**Two names** are filled in on this page (`tenants.rename`): the tenant's, and your own. It says that members see them, and that old records change to the new name as well. When your own name was never filled in, the field starts with the account name; **it is stored, and shown to others, only when you save it**. When neither is filled in, the page reminds once before the first invitation is sent, and does not stop it.

**A member that is not recognized**: valid in the log, while the control plane does not know who it is (which happens after the control database is put back from an older backup). The page marks it, says that nobody can get in as it now, and advises revoking it and inviting the person again.

**The invitations that have not taken effect** are a group of their own:

| Status | What the page offers |
|---|---|
| Waiting for the other person to accept (`waiting`) | When it expires; withdrawing it |
| Accepted, waiting to be confirmed (`accepted`) | The person's account name, confirming, withdrawing it. Listed first |
| The confirmation stopped half way (`stalled`) | It says the person cannot get in yet; confirming once more finishes it, and it can be withdrawn too |
| Expired (`expired`) | Sending a new one, which may have the same label; withdrawing it. One that stopped half way and is past its time is here too, and can no longer be finished |

**Accepting does not turn into access by itself**: between the acceptance and the confirmation the page does not list the person among the members, nor say they have joined. An invitation is not in the log and `activity` has nothing of it, so this page reads again when it is opened and when it comes back to the front, and has a refresh button; it does not poll.

## 5. Which steps are verified again

**What lets someone see more is verified again outside the page ("confirmed" in the table); what only lets them see less is done directly.**

| Step | The viewer |
|---|---|
| Sending an invitation | Confirmed |
| Confirming an accepted invitation (only then is the member registered, and only then does it take effect) | Confirmed |
| Widening the slot range, from a list to "all" included | Confirmed |
| Adding `saveslot.connect` | Confirmed |
| Narrowing the slot range, taking `saveslot.connect` away | Done directly |
| Revoking a member, withdrawing an invitation | Done directly, after the page asks once |
| Changing a label, the tenant's name or your own name | Done directly |
| A member leaving | Done directly, after the page asks once |

- A change that both widens and narrows is confirmed as a whole, not split in two.
- A widening records the scopes and the range at the moment it was started; when they differ at the moment of doing it, it is not done and `confirmation_mismatch` (`changed`) is reported, as when changing a connection's range.
- **Confirming an accepted invitation carries the `acceptance` the page showed**: when the person, what is given or the range has changed since, it is not done and `confirmation_mismatch` (`changed`) is reported.
- **An invitation's link is given once, on the confirmation page only.** The viewer does not get it and cannot show it again; when it is lost, the invitation is withdrawn and another sent. Otherwise a page with an injected script could read the link.
- **The form for an invitation has no range chosen beforehand**: the person chooses. "All slots" and a list of slots stand side by side, and "all" says that it includes ones created later. `saveslot.connect` is not chosen by default, and beside it is said: with it, the other person can let their own Agent, and the model service behind it, read this data.
- Where a label is given the page says that it goes into this tenant's log and cannot be deleted.

**Said before an invitation is sent and before it is confirmed**, on the viewer's form and on the confirmation page alike:

- what is given is **all** of the chosen slots, with the history before now and the original text of the source data, not only the values now;
- after revoking someone, what they have seen, downloaded or let an Agent read is not recovered.

**Before a member is revoked the page asks once, and says**: it holds from their next request on; the connections they issued, so many of them, are revoked with it; it cannot be undone, and coming back takes a new invitation.

## 6. Leaving

A member can leave a tenant they are a member of. The page asks once, and says that the connections they issued are revoked with it and that they cannot come back by themselves. After leaving, they are back in their own tenant, and everything of the other one is dropped as §1 says.

## 7. What remains

What a web session that is not the person ([`05-browsing.md`](05-browsing.md) §9) can still do with the operations of this file:

- **Read** the data in the range of every tenant they are a member of. These reads are recorded, but under this member, and it does not show that it was not the person.
- **See** the members of their own tenant, the other people's account names and the state of the invitations.
- **Do damage**: revoking members, withdrawing invitations, narrowing ranges, leaving someone else's tenant for them. None gives anyone more access, but revoking and leaving cannot be undone and take a new invitation.
- **Not do**: send or confirm an invitation, widen a range or add `saveslot.connect`; nor can it read an invitation's link (§5).

## 8. Shared tenants

For a tenant several people keep together ([`../04-contract.md`](../04-contract.md) section 17, "Shared tenants") the sections above hold, with these differences.

- **Saying whose it is**: every page shows the tenant's name and "kept by several people", to the person who made it too. "Read only" is shown only to someone with no permission to write of any kind; for the others no permission is shown, and what they cannot do has no button, as in section 3.
- **Who wrote it**: history, source data and items show names as in section 2; a confirmation page for acting on values other people wrote lists first whose rows it touches, and which.
- **Deleting**: the preview has two groups, what one wrote oneself and what others wrote. Someone with only `saveslot.delete_own` who picks what others wrote is told it cannot be deleted and which source is not theirs (`not_yours` in the error), with no button to confirm. When others' content is included, the page says that those people, and everyone with the permission to delete what anyone wrote, can cancel; when all of it is one's own, that only oneself can.
- **Someone deleted what I wrote**: for an entry in `activity` whose `affects_you` has `sources`, the page says who deleted what one wrote and until when it can be cancelled, and offers it only when `decisions` in the item's detail has `cancel`. Without `sources`, values only went along, and it says that one's own source data is still there and the value can be written again.
- **The page for managing members**: permissions are listed one by one; someone with management permission is shown as a manager, and the responsible account is marked apart. Giving up one's own management permission, removing another manager and revoking the responsible account follow the contract: what cannot be done has no button, and the page says why ("name another responsible account first"). Open offers are listed with the invitations.
- **Offers made to me** are shown where tenants are switched and on this tenant's first page until they are dealt with. Accepting `manage` or `responsible` goes to the confirmation page outside this one, which says what one can do and what one takes on.
- **Making a shared tenant and changing one's own name** are where tenants are switched; for a tenant one has left with a name still kept, the name can be changed or cleared there and the tenant cannot be entered.

Verified again (section 5) as well: making and accepting an offer, taking management permission from someone, revoking someone who has it.
