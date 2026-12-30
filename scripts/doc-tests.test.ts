// doc-tests.ts: what a pull request can reach, and which tests run for it; `changedFiles` on a
// repository of the test's own.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  changedFiles,
  DOC_TESTS,
  isDocument,
  isWebFile,
  plan,
  reach,
  runAll,
  scriptArgs,
  shardOf,
  WEB_PACKAGES,
  WEB_TESTS,
  webTests,
  withDependents,
} from "./doc-tests.ts";

const ROOT = join(import.meta.dirname, "..");
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("isDocument", () => {
  it.each([
    "docs/spec/06-cli.md",
    "docs/a.json",
    ".changeset/x.md",
    "README.md",
    "AGENTS.md",
    // An example, its script too: no test runs it.
    "examples/x/README.md",
    "examples/x/verify.mjs",
    "examples/x/fixtures/a.json",
  ])("%s is one", (f) => expect(isDocument(f)).toBe(true));
  // A package's own Markdown is published, and read by its tests: the skills, the UI's README.
  it.each([
    "packages/skills/skills/baby-care/SKILL.md",
    "packages/ui/README.md",
    "packages/x/examples/README.md",
    ".changeset/config.json",
    ".github/workflows/ci.yml",
    ".github/PULL_REQUEST_TEMPLATE.md",
    "package.json",
    "scripts/docs/x.ts",
    // Under docs/, but no kind of file a document is: a script put there would be tested.
    "docs/x.ts",
    "docs/README",
  ])("%s is not", (f) => expect(isDocument(f)).toBe(false));
});

describe("reach", () => {
  const docs = "docs/a.md";
  const web = "packages/web/src/App.tsx";

  it("documents, the web packages, or both", () => {
    expect(reach([docs, "README.md", ".changeset/x.md"])).toEqual({ docs: true, web: false });
    expect(reach([web, "packages/ui/README.md"])).toEqual({ docs: false, web: true });
    expect(reach([web, docs])).toEqual({ docs: true, web: true });
  });

  it.each([
    "packages/kernel/src/index.ts",
    "packages/artifact/src/index.ts",
    "packages/test-backend/src/index.fixture.ts",
    // What depends on what is read from it.
    "packages/web/package.json",
    "packages/website/src/x.ts",
    "pnpm-lock.yaml",
    "package.json",
    "vitest.config.ts",
    "scripts/doc-tests.ts",
    ".github/workflows/ci.yml",
  ])("with %s among them, everything", (f) => {
    expect(isWebFile(f)).toBe(false);
    expect(reach([web, docs, f])).toBeUndefined();
  });

  it("not known, or no file: everything", () => {
    expect(reach(undefined)).toBeUndefined();
    expect(reach([])).toBeUndefined();
  });
});

describe("changedFiles", () => {
  function repo() {
    const cwd = mkdtempSync(join(tmpdir(), "saveslot-doc-tests-"));
    dirs.push(cwd);
    const git = (...a: string[]) =>
      execFileSync(
        "git",
        [
          "-c",
          "user.name=Robin",
          "-c",
          "user.email=robin@example.com",
          "-c",
          "commit.gpgsign=false",
          ...a,
        ],
        { cwd, encoding: "utf8", stdio: "pipe" },
      );
    const write = (f: string, text: string) => {
      mkdirSync(dirname(join(cwd, f)), { recursive: true });
      writeFileSync(join(cwd, f), text);
      git("add", "-A");
    };
    git("init", "-q", "-b", "main");
    write("docs/a.md", "one\n");
    write("src/x.ts", "export const x = 1;\n");
    git("commit", "-qm", "first");
    git("checkout", "-qb", "pr");
    return { cwd, git, write };
  }

  it("what the pull request changes, not what its base gained since", () => {
    const { cwd, git, write } = repo();
    write("docs/a.md", "two\n");
    git("commit", "-qm", "docs");
    git("checkout", "-q", "main");
    write("src/y.ts", "export const y = 1;\n");
    git("commit", "-qm", "code on main");
    git("merge", "-q", "--no-ff", "-m", "merge", "pr");
    expect(changedFiles(cwd)).toEqual(["docs/a.md"]);
  });

  it("a source file moved into docs/ is both names", () => {
    const { cwd, git } = repo();
    git("mv", "src/x.ts", "docs/x.ts");
    git("commit", "-qm", "move");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "merge", "pr");
    expect(changedFiles(cwd)?.sort()).toEqual(["docs/x.ts", "src/x.ts"]);
  });

  it("HEAD not a merge, or its parents not fetched: not known", () => {
    const { cwd, git, write } = repo();
    expect(changedFiles(cwd)).toBeUndefined();
    write("docs/a.md", "two\n");
    git("commit", "-qm", "docs");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "merge", "pr");
    const shallow = join(cwd, "shallow");
    git("clone", "-q", "--depth", "1", `file://${cwd}`, shallow);
    expect(changedFiles(shallow)).toBeUndefined();
  });
});

describe("DOC_TESTS", () => {
  it("every one is there", () => {
    expect(DOC_TESTS.filter((f) => !existsSync(join(ROOT, f)))).toEqual([]);
  });

  it("package.json's two scripts are read as Vitest's arguments", () => {
    const { scripts } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(scriptArgs(scripts["test:unit"])).toEqual([
      "run",
      ...["**/*.prop.test.ts", "**/*.slow.test.ts", "**/*.browser.test.ts"].flatMap((g) => [
        "--exclude",
        g,
      ]),
    ]);
    expect(scriptArgs(scripts["test:prop"])).toEqual([
      "run",
      "--passWithNoTests",
      ".prop.test.ts",
      ".slow.test.ts",
    ]);
  });
});

describe("the tests of the web packages", () => {
  it("are those of the packages that depend on one too, through others and by any kind of dependency", () => {
    const root = mkdtempSync(join(tmpdir(), "saveslot-doc-tests-"));
    dirs.push(root);
    const add = (dir: string, needs: object) => {
      mkdirSync(join(root, "packages", dir), { recursive: true });
      writeFileSync(
        join(root, "packages", dir, "package.json"),
        JSON.stringify({ name: `@example/${dir}`, ...needs }),
      );
    };
    const on = (dir: string) => ({ [`@example/${dir}`]: "workspace:*" });
    add("base", {});
    add("shown", { dependencies: on("base") });
    add("host", { devDependencies: on("shown") });
    add("app", { peerDependencies: on("host") });
    add("other", { dependencies: on("base") });
    expect(withDependents(root, ["shown"])).toEqual(["app", "host", "shown"]);
    expect(() => withDependents(root, ["gone"])).toThrow("packages/gone");
  });

  it("WEB_TESTS are there, and outside the packages whose tests all run", () => {
    const dirs = withDependents(ROOT, WEB_PACKAGES).map((p) => `packages/${p}/`);
    expect(WEB_TESTS.filter((f) => !existsSync(join(ROOT, f)))).toEqual([]);
    expect(WEB_TESTS.filter((f) => dirs.some((d) => f.startsWith(d)))).toEqual([]);
  });
});

describe("plan", () => {
  const files = (part: "unit" | "prop", changed: string[]) =>
    plan(ROOT, part, changed).flatMap((r) => ("except" in r.files ? ["everything"] : r.files));

  it("documents only: the tests that read them", () => {
    expect(files("unit", ["docs/a.md"])).toEqual(DOC_TESTS);
    expect(files("prop", ["docs/a.md"])).toEqual([]);
  });

  it("the web only: its tests and those elsewhere that read its files, no browser test", () => {
    const run = files("unit", ["packages/web/src/client.ts"]);
    expect(run).toEqual(webTests(ROOT).filter((f) => !f.endsWith(".browser.test.ts")));
    // One in each web package, and one of the daemon's, which imports the viewer's client by path.
    expect(run).toContain("packages/web/src/client.test.ts");
    expect(run).toContain("packages/ui/src/no-html.test.ts");
    expect(run).toContain("packages/daemon/src/server-web.test.ts");
    expect(run).not.toContain("packages/daemon/src/start.test.ts");
    expect(files("prop", ["packages/web/src/client.ts"])).toEqual([]);
  });

  it("the web and documents: both, each file once", () => {
    const run = files("unit", ["packages/web/src/client.ts", "docs/a.md"]);
    expect(run).toEqual(expect.arrayContaining([...DOC_TESTS, ...WEB_TESTS]));
    expect(new Set(run).size).toBe(run.length);
  });

  it("the web and one file of the kernel: everything, each test without what it is not listed for", () => {
    const runs = plan(ROOT, "unit", ["packages/web/src/client.ts", "packages/kernel/src/index.ts"]);
    expect(runs).toEqual(plan(ROOT, "unit", undefined));
    const [others, ...listed] = runs;
    expect(others?.closed).toEqual(["docs", "web"]);
    // What the first run leaves out, the others have, each file in one of them.
    const left = others !== undefined && "except" in others.files ? others.files.except : [];
    const rest = listed.flatMap((r) => ("except" in r.files ? [] : r.files));
    expect(rest.toSorted()).toEqual(left.toSorted());
    for (const r of listed) {
      for (const f of "except" in r.files ? [] : r.files) {
        expect(r.closed.includes("docs"), f).toBe(!DOC_TESTS.includes(f));
        expect(r.closed.includes("web"), f).toBe(!webTests(ROOT).includes(f));
      }
    }
  });
});

describe("shardOf", () => {
  it("gives each file to one shard, and a shard can be empty", () => {
    const shards = [1, 2, 3].map((n) => shardOf(["a", "b"], [`--shard=${n}/3`, "--bail=1"]));
    expect(shards.map((s) => s.files)).toEqual([["a"], ["b"], []]);
    expect(shards[0]?.args).toEqual(["--bail=1"]);
    expect(shardOf(["a", "b"], []).files).toEqual(["a", "b"]);
  });
});

it("a group that fails does not keep the ones after it from running, and is not covered by them", () => {
  const ran: number[] = [];
  const run = (code: number) => () => {
    ran.push(code);
    return code;
  };
  expect(runAll([run(0), run(1), run(0), run(2)])).toBe(1);
  expect(ran).toEqual([0, 1, 0, 2]);
  expect(runAll([run(0)])).toBe(0);
});
