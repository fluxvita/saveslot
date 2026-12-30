# SaveSlot · Artifacts (contents)

English · [简体中文](../../zh-CN/spec/12-artifacts/README.md)

**An Artifact is a lasting view of slot data that an Agent makes for the user.** What it stores is a declaration (the Artifact Spec): where to look up the data (named read-only queries), and which preset blocks to show it with and in what order. Each time it is viewed, the server runs the queries in the declaration and hands the results to the renderer to draw, so the data is always current and does not depend on the Agent or the conversation that made it.

- **It writes no data by itself**: viewing and evaluating write no slot data. Only an action block can, once the person has enabled it, and when they click ([`05-actions.md`](05-actions.md)). What can be changed is the Spec itself (layout, blocks, queries), and each change makes a new revision.
- **Not HTML**: a Spec has no HTML, scripts, styles, remote resources or inline datasets. The look comes from the renderer and the style the viewer chose ([`../13-web-viewer/06-styles.md`](../13-web-viewer/06-styles.md)).
- **Application-layer data**: an Artifact is not in tenant storage, does not enter the log and is not exported with the tenant; it is stored in a separate application-layer schema in the tenant database ([`../02-architecture.md`](../02-architecture.md) "Application-layer storage").

Why it is designed this way, and which approaches were not chosen, is in the decision record [`viewer-and-artifacts.md`](../../zh-CN/process/decisions/viewer-and-artifacts.md) (Chinese). The parameters and results of the operations are in [`../04-contract-types.md`](../04-contract-types.md) §10, and the rules in [`../04-contract.md`](../04-contract.md) §18; the MCP tools and HTTP endpoints are in [`../05-surfaces.md`](../05-surfaces.md), the CLI in [`../06-cli.md`](../06-cli.md). Values still to be decided are recorded in [`../08-open-questions.md`](../08-open-questions.md).

## Terms

| Term | In one sentence | Defined in |
|---|---|---|
| Artifact | A view: a stable ID, the tenant it belongs to, the slot it references, the current revision | This page |
| Spec | The declaration of an Artifact: title, parameters, queries, blocks | [`01-spec-format.md`](01-spec-format.md) |
| Revision | An immutable Spec, with a revision number `rev` starting from 1; a change points to it with the revision token `rev_token` (`<rev>.<restore count>`) | [`04-lifecycle.md`](04-lifecycle.md) §1 |
| Query | A named restricted SQL statement in the Spec, run on the referenced slot | [`01-spec-format.md`](01-spec-format.md) §4 |
| Parameter | A scalar the viewer can switch (a date range, a single choice), passed to queries as a positional parameter | [`01-spec-format.md`](01-spec-format.md) §3 |
| Block | One component on the page: it takes data from the result of one query by column name and draws it | [`02-blocks.md`](02-blocks.md) |
| Bound columns | The query result columns a block refers to, determined by a rule that can be enumerated item by item | [`02-blocks.md`](02-blocks.md) §1 |
| Evaluation | Running all the queries for one revision and one set of parameters, and getting the results | [`03-evaluation.md`](03-evaluation.md) |
| Share | A permission for one other account of the same deployment to see one Artifact: after signing in, that account sees its live results | [`06-sharing.md`](06-sharing.md) |
| Link | One for each Artifact; by default only the people added can open it, and once public, anyone who has it sees the live results without signing in | [`07-public-links.md`](07-public-links.md) |
| Share hash | A hash over the queries, the parameters, the bound columns and the definitions of the referenced tables; when it does not match, the share is paused | [`06-sharing.md`](06-sharing.md) §3 |
| Read origin | A field of the read record filled in by the server, stating which Artifact a read came from | [`03-evaluation.md`](03-evaluation.md) §6 |

## Identifiers

| Identifier | Prefix | Unique within | How it is generated |
|---|---|---|---|
| Artifact | `ar_` | the tenant | 80 random bits, 16 characters |
| Share | `sh_` | the deployment | as above |
| Viewer of a share | `vw_` | the tenant | as above |
| Link | `pl_` | the deployment | as above |

Block IDs, query names and parameter names are chosen by the author of the Spec; the rules are in [`01-spec-format.md`](01-spec-format.md) §1.

## How the objects relate

```
tenant ──< Artifact ──< revision (rev 1, 2, …, immutable)
             └─ references one slot (slot_id)
```

- An Artifact references one slot. Later it may reference several slots in the same tenant; the Spec will be extended additively only ([`01-spec-format.md`](01-spec-format.md) §7).
- When a slot is removed, the Artifact is not deleted with it ([`04-lifecycle.md`](04-lifecycle.md) §3).
- When the tenant is deleted, Artifacts are deleted together with their revisions.

## A typical flow

1. The Agent calls `artifact_blocks` to get the block catalog and examples, then uses `slot_list` to see which tables the slot has.
2. The Agent writes a Spec and calls `artifact_create` to create it. The server validates the structure, does a trial run of each query as the Agent, and validates the bindings against the column definitions; if all pass, it makes revision 1 and returns the Artifact ID and a link. If not, it returns errors that can be located, and the Agent fixes them by `path`.
3. When someone views it, the server evaluates it as the viewer (one shared by someone else, as its owner, [`06-sharing.md`](06-sharing.md) §4), and the renderer draws the blocks in order.
4. Another Agent writes new data into the slot; the next view evaluates again and shows the new data.
5. To change a chart type or reorder: any Agent with `saveslot.artifact` changes the Spec, which makes a new revision.

## The parts

| File | Contents |
|---|---|
| [`01-spec-format.md`](01-spec-format.md) | The structure of a Spec, parameters, queries, validation and errors, warnings, version evolution, an example |
| [`02-blocks.md`](02-blocks.md) | The common fields of blocks, bound columns, binding shapes, the shared data semantics, the fields of each block, writing guidance for Agents, layout |
| [`03-evaluation.md`](03-evaluation.md) | Evaluation: as whom, narrowing the visible range, parameters, execution, results, read origin, freshness, rate limiting, limits |
| [`04-lifecycle.md`](04-lifecycle.md) | Revisions, deletion, removal of the slot, privacy deletion, schema changes |
| [`05-actions.md`](05-actions.md) | Writing data on the page: the `record` and `worklist` blocks, enabling, running, the records of actions and undo |
| [`06-sharing.md`](06-sharing.md) | Sharing with a named account of the same deployment: the share hash, pausing and resuming, what the other account sees, withdrawal |
| [`07-public-links.md`](07-public-links.md) | Making an Artifact public to anyone with the link: the gate, refreshing and the cache, what visitors see, limits, withdrawal |
