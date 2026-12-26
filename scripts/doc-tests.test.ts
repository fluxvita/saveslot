// doc-tests.ts: which pull requests change documents only, on a repository of the test's own.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { changedFiles, DOC_TESTS, documentsOnly, isDocument, scriptArgs } from "./doc-tests.ts";

const ROOT = join(import.meta.dirname, "..");
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("isDocument", () => {
  it.each(["docs/spec/06-cli.md", "docs/a.json", ".changeset/x.md", "README.md", "AGENTS.md"])(
    "%s is one",
    (f) => expect(isDocument(f)).toBe(true),
  );
  // A package's own Markdown is published, and read by its tests: the skills, the UI's README.
  it.each([
    "packages/skills/skills/baby-care/SKILL.md",
    "packages/ui/README.md",
    "examples/x/README.md",
    ".changeset/config.json",
    ".github/workflows/ci.yml",
    ".github/PULL_REQUEST_TEMPLATE.md",
    "package.json",
    "scripts/docs/x.ts",
    // Under docs/, but no kind of file a document is: a script put there would be tested.
    "docs/x.ts",
    "docs/README",
  ])("%s is not", (f) => expect(isDocument(f)).toBe(false));

  it("one file that is not a document, or no file, and everything runs", () => {
    expect(documentsOnly(["docs/a.md", "README.md"])).toBe(true);
    expect(documentsOnly(["docs/a.md", "packages/cli/src/run.ts"])).toBe(false);
    expect(documentsOnly([])).toBe(false);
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
