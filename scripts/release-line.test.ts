// Tests for the version lines of the release (./release-line.ts): which packages each line
// versions, its tags, and what a packed package of a line must hold.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  EXPECTED_EXPORTS,
  FIXED_LINE,
  hide,
  holdsFor,
  ignoredFor,
  lineOf,
  outsideOf,
  packageOf,
  parseChangeset,
  releaseNotes,
  tagOf,
  tarballProblems,
  VERSION_CONSTANTS,
  version,
  withVersion,
} from "./release-line.ts";
import { OWN_LINES } from "./smoke-install.ts";

const REPO = resolve(import.meta.dirname, "..");
const CORE = "@fluxvita/saveslot-connector-core";

describe("the version lines", () => {
  it("version the fixed group without the packages on a line of their own, and each of those alone", () => {
    expect(outsideOf(REPO, FIXED_LINE)).toEqual(Object.keys(OWN_LINES).sort());
    // The fixed group depends on skills (service), so Changesets does not let it be ignored: its
    // changesets are held instead.
    expect(ignoredFor(REPO, FIXED_LINE)).toEqual([CORE, "@fluxvita/saveslot-connector-ts"]);
    expect(outsideOf(REPO, "skills")).toContain("@fluxvita/saveslot-service");
    expect(ignoredFor(REPO, "skills")).toEqual([...outsideOf(REPO, "skills")].sort());
    const core = ignoredFor(REPO, "connector-core");
    expect(core).toContain("@fluxvita/saveslot");
    expect(core).toContain("@fluxvita/saveslot-kernel");
    expect(core).not.toContain(CORE);
    expect(() => ignoredFor(REPO, "nothing")).toThrow("no version line nothing");
    expect(() => outsideOf(REPO, "nothing")).toThrow("no version line nothing");
  });

  it("tag a version by its line", () => {
    expect(tagOf(FIXED_LINE, "0.4.0")).toBe("v0.4.0");
    expect(tagOf("connector-core", "0.1.0")).toBe("connector-core-v0.1.0");
    expect(lineOf(CORE)).toBe("connector-core");
    expect(packageOf("connector-core")).toBe(CORE);
    expect(lineOf("@fluxvita/saveslot")).toBeUndefined();
  });

  it("keep a version written in a package's source the package's own", () => {
    for (const [line, { file, name }] of Object.entries(VERSION_CONSTANTS)) {
      const pkg = packageOf(line);
      const dir = file.split("/src/")[0] as string;
      const version = (
        JSON.parse(readFileSync(join(REPO, dir, "package.json"), "utf8")) as {
          name: string;
          version: string;
        }
      ).version;
      expect(readFileSync(join(REPO, file), "utf8"), `${pkg} ${name}`).toContain(
        `export const ${name} = ${JSON.stringify(version)};`,
      );
    }
    const text = '// x\nexport const SDK_VERSION = "0.0.1";\n';
    expect(withVersion(text, "SDK_VERSION", "0.1.0")).toBe(
      '// x\nexport const SDK_VERSION = "0.1.0";\n',
    );
    expect(() => withVersion("nothing", "SDK_VERSION", "0.1.0")).toThrow("no SDK_VERSION");
  });

  it("name what a clean project imports from each package on a line of its own", () => {
    for (const line of Object.values(OWN_LINES)) {
      expect(EXPECTED_EXPORTS[line]?.length, line).toBeGreaterThan(0);
    }
  });

  it("are a script of the repository, and the release workflow leaves the own lines out", () => {
    const pkg = JSON.parse(readFileSync(resolve(REPO, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["release:line"]).toBe("node scripts/release-line.ts");
    const release = readFileSync(resolve(REPO, ".github/workflows/release.yml"), "utf8");
    const hidden = release.indexOf("node scripts/release-line.ts hide");
    expect(hidden).toBeGreaterThan(0);
    expect(hidden).toBeLessThan(release.indexOf("pnpm changeset publish"));
  });
});

describe("a packed package of a line", () => {
  const ENTRIES = [
    "package/package.json",
    "package/README.md",
    "package/README.zh-CN.md",
    "package/LICENSE",
    "package/NOTICE",
    "package/dist/index.js",
    "package/dist/index.d.ts",
    "package/dist/core.js",
  ];
  const MANIFEST = {
    name: CORE,
    version: "0.1.0",
    exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
    devDependencies: { "@fluxvita/saveslot-connector-ts": "0.1.0" },
  };

  it("holds the build, its types, the README, the license and the notice", () => {
    expect(tarballProblems(ENTRIES, MANIFEST)).toEqual([]);
  });

  it("holds the data folders its line ships besides, and nothing else outside the build", () => {
    const skills = ["package/skills/a/SKILL.md", "package/skills/a/references/t.json"];
    expect(tarballProblems([...ENTRIES, ...skills], MANIFEST, ["skills"])).toEqual([]);
    expect(tarballProblems([...ENTRIES, ...skills], MANIFEST)).toEqual([
      "the tarball holds skills/a/SKILL.md, which is not to be shipped",
      "the tarball holds skills/a/references/t.json, which is not to be shipped",
    ]);
    expect(tarballProblems([...ENTRIES, "package/skillsx/a.md"], MANIFEST, ["skills"])).toEqual([
      "the tarball holds skillsx/a.md, which is not to be shipped",
    ]);
  });

  it("reports what it lacks, and what is not to be shipped", () => {
    expect(
      tarballProblems(
        [
          ...ENTRIES.filter((e) => !/LICENSE|NOTICE/.test(e)),
          "package/src/core.ts",
          "package/dist/testing/core.fixture.js",
          "package/dist/.tsbuildinfo",
        ],
        MANIFEST,
      ),
    ).toEqual([
      "the tarball has no LICENSE",
      "the tarball has no NOTICE",
      "the tarball holds src/core.ts, which is not to be shipped",
      "the tarball holds dist/testing/core.fixture.js, which is not to be shipped",
      "the tarball holds dist/.tsbuildinfo, which is not to be shipped",
    ]);
  });

  it("reports a manifest a registry should not get: private, a workspace range, exports to the sources or outside it", () => {
    expect(
      tarballProblems(ENTRIES, {
        ...MANIFEST,
        private: true,
        devDependencies: { "@fluxvita/saveslot-connector-ts": "workspace:*" },
        exports: { ".": { source: "./src/index.ts", default: "./dist/index.js" } },
      }),
    ).toEqual([
      "the packed package.json is private",
      "the packed package.json has a workspace: range",
      "an export points to the sources: ./src/index.ts",
      "an export points to ./src/index.ts, not in the tarball",
      "no export gives types",
    ]);
    expect(tarballProblems(ENTRIES, { name: CORE })).toEqual([
      "the packed package.json exports nothing",
      "no export gives types",
    ]);
  });
});

describe("the GitHub Release of a version of a line", () => {
  const changelog = [
    "# @fluxvita/saveslot-connector-core",
    "",
    "## 0.3.0",
    "",
    "### Minor Changes",
    "",
    "- 0123abc: A new call.",
    "",
    "  Its second paragraph.",
    "",
    "### Patch Changes",
    "",
    "- 4567def0123456789abcdef0123456789abcdef0: A fix.",
    "- Updated dependencies",
    "",
    "## 0.2.0",
    "",
    "### Minor Changes",
    "",
    "- 89abcde: The version before.",
    "",
  ].join("\n");

  it("gives the npm package and its dist-tag, then the version's entries without headings or commits", () => {
    expect(releaseNotes(changelog, CORE, "0.3.0", "latest")).toBe(
      [
        `npm: \`${CORE}@0.3.0\` (dist-tag \`latest\`)`,
        "",
        "- A new call.",
        "",
        "  Its second paragraph.",
        "",
        "- A fix.",
        "- Updated dependencies",
        "",
      ].join("\n"),
    );
  });

  it("stops at the version before, and takes the last section", () => {
    expect(releaseNotes(changelog, CORE, "0.2.0", "next")).toBe(
      `npm: \`${CORE}@0.2.0\` (dist-tag \`next\`)\n\n- The version before.\n`,
    );
  });

  it("gives the npm line alone for a version the CHANGELOG does not have", () => {
    expect(releaseNotes(changelog, CORE, "0.4.0", "latest")).toBe(
      `npm: \`${CORE}@0.4.0\` (dist-tag \`latest\`)\n`,
    );
  });

  it("is what the release workflow publishes, titled by the line", () => {
    const workflow = readFileSync(join(REPO, ".github/workflows/release-line.yml"), "utf8");
    expect(workflow).toContain('node scripts/release-line.ts notes "$LINE" "$DIST_TAG"');
    expect(workflow).toContain('--title "${LINE} ${VERSION}"');
  });
});

const SERVICE = "@fluxvita/saveslot-service";
const KERNEL = "@fluxvita/saveslot-kernel";
const SKILLS = "@fluxvita/saveslot-skills";
const changesetText = (packages: Record<string, string>, body: string) =>
  `---\n${Object.entries(packages)
    .map(([n, b]) => `"${n}": ${b}\n`)
    .join("")}---\n\n${body}\n`;

describe("the changesets of other lines while a line is versioned", () => {
  it("read a changeset's packages and text", () => {
    expect(parseChangeset("---\n\"@a/b\": minor\n'c': patch\nd: major\n---\n\nText.\n")).toEqual({
      packages: [
        ["@a/b", "minor"],
        ["c", "patch"],
        ["d", "major"],
      ],
      body: "\nText.\n",
    });
    expect(parseChangeset("---\n---\n\nNothing.\n").packages).toEqual([]);
    expect(() => parseChangeset("Text.\n")).toThrow("no head");
    expect(() => parseChangeset("---\nnot a line\n---\n")).toThrow("not a");
  });

  it("set aside one of other lines alone, run one naming both with the line's packages, leave the rest", () => {
    const files = {
      "kernel.md": changesetText({ [KERNEL]: "minor" }, "Kernel."),
      "skills.md": changesetText({ [SKILLS]: "patch" }, "Skills."),
      "both.md": changesetText({ [KERNEL]: "minor", [SKILLS]: "patch" }, "Both."),
    };
    const holds = holdsFor(files, new Set([SKILLS]));
    expect(holds.map((h) => h.file)).toEqual(["skills.md", "both.md"]);
    expect(holds[0]).toEqual({
      file: "skills.md",
      original: files["skills.md"],
      during: undefined,
      after: files["skills.md"],
    });
    expect(holds[1]?.during).toBe(changesetText({ [KERNEL]: "minor" }, "Both."));
    expect(holds[1]?.after).toBe(changesetText({ [SKILLS]: "patch" }, "Both."));
    expect(() => holdsFor({ "x.md": "no head" }, new Set())).toThrow(".changeset/x.md");
  });

  /**
   * A workspace where the fixed group (service, kernel) depends on a package on its own line
   * (service on skills), with a changeset of each kind: the fixed group's, the line's, one naming
   * both, and connector-core's.
   */
  // Changesets' command keeps a compile cache in the temporary directory unless told not to.
  const cache = process.env["NODE_DISABLE_COMPILE_CACHE"];
  beforeAll(() => {
    process.env["NODE_DISABLE_COMPILE_CACHE"] = "1";
  });
  afterAll(() => {
    if (cache === undefined) delete process.env["NODE_DISABLE_COMPILE_CACHE"];
    else process.env["NODE_DISABLE_COMPILE_CACHE"] = cache;
  });
  const made: string[] = [];
  afterEach(() => {
    for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  function workspace(skillsDependencies: Record<string, string> = {}): string {
    const root = mkdtempSync(join(process.env["TMPDIR"] ?? tmpdir(), "release-line-"));
    made.push(root);
    const pkg = (dir: string, manifest: Record<string, unknown>) => {
      mkdirSync(join(root, "packages", dir), { recursive: true });
      writeFileSync(
        join(root, "packages", dir, "package.json"),
        `${JSON.stringify(manifest, null, 2)}\n`,
      );
    };
    writeFileSync(join(root, "package.json"), '{ "name": "fixture", "private": true }\n');
    writeFileSync(join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
    pkg("service", { name: SERVICE, version: "0.4.3", dependencies: { [SKILLS]: "workspace:^" } });
    pkg("kernel", { name: KERNEL, version: "0.4.3" });
    pkg("skills", {
      name: SKILLS,
      version: "0.2.0",
      dependencies: skillsDependencies,
      devDependencies: { [KERNEL]: "workspace:*" },
    });
    pkg("connector-core", { name: CORE, version: "0.5.0" });
    mkdirSync(join(root, ".changeset"));
    writeFileSync(
      join(root, ".changeset", "config.json"),
      JSON.stringify({
        changelog: false,
        commit: false,
        fixed: [[SERVICE, KERNEL]],
        linked: [],
        access: "public",
        baseBranch: "main",
        updateInternalDependencies: "patch",
        privatePackages: { version: false, tag: false },
        ignore: [],
      }),
    );
    writeFileSync(
      join(root, ".changeset", "kernel.md"),
      changesetText({ [KERNEL]: "minor" }, "Kernel."),
    );
    writeFileSync(
      join(root, ".changeset", "skills.md"),
      changesetText({ [SKILLS]: "patch" }, "Skills."),
    );
    writeFileSync(
      join(root, ".changeset", "both.md"),
      changesetText({ [KERNEL]: "minor", [SKILLS]: "patch" }, "Both."),
    );
    writeFileSync(join(root, ".changeset", "core.md"), changesetText({ [CORE]: "minor" }, "Core."));
    return root;
  }
  const versionOf = (root: string, dir: string) =>
    (
      JSON.parse(readFileSync(join(root, "packages", dir, "package.json"), "utf8")) as {
        version: string;
      }
    ).version;
  const read = (root: string, file: string) => readFileSync(join(root, ".changeset", file), "utf8");
  const CHANGESET = [process.execPath, resolve(REPO, "node_modules/@changesets/cli/bin.js")];

  it("version the fixed group when it depends on a package on its own line, leaving that package and its changesets", () => {
    const root = workspace();
    // What Changesets says when that package is ignored instead.
    const ignored = spawnSync(
      process.execPath,
      [CHANGESET[1] as string, "version", "--ignore", SKILLS, "--ignore", CORE],
      { cwd: root, encoding: "utf8" },
    );
    expect(ignored.status).not.toBe(0);
    expect(ignored.stdout + ignored.stderr).toContain("depends on the skipped package");

    expect(version(root, FIXED_LINE, CHANGESET)).toBe(0);
    expect([versionOf(root, "service"), versionOf(root, "kernel")]).toEqual(["0.5.0", "0.5.0"]);
    expect([versionOf(root, "skills"), versionOf(root, "connector-core")]).toEqual([
      "0.2.0",
      "0.5.0",
    ]);
    expect(existsSync(join(root, ".changeset", "kernel.md"))).toBe(false);
    expect(read(root, "skills.md")).toBe(changesetText({ [SKILLS]: "patch" }, "Skills."));
    expect(read(root, "core.md")).toBe(changesetText({ [CORE]: "minor" }, "Core."));
    // What the run consumed of the changeset naming both is gone; the line's part is left.
    expect(read(root, "both.md")).toBe(changesetText({ [SKILLS]: "patch" }, "Both."));
  }, 30_000);

  it("do the same in pre mode, twice, and when it is left", () => {
    const root = workspace();
    const pre = (...args: string[]) =>
      expect(
        spawnSync(process.execPath, [CHANGESET[1] as string, "pre", ...args], { cwd: root }).status,
      ).toBe(0);
    pre("enter", "rc");
    expect(version(root, FIXED_LINE, CHANGESET)).toBe(0);
    expect(versionOf(root, "kernel")).toBe("0.5.0-rc.0");
    expect(versionOf(root, "skills")).toBe("0.2.0");
    expect(read(root, "skills.md")).toBe(changesetText({ [SKILLS]: "patch" }, "Skills."));
    expect(read(root, "core.md")).toBe(changesetText({ [CORE]: "minor" }, "Core."));
    expect(read(root, "both.md")).toBe(changesetText({ [SKILLS]: "patch" }, "Both."));
    // Pre mode keeps what it consumed in pre/: the fixed group's part only.
    expect(read(root, "pre/both.md")).toBe(changesetText({ [KERNEL]: "minor" }, "Both."));

    writeFileSync(join(root, ".changeset", "fix.md"), changesetText({ [KERNEL]: "patch" }, "Fix."));
    expect(version(root, FIXED_LINE, CHANGESET)).toBe(0);
    expect(versionOf(root, "kernel")).toBe("0.5.0-rc.1");
    expect(versionOf(root, "skills")).toBe("0.2.0");
    expect(read(root, "both.md")).toBe(changesetText({ [SKILLS]: "patch" }, "Both."));

    pre("exit");
    expect(version(root, FIXED_LINE, CHANGESET)).toBe(0);
    expect([versionOf(root, "service"), versionOf(root, "kernel")]).toEqual(["0.5.0", "0.5.0"]);
    expect([versionOf(root, "skills"), versionOf(root, "connector-core")]).toEqual([
      "0.2.0",
      "0.5.0",
    ]);
    expect(read(root, "skills.md")).toBe(changesetText({ [SKILLS]: "patch" }, "Skills."));
    expect(read(root, "both.md")).toBe(changesetText({ [SKILLS]: "patch" }, "Both."));
    expect(read(root, "core.md")).toBe(changesetText({ [CORE]: "minor" }, "Core."));

    // Not in pre mode: the line would be versioned as a prerelease.
    pre("enter", "rc");
    expect(() => version(root, "skills", CHANGESET)).toThrow("not in pre mode");
    expect(read(root, "skills.md")).toBe(changesetText({ [SKILLS]: "patch" }, "Skills."));
    pre("exit");
    // The line's own release then consumes them.
    expect(version(root, "skills", CHANGESET)).toBe(0);
    expect(versionOf(root, "skills")).toBe("0.2.1");
    expect(versionOf(root, "kernel")).toBe("0.5.0");
    expect(existsSync(join(root, ".changeset", "skills.md"))).toBe(false);
    expect(existsSync(join(root, ".changeset", "both.md"))).toBe(false);
  }, 60_000);

  it("stop, with the changesets put back, if a package of another line changes version all the same", () => {
    // skills depending on the kernel: the kernel's minor carries skills along.
    const root = workspace({ [KERNEL]: "workspace:^" });
    expect(() => version(root, FIXED_LINE, CHANGESET)).toThrow(
      `packages of other lines: ${SKILLS} 0.2.0 → `,
    );
    expect(read(root, "skills.md")).toBe(changesetText({ [SKILLS]: "patch" }, "Skills."));
    expect(read(root, "both.md")).toBe(changesetText({ [SKILLS]: "patch" }, "Both."));
  }, 30_000);

  it("leave the packages on their own line out of a publish in a tree where the fixed group depends on one", () => {
    const root = workspace();
    for (const f of ["skills.md", "both.md", "core.md"]) rmSync(join(root, ".changeset", f));
    const manifest = (dir: string) =>
      JSON.parse(readFileSync(join(root, "packages", dir, "package.json"), "utf8")) as {
        private?: boolean;
      };
    // Changesets reads the configuration and checks the tree first, as `publish` does (the fixed
    // group's one changeset left to version).
    const check = () =>
      spawnSync(process.execPath, [CHANGESET[1] as string, "version"], {
        cwd: root,
        encoding: "utf8",
      });
    // Marking them private alone: the tree is refused, service depending on skills.
    const bare = workspace();
    for (const f of ["skills.md", "both.md", "core.md"]) rmSync(join(bare, ".changeset", f));
    for (const dir of ["skills", "connector-core"]) {
      const file = join(bare, "packages", dir, "package.json");
      const m = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      writeFileSync(file, JSON.stringify({ ...m, private: true }));
    }
    const refused = spawnSync(process.execPath, [CHANGESET[1] as string, "version"], {
      cwd: bare,
      encoding: "utf8",
    });
    expect(refused.status).not.toBe(0);
    expect(refused.stdout + refused.stderr).toContain("depends on the skipped package");

    hide(root);
    expect([manifest("skills").private, manifest("connector-core").private]).toEqual([true, true]);
    expect([manifest("service").private, manifest("kernel").private]).toEqual([
      undefined,
      undefined,
    ]);
    const config = JSON.parse(readFileSync(join(root, ".changeset", "config.json"), "utf8")) as {
      privatePackages: { version: boolean; tag: boolean };
    };
    expect(config.privatePackages).toEqual({ version: true, tag: false });
    const r = check();
    expect(r.stdout + r.stderr).not.toContain("depends on the skipped package");
    expect(r.status).toBe(0);
    expect([versionOf(root, "service"), versionOf(root, "skills")]).toEqual(["0.5.0", "0.2.0"]);

    // A configuration that would tag private packages: refused, as a publish would tag those left out.
    const tagging = workspace();
    const file = join(tagging, ".changeset", "config.json");
    const c = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...c, privatePackages: { version: false, tag: true } }));
    expect(() => hide(tagging)).toThrow("privatePackages.tag");
  }, 30_000);
});
