# saveslot · Web viewer (contents)

English · [简体中文](../../zh-CN/spec/13-web-viewer/README.md)

**The web viewer implements the "App" surface of the positioning** ([`../01-positioning.md`](../01-positioning.md) "Layers and surfaces"): in a browser, a person looks at their own slots and data and does the steps only a person can do. It is released with the service and works in both local and server mode; a hosted deployment can turn it off and use its own front end.

**Data is read-only**: the viewer does not edit table cells and does not add or delete records. Agents and programs write data; to change a record, a person tells an Agent to.

Why it is designed this way, and which approaches were not chosen, is in the decision record [`viewer-and-artifacts.md`](../../zh-CN/process/decisions/viewer-and-artifacts.md) (Chinese). This directory covers only the mechanism: which origin the viewer is on, how one logs in, what its calls are authorized by, and how it is opened locally. Pages, navigation and visual design are not in the specification.

## What it does

| Kind | Content | Operations |
|---|---|---|
| Browsing | Slots and tables, records (paging, filtering, sorting), a row's history and sources, pending items, the read audit, connections | `catalog`, `query`, `history`, `sources`, `pending`, `reads.list`, `connections.list` |
| The steps that need a person | Confirming, deciding conflicts, reverting; previewing, confirming and cancelling a deletion | `resolve`, `deletion_preview`, `delete` |
| Management | Revoking a connection, renaming it, narrowing its slot range; removing an empty slot | `connections.revoke` / `update`, `slots.remove` |
| Artifacts | Listing, opening, switching parameters, adjusting the layout (the display part only), restoring a revision, deleting, health check | `artifact.list`, `artifact.get`, `artifact.evaluate`, `artifact.update`, `artifact.restore`, `artifact.delete`, `artifact.health` ([`../12-artifacts/`](../12-artifacts/README.md)); not `artifact.create` |

**What is released first**: the Artifacts row of the table above, and this directory's mechanisms (the two origins, the web session, local access, packaging and the switch). Browsing, the steps that need a person and management join in a later release.

Operations with heavy consequences, such as issuing a connection, widening a slot range, changing a slot policy and export, are only started by a web session: the server records the operation and its parameters, and it is executed only after the person confirms that one outside the viewer, and the result does not come back to the viewer either; the same holds when the deployer's front end starts them with a console session ([`04-reverification.md`](04-reverification.md)).

**Not done**: editing tables, adding or deleting records, creating an Artifact, changing an Artifact's queries (left to Agents); import, log verification and the replay comparison (they stay in the CLI).

## The files

| File | Content |
|---|---|
| [`01-origins.md`](01-origins.md) | The two origins, packaging and the switch, response headers, the boundary of rendering |
| [`02-sessions.md`](02-sessions.md) | Web sessions: their form, the set of operations, how one is obtained in server mode, voiding, how `/web` differs from `/v1`, storage, endpoints |
| [`03-local-access.md`](03-local-access.md) | Local mode: the loopback listener, the one-time code, the short-lived token |
| [`04-reverification.md`](04-reverification.md) | Re-verification: the operations that need confirmation, pending confirmations, the confirmation page on the service origin, approval on the command line |
