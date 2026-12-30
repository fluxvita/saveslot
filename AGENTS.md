# AGENTS.md

Instructions for coding agents working in this repository. The human-facing versions are [`CONTRIBUTING.md`](CONTRIBUTING.md) and [`docs/guide/12-contributing.md`](docs/guide/12-contributing.md); the rules are the same. This file lists what you must know before making changes.

## What the project is

SaveSlot is a shared data layer for all of a person's agents: it records things that change over time and keeps the full history from the original evidence to the current state. For more, see [`docs/guide/01-what-is-saveslot.md`](docs/guide/01-what-is-saveslot.md).

## Language

- **Write everything in the repository in English**: commit messages, pull request titles, code comments, identifiers, log and error messages, test names.
- **The specification and the guide have two editions**, aligned in meaning: Chinese under `docs/zh-CN/`, English at the same path under `docs/` (`docs/README.md` lists them); `docs/zh-CN/process/` and `docs/zh-CN/research/` are in Chinese only, and no English edition is scheduled. When the spec or guide must change, change both editions in the same pull request; a difference between them is a defect. Each file links the other edition at its head, and `pnpm docs:translations` checks that and reports a file that fell behind the other. In an English document, link the English edition of a page that has one; `pnpm docs:translations` fails on a link to its Chinese edition. Do not start an English edition of a process or research document unless asked.

## Where the docs are, and which one wins

| Directory | Contents |
|---|---|
| `docs/zh-CN/spec/`, `docs/spec/` | Specification, in two editions aligned in meaning. **Behavior is defined here.** |
| `docs/zh-CN/guide/`, `docs/guide/` | Guide for first-time readers, in two editions aligned in meaning. If it disagrees with the spec, the spec wins; fix the guide. |
| `docs/zh-CN/process/decisions/` | Decision records: why a design is the way it is. |
| `docs/zh-CN/process/walkthroughs/` | Step-by-step walkthroughs of the spec on concrete scenarios. |
| `docs/zh-CN/research/` | Public technical research: data models, storage, protocols, evaluation methods and related design evidence. |

Competitor analysis, market and product snapshots, product positioning, pricing and commercial strategy belong in the internal repository, not here. Split mixed reports into distinct technical and commercial documents; do not maintain synchronized copies. Conclusions needed by the public design must stand on their own in this repository, without depending on internal research. Existing technical research stays in place; mark superseded advice and unverified claims during the pre-publication review rather than rewriting conclusions or deleting history.

Read the spec sections relevant to the task before implementing. Do not implement from the guide or from memory alone.

## Rules

- **Spec first.** A change in behavior updates the specification (`docs/zh-CN/spec/` and `docs/spec/`) in the same pull request; changes that affect reader understanding also update the guide (`docs/zh-CN/guide/` and `docs/guide/`).
- **Spec references.** Code comments refer to the specification by a file and a title in `«»`, as the English edition (`docs/spec/`) has it: `03-deletion «Version table»`. A title is a heading, a bold item or a table row's name of that file. A title only the Chinese edition has is reported. Quote running text in plain quotation marks, not `«»`, and only words the named file has. `pnpm docs:spec-refs` checks every reference; it does not check quotations.
- **Incompatible changes to the event format, the kernel invariants (K1–K14) or the operation contract** start with a decision record in `docs/zh-CN/process/decisions/` that is reviewed before the spec and code change. Do not change them directly.
- **The specification and the guide, in both editions, describe the design only.** Process information (dates, revision rounds, "it used to be X, now Y", review sources) belongs in `docs/zh-CN/process/`.
- **Use the spec's terms** (slot, source data, table data, conflict unit, `ver`, …). Do not invent synonyms.
- **Package dependency direction** follows [`docs/zh-CN/spec/02-architecture.md`](docs/zh-CN/spec/02-architecture.md) §11: the kernel does not depend on outer layers. The check scripts enforce it.
- **Never commit** secrets, internal addresses, or unrelated personal information. Test data is fictional.

## Toolchain

- Node 24.22.1 or later on the 24 line, or 26.12.1 or later (`.nvmrc` names the version CI runs; the nightly checks and those of a release branch also run on the 26 line), TypeScript strict mode, ESM only.
- pnpm workspace; Vitest for tests, fast-check for property tests; Biome for formatting and lint; Changesets for versioning.
- Before every push, run on the head at least `pnpm check:static` (type check, lint, dependency rules, doc links, JSON examples, the English documents' source lines, the claims index, the code's references to the specification, merge conflict markers) and the tests of the packages you changed; of the property tests, only the files you changed. Running the whole `pnpm check` locally is welcome, not required.
- CI is where the whole check runs: on every push to a pull request it runs `pnpm check` (as three jobs: `check:static`, `test:unit`, `test:prop`) with the quick checks, all of them required (on a pull request that changes nothing but documents, the examples and the web packages, `test:unit` and `test:prop` run just the tests that can read them, `scripts/doc-tests.ts`), and `test:browser` (the web components' guarantees in Chromium, not required yet). Open a pull request as a draft, and mark it ready for review only once every required check has passed on its head; do not bypass them. On `main` they run again after merges and nightly, with the tests on PostgreSQL in addition, and nightly on Node 26 LTS too. A failure on the default branch is fixed with priority.

## Commits

- Conventional Commits, scoped by package or doc area: `feat(kernel): …`, `fix(cli): …`, `docs(spec): …`.
- Every commit needs a `Signed-off-by` from a person (DCO). The sign-off is that person's certification, not yours: add it (`git commit -s`, with their name and email as the commit author) only when the person you work for has asked you to commit the change on their behalf. Never sign off on your own, and never sign off as a tool.
- Do not add trailers that attribute a commit to an AI tool (such as `Co-authored-by` for an assistant).
- Changes reach `main` only through pull requests, which a maintainer squash-merges. Every pull request targets `main`; a fix that has to be in a released version is cherry-picked by a maintainer onto its release branch (`release/0.<minor>`) after it is merged. Do not open a pull request against a release branch or push to one. Once a branch is pushed, add commits at its end, and keep it linear, without merge commits: a branch that is only behind `main` needs nothing, it is squashed onto `main` as it is. When the branch conflicts with `main`, or the required checks no longer pass on top of the latest `main`, rebase it onto the latest `main`, run on that head what is run before any push (above), push with `git push --force-with-lease`, and say so in the pull request (the old head, the new head, how each conflict was resolved); the required checks must then pass on the new head. A pushed branch is rewritten in this case only. The maintainer does not resolve conflicts on a contributor's branch.
- A pull request: fill in the template (what changes and why, what is left out on purpose, what you ran locally, and the head on which CI's required checks passed; leave a box unticked for what was not run); `Closes #<number>` goes in the description only, never in the title, the branch name or a commit message. Assign it to the account that opened it and label it (`bug`, `enhancement`, `documentation`, `spec`, `research`); open it as a draft until every required check has passed on its head, then mark it ready for review. Do not merge a pull request, approve your own, or resolve a review thread someone else opened; answer each thread, and after a push say on the pull request what changed. A push after an approval withdraws the approval. Do not run a failed check again until it passes, locally or in CI: read it, and fix it or say on the pull request why it is unrelated, with the failing test, its seed and its assertion as printed.
- Do not put an issue on a milestone or take one off; propose it on the issue (`CONTRIBUTING.md`, "What goes into a release"). A pull request may take the milestone of the issue it closes.
- What is written on a pull request or an issue is public: technical content only, in English.
- Before pushing to a branch you pushed earlier, check that it still exists on the remote (`git ls-remote origin refs/heads/<branch>`): its pull request may have been merged and the branch deleted, and a push would create it again.
- Split unrelated changes into separate commits. Commit only when asked.

## Tests

- To fix a bug, first write a test that reproduces it.
- Changes touching replay, deletion or revert must also pass the comparison tests against the reference evaluator (the authoritative definition is in `03-data-model/03-deletion.md` of the specification, in both editions: [`docs/spec/`](docs/spec/03-data-model/03-deletion.md), [`docs/zh-CN/spec/`](docs/zh-CN/spec/03-data-model/03-deletion.md)).
- Do not loosen assertions or change examples in the spec to make tests pass. When an example and the implementation disagree, find out which one is right first.
- Cases a property test must cover are built deterministically; a minimum hit rate only guards against the generator degrading as a whole. Turn every counterexample into a fixed case.
- Save the full output of a test run to a file before filtering it. Report a failure, even one that did not repeat and one in CI, with its seed, path and counterexample; do not rerun until green.
