// Runs on PostgreSQL the tests that open their stores through the test backend
// (02-architecture §11 «The test matrix»: the kernel's tests run on both backends), store-postgres's own,
// the server mode's control plane (service), whose database is PostgreSQL in that mode, and
// connector-core's tests that need a server.
//
// Usage: SAVESLOT_TEST_POSTGRES_URL=postgres://… node scripts/test-postgres.ts [vitest arguments…]
//        SAVESLOT_TEST_POSTGRES_URL=postgres://… node scripts/test-postgres.ts --connector-core [vitest arguments…]
//
// A file filter among the vitest arguments narrows the run to the files it matches, which must be
// in the list (`vitestArgs`, `outsideTheList`).
//
// With --connector-core it runs connector-core's tests only (`CONNECTOR_CORE`), as CI does on a
// pull request that touches the package. Its tests open connector-core on a database of the run
// on the server (packages/connector-core/src/testing/core.fixture.ts), and those that need
// transactions running at the same time, which PGlite never has, run there only.
//
// The tests are those of packages/store-pglite/src: they hold the kernel's tests on a real store,
// and with SAVESLOT_TEST_BACKEND=postgres the test backend gives them PostgreSQL where they ask for
// PGlite (packages/test-backend). No test file is changed for it. Left out, by name and with the
// reason, are the files that test PGlite's backend itself.
//
// Three files there start PGlite themselves, in memory, and are the same on any run:
// format-v1.test.ts, derived-eval.prop.test.ts and rsql-exec.prop.test.ts. Of connector-core's,
// database.test.ts tests the adapters themselves (PGlite in memory, and a `pg` pool stood in for)
// and is the same on any run; the local service its syncs write to keeps its store on PGlite.

import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import config from "../vitest.config.ts";

export const TESTED = [
  "packages/store-pglite/src",
  "packages/store-postgres/src",
  "packages/test-backend/src",
  // The server mode's control plane, whose database is PostgreSQL there.
  "packages/service/src/server-control-plane.test.ts",
  // Its four groups of tables, checked and upgraded the one way (two connections at once there).
  "packages/service/src/control-tables.test.ts",
  // Two invitations sent at once: the last place counted once, by the directory row's lock.
  "packages/service/src/invitation-access.test.ts",
  "packages/service/src/invitations.test.ts",
  // What an invitation gives: the share in the tenant and its row in the control database.
  "packages/service/src/artifacts/share-access.test.ts",
  "packages/service/src/oauth-server.test.ts",
  "packages/service/src/oauth-refresh.test.ts",
  "packages/service/src/oauth-device.test.ts",
  "packages/server/src/oauth/consent.test.ts",
  "packages/server/src/oauth/device-page.test.ts",
  // The confirmation page's tokens in remote authorization's tables, and the page over them.
  "packages/service/src/confirmations.test.ts",
  "packages/server/src/oauth/confirm-page.test.ts",
  "packages/server/src/oauth/operation-page.test.ts",
  "packages/service/src/server-tenant.test.ts",
  // Application-layer storage: its two layers of isolation are roles, a PostgreSQL server's.
  "packages/service/src/sql-role.test.ts",
  "packages/service/src/app-storage.test.ts",
  // The Artifact deletion register's tables in the control database.
  "packages/service/src/artifact-register-server.test.ts",
  "packages/service/src/artifact-settle.test.ts",
  "packages/service/src/artifacts/reads.test.ts",
  "packages/service/src/artifacts/writes.test.ts",
  "packages/service/src/artifacts/affected.test.ts",
  // Artifacts across a whole slot's deletion: the slot looked at in the transaction that writes.
  "packages/service/src/artifacts/frozen.test.ts",
  "packages/service/src/artifacts/frozen-races.test.ts",
  "packages/service/src/artifact-requests.test.ts",
  // A deletion's detail by another kind of item's ID: not found and not read, on the server mode's backend.
  "packages/service/src/deletion-detail-only.test.ts",
  "packages/service/src/internal-outcome.test.ts",
  "packages/service/src/tenant-pool.test.ts",
  "packages/service/src/server-auth.test.ts",
  // The server mode's connection tokens: a control plane and a tenant store, both PostgreSQL there.
  "packages/service/src/server-connections.test.ts",
  // The server mode's import: its staging databases, the swap in the directory, the drop.
  "packages/service/src/server-import.test.ts",
  // Deleting a whole tenant: its steps on the control database and the tenant's own databases.
  "packages/service/src/tenant-deletion.test.ts",
  // The web viewer's sessions: a redemption and a voiding on two connections at once.
  "packages/service/src/web-sessions.test.ts",
  // What web sessions ask for that waits for confirmation: its table, then both ends of it.
  "packages/service/src/pending-operations.test.ts",
  // Connections issued after a recent sign-in: the limit held by two connections at once.
  "packages/service/src/recent-login.test.ts",
  // Two processes' stores of one tenant reaching the same due deletion: carried out once.
  "packages/service/src/due-deletions-processes.test.ts",
  // The residue clean-up's lock across server processes: an advisory lock on the control database.
  "packages/service/src/residue-runner.test.ts",
  // `saveslot server init` on the control database.
  "packages/daemon/src/server-commands.test.ts",
  // `saveslot server user`, and the tenant's holder lock it takes.
  "packages/daemon/src/server-user-command.test.ts",
  // A whole tenant's deletion whose database was dropped, on the real control connection.
  "packages/daemon/src/server-deletions.test.ts",
  // `saveslot server start`: the process, and the contract tests over it.
  "packages/daemon/src/run-server.test.ts",
  "packages/daemon/src/server-contract.test.ts",
  // A whole slot's deletion end to end on the server: frozen, cancelled, due, immediate, exported and
  // imported, its import's staging database and swap included.
  "packages/daemon/src/slot-deletion-hosts.test.ts",
  // The web viewer's routes in server mode: its reads, unrecorded, against a tenant on PostgreSQL.
  "packages/daemon/src/server-web.test.ts",
  "packages/daemon/src/confirmations.test.ts",
  // The external login from the authorization request to the code, and "use another account".
  "packages/daemon/src/server-external-sign-in.test.ts",
  // Two processes of one build on one tenant, the newer upgrading its storage format, over HTTP.
  "packages/daemon/src/tenant-format-two-processes.test.ts",
  // A tenant's failed storage format upgrade backing off in the server, over HTTP.
  "packages/daemon/src/upgrade-backoff.test.ts",
  // A previous release and this build on one control database and one cell, and on a local store
  // (each release installed where SAVESLOT_TEST_PREVIOUS_<major>_<minor> says; skipped without it,
  // but in CI): 0.3, and 0.4.
  "packages/daemon/src/previous-release.test.ts",
  "packages/daemon/src/previous-release-0.4.test.ts",
  // The storage format's samples of the server mode: pg_dump scripts, restored and read.
  "packages/daemon/src/format-sample-server.test.ts",
  // `saveslot server restore`: the restore flow on a server tenant, from the service and the command.
  "packages/service/src/server-restore.test.ts",
  "packages/daemon/src/server-restore-command.test.ts",
  "packages/service/src/local-accounts.test.ts",
  "packages/service/src/local-identity.test.ts",
  "packages/service/src/external-identity.test.ts",
  "packages/service/src/oauth-assertion.test.ts",
  // log.reconcile's scratch database in that mode.
  "packages/service/src/reconcile.test.ts",
  // The local read buffer, PGlite's only: skipped there, listed for it asks which backend runs.
  "packages/service/src/flush-after-commit-error.test.ts",
  // connector-core on PostgreSQL, where its writes run at the same time.
  "packages/connector-core/src",
];

/**
 * Run a second time with the test backend's read-only connections off
 * (`SAVESLOT_TEST_READ_CONNECTIONS=0`, packages/test-backend/src/index.fixture.ts), after the run of
 * `TESTED` with them on: a tenant's opening, closing and pool, its import and restore, and the
 * application-layer storage, so that both configurations of a server stay covered.
 */
export const READS_OFF = [
  "packages/service/src/tenant-pool.test.ts",
  "packages/service/src/server-tenant.test.ts",
  "packages/service/src/server-import.test.ts",
  "packages/service/src/server-restore.test.ts",
  "packages/service/src/app-storage.test.ts",
];

/** connector-core's tests: what `--connector-core` runs. */
export const CONNECTOR_CORE = "packages/connector-core/src";

/** Files not run on PostgreSQL, each with why. */
export const EXCLUDED: readonly { readonly file: string; readonly why: string }[] = [
  {
    file: "packages/store-pglite/src/backend.test.ts",
    why: "tests PgliteBackend itself: the lock on the data directory, the owner file, the DB Worker, host fsync, and its own error class. What answers to these on PostgreSQL is tested in packages/store-postgres/src/backend.test.ts and edges.test.ts.",
  },
  {
    file: "packages/store-pglite/src/analyze.test.ts",
    why: "tests the planner's statistics a local store gathers itself (the DB Worker's ANALYZE at open and after a write, its events, its failures): PGlite runs PostgreSQL in single-user mode, with no autovacuum. On PostgreSQL autovacuum gathers them and the backend runs no ANALYZE of its own (02-architecture §7, PGlite and PostgreSQL), so there is nothing of this to test there.",
  },
  {
    file: "packages/store-pglite/src/upgrade.test.ts",
    why: "tests PgliteBackend's upgrade at open (its `formatUpgrade` option, the DB Worker's `upgrade` request, the ANALYZE after it, its events and error class). The upgrade on PostgreSQL, under the tenant's lock and the ownership epoch, is tested in packages/store-postgres/src/upgrade.test.ts.",
  },
  {
    file: "packages/store-pglite/src/format-6-upgrade.test.ts",
    why: "takes a local store back to format 5's shape and opens it with PgliteBackend's `formatUpgrade` option, its error class and its SQLSTATE. The step from 5 to 6 on PostgreSQL is tested by the server samples of format 5 (opened, upgraded, compared with a replay, indexes included) in packages/daemon/src/format-sample-server.test.ts, and the upgrade's transaction there by packages/store-postgres/src/upgrade.test.ts.",
  },
  {
    file: "packages/store-pglite/src/upgrade-format-9.test.ts",
    why: "stops the step from 8 to 9 half way with PgliteBackend's `formatUpgrade` option, and reads its SQLSTATE. On PostgreSQL the step is run on the server sample of format 8 (opened, upgraded, compared with a replay) in packages/daemon/src/format-sample-server.test.ts, and a step that fails there rolls back in packages/store-postgres/src/upgrade.test.ts.",
  },
  {
    file: "packages/store-pglite/src/stray-files.test.ts",
    why: "tests the files a local store's data directory holds that belong to no relation, found by PgliteBackend at open (its `onStrayFiles` option and the DB Worker's comparison with the database directory). On PostgreSQL saveslot does not see the server's data directory, and does not look for such files (02-architecture §8, a full disk while writing the WAL in server mode).",
  },
  {
    file: "packages/store-pglite/src/entity-keys-sample.test.ts",
    why: "unpacks the local sample of format 5 that holds an entity revoked whole (a PGlite data directory) and opens it. The server sample of the same history is opened, upgraded and compared with a replay on PostgreSQL in packages/daemon/src/format-sample-server.test.ts.",
  },
  {
    file: "packages/store-pglite/src/size-budget.slow.test.ts",
    why: "bounds the disk a local home takes per row (#59), measured on PGlite: on PostgreSQL the size depends on the server's own settings and on what else shares the database, and the server's operator sizes its disk.",
  },
];

/** Vitest options that take a value as the next argument, which is then not a file filter. */
const VALUE_OPTIONS = new Set([
  "-t",
  "--testNamePattern",
  "--reporter",
  "--outputFile",
  "--project",
  "-c",
  "--config",
  "-r",
  "--root",
  "--dir",
  "--shard",
  "--maxWorkers",
  "--pool",
  "--environment",
  "--exclude",
  "--testTimeout",
  "--hookTimeout",
  "--teardownTimeout",
  "--bail",
  "--retry",
  "--mode",
  "--sequence.seed",
]);

/** The arguments among `args` that Vitest takes as file filters: those not options or their values. */
function fileFilters(args: readonly string[]): string[] {
  const filters: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a.startsWith("-")) {
      if (!a.includes("=") && VALUE_OPTIONS.has(a)) i++;
      continue;
    }
    filters.push(a);
  }
  return filters;
}

/**
 * What the run gives Vitest after `vitest run`: `args` as given, each of `excluded` as an
 * exclusion, and `tested` only when `args` have no file filter. Vitest runs a file that any filter
 * matches, so `tested` given beside a file would run the whole list; a file filter alone narrows
 * the run to what it matches, which `outsideTheList` has already kept within `tested`.
 */
export function vitestArgs(
  args: readonly string[],
  tested: readonly string[],
  excluded: readonly string[],
): string[] {
  return [
    ...(fileFilters(args).length > 0 ? [] : tested),
    ...excluded.flatMap((file) => ["--exclude", file]),
    ...args,
  ];
}

/**
 * The test files that the file filters among `args` bring into the run although they are not in
 * `tested`. Vitest takes every argument that is not an option as a file filter and runs a file
 * that any filter matches, so a filter given here adds files to the run besides `tested`: one
 * outside it would run with `SAVESLOT_TEST_BACKEND=postgres`, which it was not written for, and
 * fail. A filter matches as Vitest matches it: the file's path from the repository, lower case,
 * contains the filter, or an absolute filter is a prefix of the file's path. `testFiles` are paths
 * from the repository.
 */
export function outsideTheList(
  args: readonly string[],
  tested: readonly string[],
  testFiles: readonly string[],
  repo: string,
): { readonly filter: string; readonly files: readonly string[] }[] {
  const filters = fileFilters(args);
  const inList = (file: string) => tested.some((t) => file === t || file.startsWith(`${t}/`));
  return filters
    .map((raw) => {
      const f = raw.replace(/:\d+$/, "");
      const rel = isAbsolute(f) ? relative(repo, f) : f.replace(/^\.\//, "");
      const files = testFiles.filter((file) => {
        if (isAbsolute(f) && resolve(repo, file).startsWith(f)) return true;
        const lower = file.toLowerCase();
        return lower.includes(f.toLowerCase()) || lower.includes(rel.toLowerCase());
      });
      return { filter: raw, files: files.filter((file) => !inList(file)) };
    })
    .filter((x) => x.files.length > 0);
}

/**
 * Every test file Vitest would run in this repository, as paths from it: the `include` patterns of
 * vitest.config.ts, so that what is checked is what Vitest selects from.
 */
export function testFilesOf(repo: string): string[] {
  const include = config.test?.include ?? [];
  return globSync(include, { cwd: repo }).filter((f) => !f.split("/").includes("node_modules"));
}

if (import.meta.main) {
  const url = process.env["SAVESLOT_TEST_POSTGRES_URL"];
  if (url === undefined || url === "") {
    console.error(
      "SAVESLOT_TEST_POSTGRES_URL is not set: it names the PostgreSQL to run the tests on.",
    );
    process.exit(2);
  }
  const onlyConnectorCore = process.argv[2] === "--connector-core";
  const args = process.argv.slice(onlyConnectorCore ? 3 : 2);
  const tested = onlyConnectorCore ? [CONNECTOR_CORE] : TESTED;
  const repo = resolve(import.meta.dirname, "..");
  const outside = outsideTheList(args, tested, testFilesOf(repo), repo);
  if (outside.length > 0) {
    for (const x of outside) {
      console.error(`not in this run's list: ${x.filter} brings in\n  ${x.files.join("\n  ")}`);
    }
    console.error(
      "These are not tests for PostgreSQL: run them as check-unit does, with pnpm vitest run and without SAVESLOT_TEST_BACKEND. Here, give only files of this run's list (TESTED in scripts/test-postgres.ts).",
    );
    process.exit(2);
  }
  const excluded = EXCLUDED.filter((x) => tested.some((dir) => x.file.startsWith(`${dir}/`)));
  for (const x of excluded) console.error(`not run on PostgreSQL: ${x.file}\n  ${x.why}`);
  const run = (files: readonly string[], env: Record<string, string>) =>
    spawnSync(
      process.execPath,
      [
        resolve(repo, "node_modules/vitest/vitest.mjs"),
        "run",
        ...vitestArgs(
          args,
          files,
          excluded.map((x) => x.file),
        ),
      ],
      {
        cwd: repo,
        stdio: "inherit",
        // Required: a run asked to be on PostgreSQL must not pass by skipping what needs it.
        env: {
          ...process.env,
          SAVESLOT_TEST_BACKEND: "postgres",
          SAVESLOT_TEST_POSTGRES_REQUIRED: "1",
          ...env,
        },
      },
    );
  const r = run(tested, {});
  // After the whole list only: a run given files runs those, as given.
  let off: ReturnType<typeof run> | undefined;
  if (!onlyConnectorCore && fileFilters(args).length === 0) {
    console.error("again with the read-only connections off (READS_OFF)");
    off = run(READS_OFF, { SAVESLOT_TEST_READ_CONNECTIONS: "0" });
  }
  process.exit(r.status !== 0 ? (r.status ?? 1) : (off?.status ?? 0));
}
