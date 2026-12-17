# saveslot documentation

The guide and the specification have two editions, English and Chinese, aligned in meaning. Each file links the other edition at its head. A change to one changes the other in the same pull request, and a difference between them is a defect, to be reported as an issue.

All guide and specification documents have an English edition. The decision records, walkthroughs and experiment reports under `zh-CN/process/` and the research notes under `zh-CN/research/` are in Chinese only, and no English edition is scheduled.

## Guide

| Title | English | Chinese |
|---|---|---|
| 01 · What saveslot is | [`guide/01-what-is-saveslot.md`](guide/01-what-is-saveslot.md) | [`zh-CN/guide/01-what-is-saveslot.md`](zh-CN/guide/01-what-is-saveslot.md) |
| 02 · One example from start to finish | [`guide/02-walkthrough.md`](guide/02-walkthrough.md) | [`zh-CN/guide/02-walkthrough.md`](zh-CN/guide/02-walkthrough.md) |
| 03 · Core concepts | [`guide/03-concepts.md`](guide/03-concepts.md) | [`zh-CN/guide/03-concepts.md`](zh-CN/guide/03-concepts.md) |
| 04 · Architecture | [`guide/04-architecture.md`](guide/04-architecture.md) | [`zh-CN/guide/04-architecture.md`](zh-CN/guide/04-architecture.md) |
| 05 · Writes and conflicts | [`guide/05-write-and-conflict.md`](guide/05-write-and-conflict.md) | [`zh-CN/guide/05-write-and-conflict.md`](zh-CN/guide/05-write-and-conflict.md) |
| 06 · Reads and impact queries | [`guide/06-read-and-impact.md`](guide/06-read-and-impact.md) | [`zh-CN/guide/06-read-and-impact.md`](zh-CN/guide/06-read-and-impact.md) |
| 07 · Time | [`guide/07-time.md`](guide/07-time.md) | [`zh-CN/guide/07-time.md`](zh-CN/guide/07-time.md) |
| 08 · Deletion | [`guide/08-deletion.md`](guide/08-deletion.md) | [`zh-CN/guide/08-deletion.md`](zh-CN/guide/08-deletion.md) |
| 09 · Schema evolution | [`guide/09-schema.md`](guide/09-schema.md) | [`zh-CN/guide/09-schema.md`](zh-CN/guide/09-schema.md) |
| 10 · Guarantees and boundaries | [`guide/10-guarantees.md`](guide/10-guarantees.md) | [`zh-CN/guide/10-guarantees.md`](zh-CN/guide/10-guarantees.md) |
| 11 · Deployment and integration | [`guide/11-deployment.md`](guide/11-deployment.md) | [`zh-CN/guide/11-deployment.md`](zh-CN/guide/11-deployment.md) |
| 12 · Contributing | [`guide/12-contributing.md`](guide/12-contributing.md) | [`zh-CN/guide/12-contributing.md`](zh-CN/guide/12-contributing.md) |
| 13 · Self-hosting | [`guide/13-self-hosting.md`](guide/13-self-hosting.md) | [`zh-CN/guide/13-self-hosting.md`](zh-CN/guide/13-self-hosting.md) |
| saveslot · Guide | [`guide/README.md`](guide/README.md) | [`zh-CN/guide/README.md`](zh-CN/guide/README.md) |

## Integration

| Title | English | Chinese |
|---|---|---|
| Integration guide | [`integration/README.md`](integration/README.md) | [`zh-CN/integration/README.md`](zh-CN/integration/README.md) |
| Agent setup runbook | [`integration/agent-setup.md`](integration/agent-setup.md) | [`zh-CN/integration/agent-setup.md`](zh-CN/integration/agent-setup.md) |

## Specification

| Title | English | Chinese |
|---|---|---|
| saveslot · Specification | [`spec/README.md`](spec/README.md) | [`zh-CN/spec/README.md`](zh-CN/spec/README.md) |
| saveslot · Positioning | [`spec/01-positioning.md`](spec/01-positioning.md) | [`zh-CN/spec/01-positioning.md`](zh-CN/spec/01-positioning.md) |
| saveslot · Engineering architecture | [`spec/02-architecture.md`](spec/02-architecture.md) | [`zh-CN/spec/02-architecture.md`](zh-CN/spec/02-architecture.md) |
| saveslot · Data-layer mechanisms (contents) | [`spec/03-data-model/README.md`](spec/03-data-model/README.md) | [`zh-CN/spec/03-data-model/README.md`](zh-CN/spec/03-data-model/README.md) |
| saveslot · Data-layer mechanisms · 01 Data layers and objects | [`spec/03-data-model/01-objects.md`](spec/03-data-model/01-objects.md) | [`zh-CN/spec/03-data-model/01-objects.md`](zh-CN/spec/03-data-model/01-objects.md) |
| saveslot · Data-layer mechanisms · 02 Integrity and records | [`spec/03-data-model/02-integrity-and-records.md`](spec/03-data-model/02-integrity-and-records.md) | [`zh-CN/spec/03-data-model/02-integrity-and-records.md`](zh-CN/spec/03-data-model/02-integrity-and-records.md) |
| saveslot · Data-layer mechanisms · 03 Deletion | [`spec/03-data-model/03-deletion.md`](spec/03-data-model/03-deletion.md) | [`zh-CN/spec/03-data-model/03-deletion.md`](zh-CN/spec/03-data-model/03-deletion.md) |
| saveslot · Data-layer mechanisms · 04 Writes and reads | [`spec/03-data-model/04-write-and-read.md`](spec/03-data-model/04-write-and-read.md) | [`zh-CN/spec/03-data-model/04-write-and-read.md`](zh-CN/spec/03-data-model/04-write-and-read.md) |
| saveslot · Data-layer mechanisms · 05 Time | [`spec/03-data-model/05-time.md`](spec/03-data-model/05-time.md) | [`zh-CN/spec/03-data-model/05-time.md`](zh-CN/spec/03-data-model/05-time.md) |
| saveslot · Data-layer mechanisms · 06 Derivation | [`spec/03-data-model/06-derived.md`](spec/03-data-model/06-derived.md) | [`zh-CN/spec/03-data-model/06-derived.md`](zh-CN/spec/03-data-model/06-derived.md) |
| saveslot · Data-layer mechanisms · 07 Schema version evolution (part one) | [`spec/03-data-model/07-schema-evolution.md`](spec/03-data-model/07-schema-evolution.md) | [`zh-CN/spec/03-data-model/07-schema-evolution.md`](zh-CN/spec/03-data-model/07-schema-evolution.md) |
| saveslot · Data-layer mechanisms · 08 Schema version evolution (part two) | [`spec/03-data-model/08-schema-migration.md`](spec/03-data-model/08-schema-migration.md) | [`zh-CN/spec/03-data-model/08-schema-migration.md`](zh-CN/spec/03-data-model/08-schema-migration.md) |
| saveslot · Data-layer mechanisms · 09 References, conflicts and sync | [`spec/03-data-model/09-references-conflict-sync.md`](spec/03-data-model/09-references-conflict-sync.md) | [`zh-CN/spec/03-data-model/09-references-conflict-sync.md`](zh-CN/spec/03-data-model/09-references-conflict-sync.md) |
| saveslot · Data-layer mechanisms · 10 Field types, same value and units | [`spec/03-data-model/10-types-and-units.md`](spec/03-data-model/10-types-and-units.md) | [`zh-CN/spec/03-data-model/10-types-and-units.md`](zh-CN/spec/03-data-model/10-types-and-units.md) |
| saveslot · Data-layer mechanisms · 11 Restricted SQL | [`spec/03-data-model/11-restricted-sql.md`](spec/03-data-model/11-restricted-sql.md) | [`zh-CN/spec/03-data-model/11-restricted-sql.md`](zh-CN/spec/03-data-model/11-restricted-sql.md) |
| saveslot · Type definitions of the operation contract | [`spec/04-contract-types.md`](spec/04-contract-types.md) | [`zh-CN/spec/04-contract-types.md`](zh-CN/spec/04-contract-types.md) |
| saveslot · The operation contract | [`spec/04-contract.md`](spec/04-contract.md) | [`zh-CN/spec/04-contract.md`](zh-CN/spec/04-contract.md) |
| saveslot · The surfaces: MCP and HTTP | [`spec/05-surfaces.md`](spec/05-surfaces.md) | [`zh-CN/spec/05-surfaces.md`](zh-CN/spec/05-surfaces.md) |
| saveslot · The surfaces: the CLI and the getting-started flow | [`spec/06-cli.md`](spec/06-cli.md) | [`zh-CN/spec/06-cli.md`](zh-CN/spec/06-cli.md) |
| saveslot · Scope of the first version | [`spec/07-scope-v1.md`](spec/07-scope-v1.md) | [`zh-CN/spec/07-scope-v1.md`](zh-CN/spec/07-scope-v1.md) |
| saveslot · Open questions | [`spec/08-open-questions.md`](spec/08-open-questions.md) | [`zh-CN/spec/08-open-questions.md`](zh-CN/spec/08-open-questions.md) |
| saveslot · Event format v1 | [`spec/09-event-format.md`](spec/09-event-format.md) | [`zh-CN/spec/09-event-format.md`](zh-CN/spec/09-event-format.md) |
| saveslot · Eval specification | [`spec/10-evals.md`](spec/10-evals.md) | [`zh-CN/spec/10-evals.md`](zh-CN/spec/10-evals.md) |
| saveslot · Claims index | [`spec/11-claims.md`](spec/11-claims.md) | [`zh-CN/spec/11-claims.md`](zh-CN/spec/11-claims.md) |

## Chinese only

- [`zh-CN/process/`](zh-CN/process/README.md): decision records, walkthroughs and experiment reports. In Chinese only.
- [`zh-CN/research/`](zh-CN/research/): research notes. In Chinese only.

A link marked "(Chinese)" in an English document leads to a document that has no English edition yet (process and research).
