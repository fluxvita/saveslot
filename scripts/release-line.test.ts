// Tests for the version lines of the release (./release-line.ts): which packages each line
// versions, its tags, and what a packed package of a line must hold.

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EXPECTED_EXPORTS,
  FIXED_LINE,
  ignoredFor,
  lineOf,
  packageOf,
  releaseNotes,
  tagOf,
  tarballProblems,
  VERSION_CONSTANTS,
  withVersion,
} from "./release-line.ts";
import { OWN_LINES } from "./smoke-install.ts";

const REPO = resolve(import.meta.dirname, "..");
const CORE = "@fluxvita/saveslot-connector-core";

describe("the version lines", () => {
  it("version the fixed group without the packages on a line of their own, and each of those alone", () => {
    const fixed = ignoredFor(REPO, FIXED_LINE);
    expect(fixed).toEqual(Object.keys(OWN_LINES).sort());
    const core = ignoredFor(REPO, "connector-core");
    expect(core).toContain("@fluxvita/saveslot");
    expect(core).toContain("@fluxvita/saveslot-kernel");
    expect(core).not.toContain(CORE);
    expect(() => ignoredFor(REPO, "nothing")).toThrow("no version line nothing");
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
