// Tests for the release set's check (scripts/smoke-install.ts): the repository passes it, and each
// rule fails on the input it exists to catch.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BUGS,
  ENTRY,
  ENTRY_HOMEPAGE,
  FILES,
  FIRST_SHIPPED_CONSTANTS,
  filesOf,
  HOMEPAGE,
  homepageOf,
  INTERNAL_NOTE,
  OWN_LINE_DEPENDENCIES,
  OWN_LINE_FILES,
  OWN_LINES,
  PROMISED,
  publishedRangeProblems,
  REPOSITORY,
  releaseProblems,
  versionWrittenIn,
  viewerProblems,
} from "./smoke-install.ts";

const REPO = resolve(import.meta.dirname, "..");
const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Spec {
  name: string;
  private?: boolean;
  deps?: Record<string, string>;
  files?: unknown;
  access?: string;
  readme?: string | null;
  /** Fields that replace the right ones. */
  meta?: Record<string, unknown>;
  /** Files written in the package's directory besides, by name. */
  extra?: Record<string, string>;
}

const NODE = ">=24.22.1 <25 || >=26.12.1";

function repo(pkgs: Spec[], fixed: string[][]): string {
  const root = mkdtempSync(join(tmpdir(), "saveslot-release-"));
  dirs.push(root);
  const put = (path: string, body: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  };
  put(".changeset/config.json", JSON.stringify({ fixed }));
  put("package.json", JSON.stringify({ engines: { node: NODE } }));
  put("LICENSE", "The license.\n");
  put("NOTICE", "The notice.\n");
  for (const p of pkgs) {
    const dir = `packages/${p.name.replace(/^@fluxvita\/(saveslot-)?/, "") || "saveslot"}`;
    put(
      `${dir}/package.json`,
      JSON.stringify({
        name: p.name,
        ...(p.private ? { private: true } : {}),
        files: p.files ?? filesOf(p.name, false),
        publishConfig: { access: p.access ?? "public" },
        dependencies: p.deps ?? {},
        repository: { type: "git", url: REPOSITORY, directory: dir },
        homepage: homepageOf(p.name),
        bugs: BUGS,
        engines: { node: NODE },
        ...p.meta,
      }),
    );
    const readme =
      p.readme === undefined
        ? `# ${p.name}\n\n${PROMISED.includes(p.name) ? "saveslot." : `${INTERNAL_NOTE} More.`}\n`
        : p.readme;
    if (readme !== null) put(`${dir}/README.md`, readme);
    for (const [file, body] of Object.entries(p.extra ?? {})) put(`${dir}/${file}`, body);
  }
  return root;
}

const KERNEL = "@fluxvita/saveslot-kernel";
const REF = "@fluxvita/saveslot-reference";

describe("release set", () => {
  it("has no problems in this repository", () => {
    expect(releaseProblems(REPO)).toEqual([]);
  });

  it("no source or test file writes the current version down: it would be wrong after the next one", () => {
    const version = (
      JSON.parse(readFileSync(join(REPO, "packages/saveslot/package.json"), "utf8")) as {
        version: string;
      }
    ).version;
    const files = execFileSync(
      "git",
      ["ls-files", "-z", "packages/*/src/*.ts", "packages/*/src/**/*.ts"],
      {
        cwd: REPO,
        encoding: "utf8",
      },
    )
      .split("\0")
      .filter((f) => f !== "");
    const named = versionWrittenIn(
      files.map((path) => ({ path, text: readFileSync(join(REPO, path), "utf8") })),
      version,
    );
    // Read it from the package's package.json (as daemonVersion() does) instead.
    expect(named).toEqual([]);
  });

  it("the current version written down is named, but for a constant listed with its reason, and only there", () => {
    const files = [
      {
        path: "packages/service/src/web-sessions.ts",
        text: 'export const T = { since: "9.8.0" };',
      },
      { path: "packages/cli/src/a.test.ts", text: 'expect(v).toBe("9.8.0");' },
      // The listed name, in another file.
      { path: "packages/service/src/other.ts", text: 'const since = "9.8.0";' },
      // Another constant in the listed file.
      { path: "packages/service/src/web-sessions.ts", text: 'since: "9.8.0", version: "9.8.0"' },
      // The version as a part of another: not it.
      { path: "packages/cli/src/b.test.ts", text: 'expect(v).toBe("9.8.0-rc.1");' },
    ];
    expect(versionWrittenIn(files, "9.8.0")).toEqual([
      "packages/cli/src/a.test.ts",
      "packages/service/src/other.ts",
      "packages/service/src/web-sessions.ts",
    ]);
    // With no list, the listed constant is named too.
    expect(versionWrittenIn(files.slice(0, 1), "9.8.0", [])).toEqual([
      "packages/service/src/web-sessions.ts",
    ]);
    // Each listed constant says why, and is there to be passed over.
    for (const c of FIRST_SHIPPED_CONSTANTS) {
      expect(c.why.length, c.file).toBeGreaterThan(20);
      expect(readFileSync(join(REPO, c.file), "utf8"), c.file).toMatch(
        new RegExp(`\\b${c.name}\\s*[:=]\\s*"\\d+\\.\\d+\\.\\d+"`),
      );
    }
  });

  it("passes a published entry and internal package in one fixed group", () => {
    const root = repo(
      [
        { name: ENTRY, deps: { [KERNEL]: "workspace:*", other: "1.0.0" } },
        { name: KERNEL },
        { name: REF, private: true },
      ],
      [[ENTRY, KERNEL]],
    );
    expect(releaseProblems(root, {})).toEqual([]);
  });

  it("reports a published package left out of the fixed group, and a member that is private", () => {
    const root = repo(
      [{ name: ENTRY }, { name: KERNEL }, { name: REF, private: true }],
      [[ENTRY, REF]],
    );
    expect(releaseProblems(root, {})).toEqual([
      `${KERNEL}: published but not in the fixed group`,
      `${REF}: in the fixed group but not published`,
    ]);
  });

  it("reports a published package that depends on a private one, or not by workspace:*", () => {
    const root = repo(
      [
        { name: ENTRY, deps: { [REF]: "workspace:*", [KERNEL]: "workspace:^" } },
        { name: KERNEL },
        { name: REF, private: true },
      ],
      [[ENTRY, KERNEL]],
    );
    expect(releaseProblems(root, {})).toEqual([
      `${ENTRY}: depends on ${REF}, which is not published`,
      `${ENTRY}: ${KERNEL} is workspace:^, not workspace:*`,
    ]);
  });

  it("reports files that ship the fixtures, and access that is not public", () => {
    const root = repo([{ name: ENTRY, files: ["dist"], access: "restricted" }], [[ENTRY]]);
    expect(releaseProblems(root, {})).toEqual([
      `${ENTRY}: files is ["dist"], not ${JSON.stringify(filesOf(ENTRY, false))}`,
      `${ENTRY}: publishConfig.access is not "public"`,
    ]);
  });

  it("reports a repository, home page, issues link or Node range that is not the project's", () => {
    const root = repo(
      [
        {
          name: ENTRY,
          meta: {
            repository: { type: "git", url: REPOSITORY, directory: "packages/cli" },
            homepage: "https://example.com",
            bugs: undefined,
            engines: { node: ">=24" },
          },
        },
      ],
      [[ENTRY]],
    );
    expect(releaseProblems(root, {})).toEqual([
      `${ENTRY}: repository is not {"type": "git", "url": "${REPOSITORY}", "directory": "packages/saveslot"}`,
      `${ENTRY}: homepage is not ${ENTRY_HOMEPAGE}`,
      `${ENTRY}: bugs is not ${BUGS}`,
      `${ENTRY}: engines.node is not the root's "${NODE}"`,
    ]);
  });

  it("requires the website as the home page of the entry package only, and the repository elsewhere", () => {
    const root = repo(
      [
        { name: ENTRY, meta: { homepage: HOMEPAGE } },
        { name: KERNEL, meta: { homepage: ENTRY_HOMEPAGE } },
      ],
      [[ENTRY, KERNEL]],
    );
    expect(releaseProblems(root, {})).toEqual([
      `${KERNEL}: homepage is not ${HOMEPAGE}`,
      `${ENTRY}: homepage is not ${ENTRY_HOMEPAGE}`,
    ]);
    expect(homepageOf(ENTRY)).toBe("https://saveslot.ai");
    expect(homepageOf(KERNEL)).toBe(HOMEPAGE);
  });

  it("reports a missing README, and an opening that does not say what the package is", () => {
    const root = repo(
      [
        { name: ENTRY, readme: `# ${ENTRY}\n\n${INTERNAL_NOTE}\n` },
        { name: KERNEL, readme: `# ${KERNEL}\n\nThe kernel.\n` },
        { name: "@fluxvita/saveslot-cli", readme: null },
      ],
      [[ENTRY, KERNEL, "@fluxvita/saveslot-cli"]],
    );
    expect(releaseProblems(root, {})).toEqual([
      "@fluxvita/saveslot-cli: no README.md",
      `${KERNEL}: README.md does not open with ${JSON.stringify(INTERNAL_NOTE)}`,
      `${ENTRY}: README.md calls it internal`,
    ]);
  });

  it("takes the Artifact components as promised, as the entry is: their README does not call them internal", () => {
    const UI = "@fluxvita/saveslot-ui";
    expect(PROMISED).toEqual([ENTRY, UI]);
    expect(releaseProblems(repo([{ name: ENTRY }, { name: UI }], [[ENTRY, UI]]), {})).toEqual([]);
    const internal = repo(
      [{ name: ENTRY }, { name: UI, readme: `# ${UI}\n\n${INTERNAL_NOTE} More.\n` }],
      [[ENTRY, UI]],
    );
    expect(releaseProblems(internal, {})).toEqual([`${UI}: README.md calls it internal`]);
  });

  it("reports an entry package that is not published, and more than one fixed group", () => {
    const root = repo([{ name: ENTRY, private: true }, { name: KERNEL }], [[KERNEL], [ENTRY]]);
    expect(releaseProblems(root, {})).toEqual([
      `${ENTRY} is not published`,
      ".changeset/config.json: expected one fixed group, found 2",
    ]);
  });

  it("passes a package on a version line of its own, published apart from the fixed group", () => {
    const own = { [CORE]: "connector-core" };
    const root = repo(
      [{ name: ENTRY, deps: { [KERNEL]: "workspace:*" } }, { name: KERNEL }, OWN()],
      [[ENTRY, KERNEL]],
    );
    expect(releaseProblems(root, own)).toEqual([]);
    expect(OWN_LINES).toEqual({
      [CORE]: "connector-core",
      "@fluxvita/saveslot-connector-ts": "connector-ts",
      "@fluxvita/saveslot-skills": "skills",
    });
  });

  it("ships the official skills' packages beside their build, and no other package anything more", () => {
    expect(filesOf("@fluxvita/saveslot-skills", true)).toEqual([...OWN_LINE_FILES, "skills"]);
    expect(filesOf(CORE, true)).toEqual(OWN_LINE_FILES);
    expect(filesOf(KERNEL, false)).toEqual(FILES);
  });

  it("ships saveslot's skill with the entry", () => {
    expect(filesOf(ENTRY, false)).toEqual([...FILES, "skills"]);
  });

  it("reports a package on its own line that is private, in the fixed group, or depended on by it", () => {
    const own = { [CORE]: "connector-core" };
    expect(
      releaseProblems(repo([{ name: ENTRY }, OWN({ private: true })], [[ENTRY]]), own),
    ).toEqual([`${CORE}: on a version line of its own, but not published`]);
    expect(releaseProblems(repo([{ name: ENTRY }, OWN()], [[ENTRY, CORE]]), own)).toEqual([
      `${CORE}: on a version line of its own, but in the fixed group`,
    ]);
    expect(
      releaseProblems(
        repo([{ name: ENTRY, deps: { [CORE]: "workspace:*" } }, OWN()], [[ENTRY]]),
        own,
      ),
    ).toEqual([`${ENTRY}: depends on ${CORE}, which is on a version line of its own`]);
  });

  it("allows the fixed group's one dependency on a line of its own, by workspace:^ only", () => {
    const own = { [CORE]: "connector-core" };
    const allowed = { [KERNEL]: { [CORE]: "0.2.0" } };
    const by = (range: string) =>
      repo(
        [
          { name: ENTRY, deps: { [KERNEL]: "workspace:*" } },
          { name: KERNEL, deps: { [CORE]: range } },
          OWN(),
        ],
        [[ENTRY, KERNEL]],
      );
    expect(releaseProblems(by("workspace:^"), own, allowed)).toEqual([]);
    expect(releaseProblems(by("workspace:*"), own, allowed)).toEqual([
      `${KERNEL}: ${CORE} is workspace:*, not workspace:^`,
    ]);
    // Another package of the group depending on that line is still refused.
    expect(
      releaseProblems(
        repo(
          [
            { name: ENTRY, deps: { [KERNEL]: "workspace:*", [CORE]: "workspace:^" } },
            { name: KERNEL },
            OWN(),
          ],
          [[ENTRY, KERNEL]],
        ),
        own,
        allowed,
      ),
    ).toEqual([`${ENTRY}: depends on ${CORE}, which is on a version line of its own`]);
    expect(OWN_LINE_DEPENDENCIES).toEqual({
      "@fluxvita/saveslot-service": { "@fluxvita/saveslot-skills": "0.3.0" },
    });
  });

  it("publishes that dependency only from a release of its line, at or above the line's first", () => {
    const allowed = { [KERNEL]: { [CORE]: "0.2.0" } };
    const at = (version: string) =>
      publishedRangeProblems(
        repo(
          [{ name: KERNEL, deps: { [CORE]: "workspace:^" } }, OWN({ meta: { version } })],
          [[KERNEL]],
        ),
        allowed,
      );
    expect(at("0.2.0")).toEqual([]);
    expect(at("0.2.3")).toEqual([]);
    expect(at("0.1.2")).toEqual([
      `${KERNEL}: would depend on ${CORE} ^0.1.2, not on the line of 0.2.0`,
    ]);
    expect(at("0.3.0")).toEqual([
      `${KERNEL}: would depend on ${CORE} ^0.3.0, not on the line of 0.2.0`,
    ]);
    expect(at("0.2.0-rc.1")).toEqual([
      `${KERNEL}: would depend on ${CORE} ^0.2.0-rc.1, a prerelease: release 0.2.0 first`,
    ]);
    const below = { [KERNEL]: { [CORE]: "0.2.1" } };
    expect(
      publishedRangeProblems(
        repo(
          [{ name: KERNEL, deps: { [CORE]: "workspace:^" } }, OWN({ meta: { version: "0.2.0" } })],
          [[KERNEL]],
        ),
        below,
      ),
    ).toEqual([`${KERNEL}: would depend on ${CORE} ^0.2.0, below 0.2.1`]);
  });

  it("reports a package on its own line that depends on the workspace, lacks the license or notice, or says it is internal", () => {
    const own = { [CORE]: "connector-core" };
    const root = repo(
      [
        { name: ENTRY },
        { name: KERNEL },
        OWN({
          deps: { [KERNEL]: "workspace:*" },
          files: FILES,
          readme: `# ${CORE}\n\n${INTERNAL_NOTE}\n`,
          extra: { LICENSE: "Another license.\n", NOTICE: "Another notice.\n" },
        }),
      ],
      [[ENTRY, KERNEL]],
    );
    expect(releaseProblems(root, own)).toEqual([
      `${CORE}: on a line of its own, but depends on ${KERNEL} of the workspace`,
      `${CORE}: files is ${JSON.stringify(FILES)}, not ${JSON.stringify(OWN_LINE_FILES)}`,
      `${CORE}: LICENSE is not the root's`,
      `${CORE}: NOTICE is not the root's`,
      `${CORE}: README.md calls it internal, on a line of its own`,
    ]);
  });
});

const CORE = "@fluxvita/saveslot-connector-core";

/** connector-core as a package on its own line, right but for `over`. */
function OWN(over: Partial<Spec> = {}): Spec {
  return {
    name: CORE,
    files: OWN_LINE_FILES,
    readme: `# ${CORE}\n\nKeeps what connectors report.\n`,
    ...over,
    extra: { LICENSE: "The license.\n", NOTICE: "The notice.\n", ...over.extra },
  };
}

describe("releaseProblems: the viewer's files", () => {
  it("the workspace with the viewer: its files copied by the build into a package that publishes dist", () => {
    const DAEMON = "@fluxvita/saveslot-daemon";
    const WEB = "@fluxvita/saveslot-web";
    const root = repo(
      [
        { name: ENTRY, deps: { [DAEMON]: "workspace:*" } },
        { name: DAEMON },
        { name: WEB, private: true },
      ],
      [[ENTRY, DAEMON]],
    );
    expect(releaseProblems(root, {})).toEqual([
      "package.json: the build does not copy the viewer's files (scripts/copy-web.ts)",
    ]);
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        engines: { node: NODE },
        scripts: { build: "tsc -b && node scripts/copy-web.ts" },
      }),
    );
    expect(releaseProblems(root, {})).toEqual([]);
  });
});

describe("viewerProblems", () => {
  const installed = (o: { page?: string; manifest?: boolean; asset?: boolean }) => {
    const dir = mkdtempSync(join(tmpdir(), "saveslot-viewer-"));
    dirs.push(dir);
    const web = join(dir, "dist", "web");
    mkdirSync(join(web, "static", "1"), { recursive: true });
    if (o.page !== undefined) writeFileSync(join(web, "index.html"), o.page);
    if (o.manifest !== false) {
      mkdirSync(join(web, ".vite"));
      writeFileSync(join(web, ".vite", "manifest.json"), "{}");
    }
    if (o.asset !== false) writeFileSync(join(web, "static", "1", "index-Ab12Cd34.js"), "");
    return dir;
  };
  const PAGE = '<!doctype html><script type="module" src="/static/1/index-Ab12Cd34.js"></script>';

  it("the entry page, the manifest and an asset, the page clean: none", () => {
    expect(viewerProblems(installed({ page: PAGE }))).toEqual([]);
  });

  it("each missing, or the page with inline code: named", () => {
    expect(viewerProblems(installed({}))).toEqual(["dist/web/index.html is missing"]);
    expect(viewerProblems(installed({ page: PAGE, manifest: false }))).toEqual([
      "dist/web/.vite/manifest.json is missing: every file would be served no-cache",
    ]);
    expect(viewerProblems(installed({ page: PAGE, asset: false }))).toEqual([
      "dist/web/static is missing or empty",
    ]);
    expect(viewerProblems(installed({ page: `${PAGE}<script>alert(1)</script>` }))).toEqual([
      "dist/web/index.html: an inline <script>",
      "dist/web/index.html: a <script> with content",
    ]);
  });
});
