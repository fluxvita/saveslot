// The run on PostgreSQL (./test-postgres.ts): what it leaves out is there to be left out.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONNECTOR_CORE,
  EXCLUDED,
  outsideTheList,
  READS_OFF,
  TESTED,
  testFilesOf,
  vitestArgs,
} from "./test-postgres.ts";

const REPO = resolve(import.meta.dirname, "..");

/**
 * A test file that asks for a PostgreSQL server: a cell of one, a test run only when the backend
 * under test is PostgreSQL, or the server's address.
 */
const ASKS_FOR_POSTGRES =
  /testCell\(|TEST_BACKEND"?\]?\s*[!=]==?\s*"postgres"|"postgres"\s*[!=]==?\s*[\w.[\]"]*TEST_BACKEND|SAVESLOT_TEST_POSTGRES_URL/;

describe("the run on PostgreSQL", () => {
  it("runs again with the read-only connections off only files of its list", () => {
    expect(READS_OFF.length).toBeGreaterThan(0);
    for (const f of READS_OFF) {
      expect(existsSync(resolve(REPO, f)), f).toBe(true);
      expect(TESTED.includes(f), f).toBe(true);
    }
  });

  it("has a file for each of CI's shards in the second run too: Vitest refuses more shards than files", () => {
    const ci = readFileSync(resolve(REPO, ".github/workflows/ci.yml"), "utf8");
    const shards = Number(
      /run: pnpm test:postgres --shard=\$\{\{ matrix\.shard \}\}\/(\d+)$/m.exec(ci)?.[1],
    );
    expect(shards).toBeGreaterThan(1);
    expect(READS_OFF.length).toBeGreaterThanOrEqual(shards);
  });

  it("leaves out files that exist, are tests of what it runs, and each for a reason", () => {
    expect(EXCLUDED.length).toBeGreaterThan(0);
    for (const x of EXCLUDED) {
      expect(existsSync(resolve(REPO, x.file)), x.file).toBe(true);
      expect(
        TESTED.some((dir) => x.file.startsWith(`${dir}/`)),
        x.file,
      ).toBe(true);
      expect(x.file).toMatch(/\.test\.ts$/);
      expect(x.why.length, x.file).toBeGreaterThan(40);
    }
  });

  it("runs every test file that asks for a PostgreSQL server, or none would run it", () => {
    const asking = execFileSync("git", ["ls-files", "--", "packages/*.test.ts"], {
      cwd: REPO,
      encoding: "utf8",
    })
      .split("\n")
      .filter((f) => f !== "" && ASKS_FOR_POSTGRES.test(readFileSync(resolve(REPO, f), "utf8")));
    expect(asking.length).toBeGreaterThan(0);
    const missing = asking.filter(
      (f) =>
        !TESTED.some((dir) => f === dir || f.startsWith(`${dir}/`)) &&
        !EXCLUDED.some((x) => x.file === f),
    );
    // Add each to TESTED in scripts/test-postgres.ts: without a server the file is skipped, so
    // only the run on PostgreSQL runs it.
    expect(missing).toEqual([]);
  });

  it("takes a file for one asking for a PostgreSQL server by each way a file asks", () => {
    for (const asks of [
      "const cell = testCell(root);",
      'describe.skipIf(TEST_BACKEND !== "postgres")("on PostgreSQL", () => {});',
      'if (TEST_BACKEND === "postgres") return;',
      'it.runIf("postgres" === TEST_BACKEND)("x", () => {});',
      'process.env["SAVESLOT_TEST_BACKEND"] === "postgres"',
      'const url = process.env["SAVESLOT_TEST_POSTGRES_URL"] ?? "";',
    ]) {
      expect(ASKS_FOR_POSTGRES.test(asks), asks).toBe(true);
    }
    for (const not of ['describe.skipIf(TEST_BACKEND !== "pglite")', "TEST_BACKEND"]) {
      expect(ASKS_FOR_POSTGRES.test(not), not).toBe(false);
    }
  });

  it("is a script of the repository: pnpm test:postgres, and connector-core's alone", () => {
    const pkg = JSON.parse(readFileSync(resolve(REPO, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["test:postgres"]).toBe("node scripts/test-postgres.ts");
    expect(pkg.scripts["test:postgres:connector-core"]).toBe(
      "node scripts/test-postgres.ts --connector-core",
    );
  });

  it("runs connector-core's tests in the whole run too", () => {
    expect(existsSync(resolve(REPO, CONNECTOR_CORE))).toBe(true);
    expect(TESTED).toContain(CONNECTOR_CORE);
  });
});

describe("the run on PostgreSQL: file filters outside its list", () => {
  const files = [
    "packages/store-pglite/src/delete-op.test.ts",
    "packages/store-pglite/src/upgrade.test.ts",
    "packages/daemon/src/commands.test.ts",
    "packages/daemon/src/upgrade.test.ts",
    "packages/daemon/src/server-commands.test.ts",
  ];
  const tested = ["packages/store-pglite/src", "packages/daemon/src/server-commands.test.ts"];
  const outside = (args: string[]) => outsideTheList(args, tested, files, REPO);

  it("a file or directory of the list, and options, bring in nothing else", () => {
    expect(outside([])).toEqual([]);
    expect(outside(["packages/store-pglite/src/delete-op.test.ts"])).toEqual([]);
    expect(outside(["./packages/store-pglite/src/delete-op.test.ts:12"])).toEqual([]);
    expect(outside(["packages/daemon/src/server-commands.test.ts", "--reporter=default"])).toEqual(
      [],
    );
  });

  it("an option's value is not a filter: -t commands names a test, not a file", () => {
    expect(outside(["-t", "commands", "--reporter", "default"])).toEqual([]);
  });

  it("a file outside the list, as given or as an absolute path, is named", () => {
    expect(outside(["packages/daemon/src/commands.test.ts"])).toEqual([
      {
        filter: "packages/daemon/src/commands.test.ts",
        files: ["packages/daemon/src/commands.test.ts"],
      },
    ]);
    const abs = resolve(REPO, "packages/daemon/src/commands.test.ts");
    expect(outside([abs]).map((x) => x.files)).toEqual([["packages/daemon/src/commands.test.ts"]]);
  });

  it("a directory or a name that also matches files outside the list names those only", () => {
    expect(outside(["packages/daemon"])).toEqual([
      {
        filter: "packages/daemon",
        files: ["packages/daemon/src/commands.test.ts", "packages/daemon/src/upgrade.test.ts"],
      },
    ]);
    expect(outside(["upgrade"])).toEqual([
      { filter: "upgrade", files: ["packages/daemon/src/upgrade.test.ts"] },
    ]);
  });
});

describe("the run on PostgreSQL: what it gives Vitest", () => {
  const tested = ["packages/store-pglite/src", "packages/daemon/src/server-commands.test.ts"];
  const excluded = ["packages/store-pglite/src/upgrade.test.ts"];

  it("without a file filter, the whole list, less what it leaves out", () => {
    expect(vitestArgs(["-t", "commands"], tested, excluded)).toEqual([
      ...tested,
      "--exclude",
      "packages/store-pglite/src/upgrade.test.ts",
      "-t",
      "commands",
    ]);
  });

  it("with a file filter, that filter alone: Vitest runs a file any filter matches", () => {
    // Given beside the list's directories, a file would run with all of them.
    expect(
      vitestArgs(
        ["packages/store-pglite/src/delete-op.test.ts", "--reporter", "default"],
        tested,
        excluded,
      ),
    ).toEqual([
      "--exclude",
      "packages/store-pglite/src/upgrade.test.ts",
      "packages/store-pglite/src/delete-op.test.ts",
      "--reporter",
      "default",
    ]);
  });
});

describe("the run on PostgreSQL: the test files it checks against", () => {
  const files = testFilesOf(REPO);

  it("are those of Vitest's include, the evaluation tools' and nested scripts' among them", () => {
    expect(files.some((f) => f.startsWith("packages/store-pglite/src/"))).toBe(true);
    expect(files.some((f) => f.startsWith("evals/tools/"))).toBe(true);
    expect(files.some((f) => f.includes("/node_modules/"))).toBe(false);
  });

  it("a filter that brings in the evaluation tools' tests names them", () => {
    const named = outsideTheList(["evals"], TESTED, files, REPO).flatMap((x) => x.files);
    expect(named.length).toBeGreaterThan(0);
    expect(named.every((f) => f.startsWith("evals/tools/"))).toBe(true);
  });

  it("each entry of the list, given as a filter, brings in nothing outside it", () => {
    expect(outsideTheList(TESTED, TESTED, files, REPO)).toEqual([]);
  });
});
