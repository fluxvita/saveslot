# Releasing

How SaveSlot is versioned and published (docs/zh-CN/spec/02-architecture.md §11 «发布»). Rules only; the
commands are the release workflow (`.github/workflows/release.yml`) and the scripts it calls.

## What is published

`npm install -g @fluxvita/saveslot` installs SaveSlot. That package and every package it needs at run
time, and the Artifact components, are published to npm under the `@fluxvita` scope: 14 packages, one [Changesets](https://github.com/changesets/changesets)
fixed group (`.changeset/config.json`), always at the same version. Besides them, a package that is
used apart from SaveSlot is released on a version line of its own (see "Packages on their own
version line").

| Package | Published | Why |
| --- | --- | --- |
| `@fluxvita/saveslot` | Yes | The entry: the `saveslot` command. Its interface is promised. |
| `cli`, `daemon` | Yes | The entry depends on them: the command line and the service. |
| `artifact`, `client`, `contract`, `contract-core`, `server`, `service`, `kernel`, `schema-core`, `store-pglite`, `store-postgres` | Yes | The command line and the service depend on them. |
| `ui` | Yes | The Artifact components, which the web viewer builds in and a deployer's console installs. Its components' properties and events are promised: before 1.0 they may change with the fixed group's minor versions, written in a changeset. Built by Vite in library mode besides `tsc -b` (`pnpm build` runs it). |
| `connector-core` | Yes, on its own line | What a host server embeds to take connectors' reports and sync them into subscribed slots; nothing the entry needs. |
| `connector-ts` | Yes, on its own line | The connector SDK, which connector authors install; nothing the entry needs. |
| `skills` | Yes, on its own line | The official skills, Agent Skill packages for kinds of records, which hosts install and serve; nothing the entry needs. |
| `reference`, `test-backend` | No | Test-only: the reference evaluator and the tests' storage backend. |
| `web` | No: its build goes in `daemon` | The web viewer, built into static files. `pnpm build` builds it and copies the files, with Vite's manifest of the hashed ones (`.vite/manifest.json`), into `daemon`'s `dist/web` (`scripts/copy-web.ts`, the target emptied first), where the server looks for them. |

The server mode is also published as a container image, `ghcr.io/fluxvita/saveslot:<version>` (see
"Container image").

Every package but the entry and `ui` is internal: its README opens by saying so, and its interface may change in
any release. Each package ships only `dist`, without test fixtures and build caches. Dependencies
between them are `workspace:*` in the repository and the exact version when published.
`pnpm check` checks all of this (`releaseProblems` in `scripts/smoke-install.ts`): the fixed group, the
`files`, public access, `repository`, `homepage`, `bugs`, the Node range and the READMEs, and that the
build copies the viewer's files into `daemon`.

## Versions

- Before 1.0 the version is 0.x. A minor version may change interfaces; it does not make existing data
  unreadable. The event format has a version of its own, independent of the package version
  ([`02-architecture.md` «格式版本、导出、导入与恢复»](docs/zh-CN/spec/02-architecture.md#格式版本导出导入与恢复)).
- Every release note names the version's upgrade kind for server mode: rolling (processes of the
  previous version and this one may run together), or stop-all with the reason (a change to the format
  of the control database's tables is always stop-all); and whether going back to the previous version
  is possible once this one has run ([`02-architecture.md` «格式版本、导出、导入与恢复»](docs/zh-CN/spec/02-architecture.md#格式版本导出导入与恢复),
  decision 8 of [`server-more-than-one-process.md`](docs/zh-CN/process/decisions/server-more-than-one-process.md)).
- Every change a user can notice comes with a changeset (`pnpm changeset`) in the same pull request.
  The changelogs (`packages/*/CHANGELOG.md`) are written by `changeset version` from them, never by hand.
  `pnpm changesets:check` checks a pull request for it: a `fix`, `feat` or `perf` that changes a
  file under `src/` of a published package, other than a test, adds a changeset, or its description
  has a line `No changeset: <reason>`. It reads the pull request from `SAVESLOT_CI_BASE`,
  `SAVESLOT_CI_TITLE` and `SAVESLOT_CI_BODY`.
- A release's git tags are on the commit that was published, a commit of the release branch (see
  "Branches"): one per package, as `changeset tag` / `changeset publish` make them
  (`@fluxvita/saveslot@<version>`, `@fluxvita/saveslot-kernel@<version>`, …), and one for the whole
  release, `v<version>` (`v0.1.0-rc.0`, `v0.1.0`). A package on its own line is tagged
  `<line>-v<version>` (`connector-core-v0.1.0`).

## Branches

- `main` is the development line of the next version. Every pull request targets `main`, those of
  outside contributors too.
- `release/0.<minor>` is the release branch of a minor version. It is made from `main` when that
  minor version enters the last stretch before its release, and from then on takes only fixes and the
  documentation and CI changes the release needs, no new features.
- `main` first, then the release branch: a change that has to be in a release branch is merged into
  `main` as usual, and a maintainer cherry-picks that squash commit onto the release branch
  (`git cherry-pick -x`, so that the message names the original commit). No pull request targets a
  release branch, and nothing is developed on one.
- Versions are released from the release branch: `v0.<minor>.0`, its patch versions and its
  prereleases (rc). Their tags are on commits of that branch.
- Release branches are protected: only maintainers merge into them or cherry-pick onto them, force
  pushes are refused, and they are not deleted.

## A release

1. The two editions of the documents are brought in line first. `pnpm docs:translations` lists
   the documents whose other edition changed after them (a warning, not a failure), and
   `git grep -l -e "The Chinese edition has changed since" -e "英文版此后有改动" -- docs` the ones
   marked as behind. Each is brought in line in a pull request to `main`, with that line removed,
   and cherry-picked onto the release branch, until both lists are empty on the release branch.
   When a commit changed one edition in a way that has no counterpart in the other (a link to a
   file of that language alone, say), and every pair of documents it touches was checked to be
   still aligned in meaning, the commit goes into `IN_LINE_COMMITS` in
   `scripts/check-translations.ts`, with its full id and why, instead: it then no longer dates
   either file, and a later change to either still does. A commit cherry-picked onto the release
   branch has an id of its own there, and is listed too.
2. A release that brings a new event format version (09-event-format §1.7; 0.4.0 is the first, with
   version 2) pins it before the version is set (step 3): its set of (type, `v`) is added as a fixed
   copy to `SETTLED` in `packages/contract-core/src/event/event-format.test.ts`, in a pull request
   to `main` cherry-picked onto the release branch, as in step 1. A version never changes once its
   release ships, but the test requires a copy only of the versions below the latest; without this
   step, a `v` filed into the released version afterwards is caught only by a parse test that
   happens to list it. A 0.x.y that only fixes defects brings no new version and has no such step.
3. The version is set on the release branch. First, `pnpm exec changeset status --verbose` there
   must compute every package's next version from the last version released: if it starts from an
   older one, the previous release was not brought back to `main` (step 6), and that is done first.
   Then a maintainer adds the commit `chore(release): <version>` there, which runs
   `pnpm release:line version saveslot`: `changeset version` for the fixed group, the versions and
   the changelogs, leaving the changesets of the packages on their own line for their releases.
   Changesets will not ignore a package a fixed-group package depends on (service depends on
   skills), so for the run the script sets aside the changesets that name only packages on their
   own line, and runs a changeset that also names fixed-group packages with those alone. Afterwards
   it puts them back: whole if the run did not consume them, and otherwise what is left of them, a
   changeset of the packages on their own line. It stops if one of those packages changes version
   all the same. Should it have to be done by hand: take every package on its own line out of the
   changesets for the run, setting aside a changeset that names only such packages; run
   `pnpm exec changeset version` with `--ignore <package>` for each package on its own line that no
   published package left in the run depends on, directly or through another (dev dependencies do
   not count); read back that the fixed group has the new version and the packages on their own
   line kept theirs; and put back what was taken out under each changeset's own name before
   committing (in pre mode the consumed changesets are in `.changeset/pre/`, with the fixed group's
   packages only). A
   release branch cut before packages had lines of their own has no such package and no
   `scripts/release-line.ts`: there it is still plain `pnpm changeset version`. Before the first
   release of a minor version it also leaves Changesets pre mode (`changeset pre exit`). This commit is the one made on
   the release branch itself: until the release there is nothing in it for `main`.
4. On that push to the release branch, the release workflow builds, runs `pnpm smoke:install` (a
   throwaway local registry, an install from it, the installed `saveslot` run, and the web viewer's
   files checked in the installed `daemon`: the entry page free of inline code, the assets, and the
   manifest, without which every file would be served `no-cache`; and `ui` installed in a clean
   project with React, where Node imports each entry, renders once, reads `styles.css` and finds
   the chunks loaded on demand), and publishes the
   versions that are not on npm yet with `changeset publish`, as `latest`, with provenance, through
   npm trusted publishing (see "Credentials"). The packages on their own line are left out: the
   workflow marks them private in its working tree first (`pnpm release:line hide`), so they get
   no tag either. Then it tags the commit `v<version>` and pushes it with the packages' tags that
   `changeset publish` made, one for each package it published, and fails if one of them is not on
   that commit; and it has the container image of that commit built and pushed as `<version>` and
   `latest` (see "Container image").
5. Only a commit whose `ci` passed on the release branch is released: the release workflow runs after
   `ci` on the same push and stops if it failed. The property soak is not part of `ci`: it is a
   search, run nightly on `main` and by hand (`.github/workflows/soak.yml`), and what it finds is
   opened as issues labelled `soak`. It is green only if it ran every property test file at least
   once; the files it did not reach are named in its summary. Before the version commit (step 3) the maintainer runs the soak
   by hand on the release branch, reads its result and the open `soak` issues, and the release notes
   list the ones still open.
6. After the release the maintainer brings the release commit to `main` in a pull request (the
   versions, the changelogs, and the changesets it used up), so that the next version on `main` starts
   from the released one. The same pull request moves the default image version in
   `deploy/compose.yaml` (`SAVESLOT_VERSION`) to the released one. A release is not finished until
   this pull request is merged.
7. Once the versions are published (the same condition as for the container image), the release
   workflow points `next` at the release for every published package (`changeset publish` moves
   only `latest`, so `next` would stay on the last prerelease and `@next` would be older than
   `@latest`), and creates the GitHub Release for `v<version>`, its notes gathered from the
   version's section of the packages' changelogs.
8. The maintainer checks them: `npm dist-tag ls @fluxvita/saveslot` shows `next` and `latest` on
   the version, the Release is there, and `git ls-remote --tags origin "v<version>" "*@<version>"`
   lists `v<version>` and one tag for each published package. What the workflow did not do, the maintainer does by hand:

   ```sh
   v=<version>
   for p in saveslot saveslot-artifact saveslot-cli saveslot-client saveslot-contract saveslot-contract-core \
            saveslot-daemon saveslot-kernel saveslot-schema-core saveslot-server saveslot-service \
            saveslot-store-pglite saveslot-store-postgres saveslot-ui; do
     npm dist-tag add "@fluxvita/$p@$v" next
   done
   git tag -a "@fluxvita/<package>@$v" -m "@fluxvita/<package>@$v" <commit>   # each tag it reported missing
   git push origin "refs/tags/@fluxvita/<package>@$v"
   gh release create "v$v" --verify-tag --title "v$v" --notes-file <notes> --latest
   ```

Nothing is published from a laptop, except the prerelease below, and the first version of a package
on its own line where npm requires it (see "Credentials"). npm provenance needs a public
repository and a GitHub-hosted runner, so it starts with the first release from the public repository.

## Packages on their own version line

A package that people use apart from SaveSlot, and that depends on none of the workspace's
packages, can be released on a version line of its own: `connector-core`, `connector-ts` and
`skills`, each from 0.1.0. Such a package is listed in `OWN_LINES` (`scripts/smoke-install.ts`),
is not in the fixed group, ships the root's `LICENSE` and `NOTICE`, and its README does not call it
internal; `pnpm check` checks this (`releaseProblems`). Besides its build it ships only the folders
of data it reads at run time that `OWN_LINE_DATA` names (the `skills/` of `skills`). Its versions
follow its own changes, not SaveSlot's: before 1.0 a minor version may change its interface, a patch
version does not.

The fixed group depends on no such package, but for one edge, listed in `OWN_LINE_DEPENDENCIES`:
`service` depends on `skills`, which it reads at run time to give agents the official skills
(02-architecture §11). Each line of `skills` names the tools of one SaveSlot (0.1.x those of 0.4,
0.2.x those of 0.5, 0.3.x those of 0.6), and `service` depends on its line by `workspace:^`, published as `^<the
version of skills in the repository>`. So installing or upgrading saveslot takes the latest skills
of that line, and a release of the line reaches users then, and a hosted service when it is
deployed again. `releaseProblems` allows that edge only, and only as `workspace:^`;
`publishedRangeProblems`, which `pnpm smoke:install` runs, refuses to publish the fixed group unless
the repository's `skills` is a release of the line, at or above its first (not a prerelease: `^0.2.0`
takes no `0.2.0-rc.x`). The smoke publishes that `skills` to its registry before the group and
checks that the installed service reads the skills.

When SaveSlot renames its tools, `skills` starts a new line, and the order is:

1. Release the first version of the new line (`0.2.0`) as a release, not a prerelease, but under the
   dist-tag `next`: run the `release-line` workflow with `next` ticked. `latest` stays on the old
   line, so whoever installs `skills` alone for the SaveSlot already out still gets its tools.
2. Move `OWN_LINE_DEPENDENCIES` to the new line's first version in the same pull request that moves
   SaveSlot's tools, then release SaveSlot's rc versions: they depend on the new line.
3. Once SaveSlot's release is out, point `latest` at the line: `npm dist-tag add
   @fluxvita/saveslot-skills@<version> latest`, and read it back with `npm dist-tag ls`.

Later releases of the line go out as usual, as `latest`. A fix to the old line is released from a
branch cut at its last tag.

Source that such a package must share with the fixed group, word for word, is not imported from it
and not copied by hand. It lives in `shared/contract-values/` (how units, dimensions, decimals and
date-time text are written, as the kernel accepts them), a directory that is no package and is never
published. `node scripts/shared-sources.ts --write` copies its files into the `src/shared/` of each
package that builds them in (contract-core, schema-core, connector-core), so each builds and ships
its own copy; `pnpm check:static` (`pnpm shared`) checks that every copy is its shared file, that
what a copy imports is copied too, and that the built copies (`dist/shared/`) are the same in every
package. A change is made in `shared/contract-values/` and copied with the script.

- **Changesets.** A change to it comes with a changeset that names only packages of its line, as
  the lines are versioned apart; the `changesets` check of a pull request refuses one that names
  packages of two lines, or a private package. The fixed group's release leaves these changesets
  alone (`pnpm release:line version saveslot`), and the line's release consumes them.
- **A release** of the line's newest minor is made from `main` (a fix to an older minor, below):
  1. A maintainer opens a pull request `chore(release): <line> <version>` (`chore(release):
     connector-core 0.1.0`) made by `pnpm release:line version <line>`: `changeset version` for that
     package alone, its version and changelog (for connector-ts also `SDK_VERSION` in
     `src/version.ts`, which the SDK sends in `User-Agent` without reading a file). Not while
     `.changeset/pre.json` exists: in pre mode every line would be versioned as a prerelease.
  2. Once it is merged and `ci` has passed on that commit of `main`, the maintainer runs the
     `release-line` workflow (`.github/workflows/release-line.yml`) by hand on `main`, with the
     line. It refuses a commit whose `ci` did not pass on its push to the branch it runs on, and
     does nothing when the version is tagged or on npm already. It builds, runs `pnpm release:line
     smoke <line>` (the package packed as npm gets it, checked to hold its build, types, README,
     `LICENSE` and `NOTICE` and nothing of the sources or tests, installed in a clean project,
     imported, and its types resolved), and
     publishes it with provenance through npm trusted publishing: as `latest`, or as `next` for a
     prerelease (`<version>-rc.<n>`). A release older than the one npm has as `latest` goes out as
     `latest-<x.y>` instead (below). Then it tags the commit `<line>-v<version>` and creates its
     GitHub Release, notes from the package's changelog, not marked as the latest release.
  3. The maintainer checks `npm dist-tag ls @fluxvita/saveslot-<line>`: `latest` (or `next`) on the
     version, and the other packages' versions unchanged.
- **A fix to an older minor** (`0.1.x` once `main` has moved the line to `0.2`) is released from a
  release branch of the line, `release/<line>-<x.y>` (`release/skills-0.1`), cut from the minor's
  last tag (`skills-v0.1.2`) when it is first needed. It takes changes as SaveSlot's release
  branches do ("Branches"): the fix is merged into `main` first, with a changeset naming only the
  line's package, and a maintainer cherry-picks that squash commit onto the branch
  (`git cherry-pick -x`) and pushes it; no pull request targets the branch. The version commit
  `chore(release): <line> <version>`, made by `pnpm release:line version <line>`, is likewise added
  on the branch by a maintainer, as in "A release" step 3. Once `ci` has passed on that push, the
  maintainer runs the `release-line` workflow by hand on the branch, with the line; it runs on
  `main` and on its own line's branch only. The workflow run is the branch's own copy of
  `release-line.yml`: a branch cut from a tag older than the workflow's runs on a release branch
  first gets that change cherry-picked onto it, and a later fix to the workflow on `main` applies
  to the branch once it is cherry-picked there too. If npm's
  `latest` of the package is newer, the release goes out as `latest-<x.y>` (`latest-0.1`) and
  `latest` stays where it is; otherwise as `latest`. The release workflow of SaveSlot
  (`release.yml`) publishes nothing from such a branch: it publishes from `release/<major>.<minor>`
  only. The maintainer then reads `npm dist-tag ls @fluxvita/saveslot-<line>` back.
- **Before a release**, the smoke runs locally the same way: `pnpm build && pnpm release:line smoke
  <line>`.

## Container image

The server mode's image is built from `deploy/Dockerfile` with the repository root as the context
(as `deploy/build-image.sh` does) and published to the GitHub container registry:
`ghcr.io/fluxvita/saveslot:<version>`, one tag for `linux/amd64` and `linux/arm64`, with a provenance
attestation. `<version>` is the entry package's version at the commit built. The image carries the
web viewer's files with `daemon` (its `dist/web`), and its build fails when they or their manifest are
not there. The image workflow (`.github/workflows/image.yml`) does it:

- On pull requests and on pushes to `main` and release branches it builds both platforms and pushes
  nothing.
- After the release workflow has published a release to npm, it builds the published commit and
  pushes it as `<version>` and `latest`.
- By hand (`workflow_dispatch`), for a git tag `v<version>`: to publish a prerelease's image, or to
  retry a release's. The tag must name the entry package's version at that commit. `latest` is added
  only when asked, and never to a prerelease.

The registry may answer "not found" for a while for what was just pushed, so the job tries each of
its steps there again a few times. When only the attestation still fails, the job fails and says that
the image itself is out. Then:

1. Wait some minutes and run the failed job again (`gh run rerun <run> --failed`): it makes the same
   tags, of the same digest, and the attestation again. Do not start the workflow by hand for the
   tag instead: that builds the image anew, and the tags then name another digest.
2. If it still fails, see what is missing, by the digest the job gave:
   `gh attestation verify oci://ghcr.io/fluxvita/saveslot@<digest> --repo fluxvita/saveslot` asks the
   repository, and with `--bundle-from-oci` the registry. When the first passes, whoever verifies the
   image with `gh` as it is by default is served, and only the registry's copy is missing: the
   release needs nothing more.

Run the job again only within a day of the build, and only while this is still the newest release.
The digests it makes the tags from are kept for one day: after that it fails before it makes a tag.
Once a newer release is out, it would put `latest` back on this older image.

The image holds no credential; the workflow pushes with its own token, scoped to the job
(`packages: write`).

## Prereleases

- A prerelease is `<version>-rc.<n>` (Changesets pre mode, `changeset pre enter rc`). It is published
  with the dist-tag `next`, never `latest`, and is not supported (see `.github/SECURITY.md`). Like a release,
  it is made from the release branch and tagged there.
- While `.changeset/pre.json` exists the release workflow publishes nothing.
- A maintainer publishes it from their own machine, from the version commit on the release branch,
  once its `ci` has passed (as for a release), after `pnpm install --frozen-lockfile && pnpm build
  && pnpm smoke:install`, with `pnpm -r publish --tag next --no-git-checks`. Not with `changeset
  publish`: in pre mode it refuses `--tag`, and without it the packages get the dist-tag `rc`. npm
  asks for the second factor in an interactive terminal, so this runs in one; a run cut short is run
  again, and the versions already on npm are skipped. Then the maintainer tags that commit (`pnpm
  changeset tag`, and `v<version>`), pushes the tags and checks every package's `next` and `latest`
  (`npm dist-tag ls`). Its container image is pushed by hand from the `v<version>` tag (see
  "Container image"), without `latest`.
- A prerelease published by hand carries no provenance.

## Credentials

- The release workflow publishes with npm trusted publishing: each published package trusts the
  GitHub Actions workflow `release.yml` of `fluxvita/saveslot`, in the environment `npm`, with
  "Allow npm publish" and "Allow npm dist-tag" on. pnpm (12.12.1 or later) trades the job's OIDC
  token (`id-token: write`) for a short-lived npm token, for `pnpm publish` and `pnpm dist-tag`. The repository stores no npm token,
  and the workflow configures none.
- A package added to the published set gets the same trusted publisher before the release that first
  publishes it. A trusted publisher that has not published within 2 days of being created expires, so
  it is set up shortly before that release.
- A package on its own line trusts the workflow `release-line.yml` instead, in the same environment
  `npm` (same repository, "Allow npm publish" and "Allow npm dist-tag" on).
- Both workflows' publish jobs run in the GitHub environment `npm`, whose deployment branches are
  `main` and `release/**`: `release.yml` runs on `main` when `ci` finishes on a release branch (a
  `workflow_run` run is on the default branch) and on a release branch when retried by hand;
  `release-line.yml` runs on `main` only, by its own condition. A copy of either workflow changed on
  another branch gets no token npm accepts. Every published package's trusted publisher on npm,
  for either workflow, names the environment `npm`; one that does not refuses the workflow once it
  runs in the environment. Set up once:
  1. A repository admin creates the environment `npm` (Settings → Environments), with "Deployment
     branches and tags" set to "Selected branches and tags" and the rules `main` and `release/**`.
     Check that `npm` exists with those rules before a workflow that names it first runs: a run that
     names an environment not there yet makes it, with no branch rule.
  2. An owner of the `@fluxvita` scope sets, for each published package, the trusted publisher on
     npm (the package's Settings → Trusted publishing → GitHub Actions): repository
     `fluxvita/saveslot`, environment `npm`, and the workflow file `release.yml` for the fixed
     group or `release-line.yml` for a package on its own line. A fixed-group package's trusted
     publisher gets the environment once `release.yml` on `main` names it, before the next release.
     A package on its own line's is set up shortly before the line's first release (`connector-ts`
     is on npm already, 0.0.1, so its trusted publisher can be set up first; `skills` is not on
     npm before its first release).

  Where npm sets up a trusted publisher only for a package that is on npm already, that first
  version is published by an owner by hand instead, with two-factor authentication, from the
  release commit: `pnpm build && pnpm release:line smoke <line>`, then `pnpm publish --tag latest`
  in the package's directory (no provenance), the tag `<line>-v<version>` pushed, and its GitHub
  Release made as the workflow makes it; the trusted publisher is added right after, and every
  later version goes through the workflow.
- Once the workflow has published through OIDC, each package's publishing access is "Require
  two-factor authentication and disallow tokens". A maintainer publishing by hand (a prerelease, or
  moving `next` in step 8 of "A release") signs in to npm with two-factor authentication.
