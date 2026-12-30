# SaveSlot · Web viewer (contents)

English · [简体中文](../../zh-CN/spec/13-web-viewer/README.md)

**The web viewer implements the "App" surface of the positioning** ([`../01-positioning.md`](../01-positioning.md) "Layers and surfaces"): in a browser, a person looks at their own slots and data and does the steps only a person can do. It is released with the service and works in both local and server mode; a hosted deployment can turn it off and use its own front end.

**Data is written through action blocks only**: an action block that an Agent set up in an Artifact and the person enabled can write data ([`../12-artifacts/05-actions.md`](../12-artifacts/05-actions.md)). Apart from that, the viewer does not edit table cells and does not add or delete records: to change anything else, a person tells an Agent to.

Why it is designed this way, and which approaches were not chosen, is in the decision record [`viewer-and-artifacts.md`](../../zh-CN/process/decisions/viewer-and-artifacts.md) (Chinese). This directory covers only the mechanism: which origin the viewer is on, how one logs in, what its calls are authorized by, and how it is opened locally. Pages, navigation and visual design are not in the specification.

## What it does

| Kind | Content | Operations |
|---|---|---|
| Browsing | Slots and tables, records (paging, filtering, sorting), a row's history and sources, pending items, the read audit, connections | `catalog`, `query`, `history`, `sources`, `pending`, `reads.list`, `connections.list` |
| The steps that need a person | Confirming, deciding conflicts, reverting; previewing, confirming and cancelling a deletion | `resolve`, `deletion_preview`, `delete` |
| Following changes | Which operations happened after a position and which tables changed, so that a page can say newer data may be there | `activity` (`feed`, `tables`) |
| Management | Revoking a connection, renaming it, narrowing its slot range; removing an empty slot | `connections.revoke` / `update`, `slots.remove` |
| Artifacts | Listing, opening, switching parameters, adjusting the layout (the display part only), restoring a revision, deleting, health check | `artifact.list`, `artifact.get`, `artifact.evaluate`, `artifact.update`, `artifact.restore`, `artifact.delete`, `artifact.health` ([`../12-artifacts/`](../12-artifacts/README.md)); not `artifact.create` |
| Sharing | Adding by email address the people who can see an Artifact, publishing it, copying and resetting its link, listing, removing; viewing what others share | `artifact.shares`, `artifact.share`, `artifact.share_preview`, `artifact.link`, `artifact.publish`, `artifact.reset_link`, `artifact.unshare`, `artifact.unpublish`, `shared.list`, `shared.open` ([`../12-artifacts/06-sharing.md`](../12-artifacts/06-sharing.md), [`../12-artifacts/07-public-links.md`](../12-artifacts/07-public-links.md)); server mode only |
| One's own name | Seeing, changing and clearing the name one gave oneself | `tenants.list`, `tenants.rename` ([`05-browsing.md`](05-browsing.md) §13); server mode only |
| Writing data on the page | Enabling and disabling an action block, recording an entry, changing the state and fields of rows in a list, undoing what one just wrote | `artifact.action_view`, `artifact.action_enable`, `artifact.action_disable`, `artifact.action_run`, `artifact.action_undo` ([`../12-artifacts/05-actions.md`](../12-artifacts/05-actions.md)) |

**What is released first**: the Artifacts, Following changes, Browsing and Management rows of the table above, with Sharing added after; of the steps that need a person, handling pending items and deleting by source data ([`05-browsing.md`](05-browsing.md)); and this directory's mechanisms (the two origins, the web session, local access, packaging and the switch).

Operations with heavy consequences, such as issuing a connection, widening a slot range, changing a slot policy and export, a web session can only ask for: the server records the operation with its parameters, a person confirms that record outside the viewer, only then is it carried out, and the result does not come back to the viewer ([`08-reverification.md`](08-reverification.md)). Sharing an Artifact is not among them, and takes effect at once in the sharing dialog ([`05-browsing.md`](05-browsing.md) §13).

**Not done**: editing tables, adding or deleting records, creating an Artifact, changing an Artifact's queries (left to Agents); import, log verification and the replay comparison (they stay in the CLI).

## The files

| File | Content |
|---|---|
| [`01-origins.md`](01-origins.md) | The two origins, packaging and the switch, response headers, the boundary of rendering |
| [`02-sessions.md`](02-sessions.md) | Web sessions: their form, the set of operations, how one is obtained in server mode, voiding, how `/web` differs from `/v1`, storage, endpoints |
| [`03-local-access.md`](03-local-access.md) | Local mode: the loopback listener, the one-time code, the short-lived token |
| [`04-host-components.md`](04-host-components.md) | Components for host pages: what the component package covers, its interface, what it guarantees a host page and what a host page must do, versions and compatibility |
| [`05-browsing.md`](05-browsing.md) | Browsing and the steps that need a person: what is read, the read record, data marks and their items, no edits to data, confirming and deciding, deleting, reading again after a change, page addresses |
| [`06-styles.md`](06-styles.md) | Styles: what one is made of, where they come from, how they are switched, what an accepted one has to pass |
| [`08-reverification.md`](08-reverification.md) | Re-verification: the operations that need confirmation, pending operations, approval on the command line |
