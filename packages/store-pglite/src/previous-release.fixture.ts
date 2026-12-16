// A previous release, as published, for this package's tests against it: where it is installed,
// that it is the version its line is pinned to, and its libraries' code run in a Node process of
// their own. The daemon's previous-release.fixture.ts does the same for its tests; the daemon's is
// part of its build and cannot take this one.
//
// Each release line a test is written against is installed outside the repository, in a directory
// of its own named by SAVESLOT_TEST_PREVIOUS_<major>_<minor> (SAVESLOT_TEST_PREVIOUS_0_3 for 0.3.x),
// and is the version SAVESLOT_TEST_PREVIOUS_VERSIONS pins for that line ("0.3.0 0.4.3"), the list
// CI installs them from in its `test-postgres` job. Without the directory the test's file is
// skipped, and says so; with SAVESLOT_TEST_PREVIOUS_REQUIRED=1 its absence is an error.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The variable naming the install of release line `line` ("0.3"). */
const variable = (line: string): string => `SAVESLOT_TEST_PREVIOUS_${line.replace(".", "_")}`;

/** The version SAVESLOT_TEST_PREVIOUS_VERSIONS pins for release line `line`, if it pins one. */
function pinnedVersion(line: string): string | undefined {
  const of = (process.env["SAVESLOT_TEST_PREVIOUS_VERSIONS"] ?? "")
    .split(/\s+/)
    .filter((v) => v.startsWith(`${line}.`));
  return of.length === 1 ? of[0] : undefined;
}

/**
 * Release line `line`'s install directory, or undefined when the file is skipped (said on stderr,
 * with `what` the file tests): none is given, or the list pins no version of the line. With
 * SAVESLOT_TEST_PREVIOUS_REQUIRED=1 either is an error.
 */
export function previousRelease(line: string, what: string): string | undefined {
  const skip = (why: string): undefined => {
    if (process.env["SAVESLOT_TEST_PREVIOUS_REQUIRED"] === "1") {
      throw new Error(`SAVESLOT_TEST_PREVIOUS_REQUIRED=1, but ${why}`);
    }
    process.stderr.write(`skipped: ${what} (${why})\n`);
    return undefined;
  };
  const dir = process.env[variable(line)];
  if (dir === undefined || dir === "") return skip(`${variable(line)} names no install of it`);
  if (pinnedVersion(line) === undefined) {
    return skip(`SAVESLOT_TEST_PREVIOUS_VERSIONS pins no version of ${line}`);
  }
  return dir;
}

/**
 * The version installed in `dir`, when it is the one SAVESLOT_TEST_PREVIOUS_VERSIONS pins for
 * release line `line`; an error otherwise, or when the list pins none.
 */
export function checkInstall(dir: string, line: string): string {
  const pkg = join(dir, "node_modules", "@fluxvita", "saveslot");
  if (!existsSync(join(pkg, "dist", "bin.js"))) {
    throw new Error(`${variable(line)}: no saveslot installed in ${dir}`);
  }
  const { version } = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")) as {
    version: string;
  };
  const wanted = pinnedVersion(line);
  if (wanted === undefined) {
    throw new Error(`SAVESLOT_TEST_PREVIOUS_VERSIONS pins no version of ${line}`);
  }
  if (version !== wanted) {
    throw new Error(`${variable(line)} holds saveslot ${version}, not ${wanted}`);
  }
  return version;
}

/**
 * Runs `file` (a module) with the libraries of release line `line`, installed in `dir`, named in
 * its environment (KERNEL, ANCHOR, PGLITE): the JSON it writes. From a file, not `-e`: the
 * release's DB Worker is a thread of that process, and inherits its flags (`--input-type` is
 * taken only with `-e`).
 */
export function runPrevious(
  dir: string,
  line: string,
  file: string,
  env: Record<string, string>,
): Promise<unknown> {
  checkInstall(dir, line);
  const pkg = (name: string) => join(dir, "node_modules", "@fluxvita", name);
  const url = (p: string) => pathToFileURL(p).href;
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [file], {
      env: {
        PATH: process.env["PATH"] ?? "",
        KERNEL: url(join(pkg("saveslot-kernel"), "dist", "index.js")),
        ANCHOR: url(join(pkg("saveslot-kernel"), "dist", "store", "anchor-file.js")),
        PGLITE: url(join(pkg("saveslot-store-pglite"), "dist", "index.js")),
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    c.stdout.setEncoding("utf8").on("data", (d: string) => {
      out += d;
    });
    c.stderr.setEncoding("utf8").on("data", (d: string) => {
      err += d;
    });
    c.on("error", reject);
    c.on("close", (code) =>
      code === 0
        ? resolve(JSON.parse(out))
        : reject(new Error(`release ${line}'s script ended (${code}): ${err}`)),
    );
  });
}
