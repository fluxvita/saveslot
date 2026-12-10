// The version lines of the release (RELEASING.md): the fixed group, `saveslot`, and each package on
// a line of its own (`OWN_LINES` in ./smoke-install.ts), versioned, checked and published apart.
//
// Usage:
//   node scripts/release-line.ts version <line>  `changeset version` for that line only: the
//                                               changesets of the other lines are left for theirs
//   node scripts/release-line.ts smoke <line>    a package on its own line, after `pnpm build`:
//                                               packs it, checks what the tarball holds, installs
//                                               it in a clean project and imports it, its types too
//   node scripts/release-line.ts hide            the release workflow, before `changeset publish`:
//                                               marks the packages on their own line private in
//                                               the working tree, so a release of the fixed group
//                                               publishes, tags and lists none of them
//   node scripts/release-line.ts info <line>     the package, its version and its git tag, as
//                                               `name=…`, `version=…`, `tag=…` lines
//   node scripts/release-line.ts notes <line> <dist-tag>
//                                               the GitHub Release's text of the line's version:
//                                               the npm package and its dist-tag, then the
//                                               version's entries of its CHANGELOG
//
// `--keep` after `smoke <line>` leaves its temporary directory for a look afterwards.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { OWN_LINE_DATA, OWN_LINES, workspacePackages } from "./smoke-install.ts";

/** The fixed group's line: every published package not on a line of its own. */
export const FIXED_LINE = "saveslot";

/** What a clean project must find in a package of a line, by its export name, once installed. */
export const EXPECTED_EXPORTS: Readonly<Record<string, readonly string[]>> = {
  "connector-core": [
    "createConnectorCore",
    "pgPoolDatabase",
    "pgliteDatabase",
    "displayName",
    "CoreError",
  ],
  "connector-ts": [
    "ConnectorClient",
    "SchemaBuilder",
    "SlotRecord",
    "SaveslotError",
    "ConnectorPlatform",
    "commonFields",
    "SDK_VERSION",
  ],
  templates: [
    "BUILTIN_TEMPLATES",
    "buildStatic",
    "catalogOf",
    "checkSkillPackage",
    "listingOf",
    "officialCatalog",
  ],
};

/**
 * What a clean project runs with a line's package once it is imported (as `m`), beyond finding its
 * exports: the templates read their Skill packages from beside their build.
 */
export const SMOKE_RUNS: Readonly<Record<string, string>> = {
  templates:
    'if (m.officialCatalog().skills.length !== m.BUILTIN_TEMPLATES.length) throw new Error("the Skill packages were not found");',
};

/**
 * A line whose package also writes its version in its source, where it cannot read its
 * package.json at run time (connector-ts runs in React Native too): `version` writes it there.
 */
export const VERSION_CONSTANTS: Readonly<Record<string, { file: string; name: string }>> = {
  "connector-ts": { file: "packages/connector-ts/src/version.ts", name: "SDK_VERSION" },
};

/** `text` with the constant `name` set to `version`. */
export function withVersion(text: string, name: string, version: string): string {
  const pattern = new RegExp(`(export const ${name} = )"[^"]*";`);
  if (!pattern.test(text)) throw new Error(`no ${name} to write the version in`);
  return text.replace(pattern, `$1${JSON.stringify(version)};`);
}

/** A line's name, or undefined when there is no such line. */
export function lineOf(name: string): string | undefined {
  return OWN_LINES[name];
}

/** The package of an own line, by the line's name. */
export function packageOf(line: string): string | undefined {
  return Object.entries(OWN_LINES).find(([, l]) => l === line)?.[0];
}

/** The git tag of a version of a line. */
export function tagOf(line: string, version: string): string {
  return line === FIXED_LINE ? `v${version}` : `${line}-v${version}`;
}

/**
 * The text of the GitHub Release of `version` of package `name`: the npm package and its dist-tag,
 * then the entries of that version's section of `changelog` (a CHANGELOG.md as `changeset version`
 * writes it), without its `###` headings and without the commit each entry begins with.
 */
export function releaseNotes(
  changelog: string,
  name: string,
  version: string,
  distTag: string,
): string {
  const lines = changelog.split("\n");
  const at = lines.indexOf(`## ${version}`);
  const section: string[] = [];
  if (at >= 0) {
    for (const l of lines.slice(at + 1)) {
      if (l.startsWith("## ")) break;
      if (l.startsWith("### ")) continue;
      section.push(l.replace(/^- [0-9a-f]{7,40}: /, "- "));
    }
  }
  // Blank lines left where headings were: one between paragraphs, none at either end.
  const body = section
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const head = `npm: \`${name}@${version}\` (dist-tag \`${distTag}\`)`;
  return body === "" ? `${head}\n` : `${head}\n\n${body}\n`;
}

/** The published packages `changeset version` leaves alone to version `line` only. */
export function ignoredFor(root: string, line: string): string[] {
  const published = workspacePackages(root)
    .map((p) => p.manifest)
    .filter((m) => m.private !== true);
  if (line === FIXED_LINE)
    return published.map((m) => m.name).filter((n) => lineOf(n) !== undefined);
  if (packageOf(line) === undefined) throw new Error(`no version line ${line}`);
  return published.map((m) => m.name).filter((n) => lineOf(n) !== line);
}

/**
 * What is wrong with a packed package, one line each: `entries` are the tarball's paths
 * (`package/…`), `manifest` its packed package.json. It holds the build with its types, the README,
 * LICENSE and NOTICE, nothing of the sources or the tests, and a manifest a registry takes: not
 * private, no workspace ranges, exports that point into the tarball, none to the sources. `data` are
 * the folders it ships besides (`OWN_LINE_DATA`).
 */
export function tarballProblems(
  entries: readonly string[],
  manifest: Record<string, unknown>,
  data: readonly string[] = [],
): string[] {
  const problems: string[] = [];
  const files = new Set(entries.map((e) => e.replace(/^package\//, "")));
  for (const f of ["package.json", "README.md", "LICENSE", "NOTICE"]) {
    if (!files.has(f)) problems.push(`the tarball has no ${f}`);
  }
  for (const f of files) {
    const allowed =
      /^(package\.json|README(\.[A-Za-z-]+)?\.md|LICENSE|NOTICE|CHANGELOG\.md)$/.test(f) ||
      (f.startsWith("dist/") && !/\.(test|fixture)\.|\.tsbuildinfo$/.test(f)) ||
      data.some((d) => f.startsWith(`${d}/`));
    if (!allowed) problems.push(`the tarball holds ${f}, which is not to be shipped`);
  }
  if (manifest["private"] === true) problems.push("the packed package.json is private");
  const text = JSON.stringify(manifest);
  if (text.includes('"workspace:')) problems.push("the packed package.json has a workspace: range");
  const targets: string[] = [];
  const walk = (v: unknown, condition: string) => {
    if (typeof v === "string") {
      if (condition === "source") problems.push(`an export points to the sources: ${v}`);
      targets.push(v);
    } else if (v !== null && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) walk(x, k);
    }
  };
  walk(manifest["exports"], "");
  if (targets.length === 0) problems.push("the packed package.json exports nothing");
  for (const t of targets) {
    if (!files.has(t.replace(/^\.\//, "")))
      problems.push(`an export points to ${t}, not in the tarball`);
  }
  if (!targets.some((t) => t.endsWith(".d.ts"))) problems.push("no export gives types");
  return problems;
}

function run(cmd: string, args: readonly string[], cwd: string, env = process.env): string {
  const r = spawnSync(cmd, args, { cwd, env, encoding: "utf8" });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(" ")} failed (exit ${r.status}):\n${r.stdout}${r.stderr}`);
  }
  return r.stdout;
}

function version(root: string, line: string): void {
  const args = ["exec", "changeset", "version"];
  for (const name of ignoredFor(root, line)) args.push("--ignore", name);
  const r = spawnSync("pnpm", args, { cwd: root, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
  const constant = VERSION_CONSTANTS[line];
  const name = packageOf(line);
  const p = workspacePackages(root).find((x) => x.manifest.name === name);
  if (constant !== undefined && p !== undefined) {
    const v = (
      JSON.parse(readFileSync(join(root, p.dir, "package.json"), "utf8")) as { version: string }
    ).version;
    const file = join(root, constant.file);
    writeFileSync(file, withVersion(readFileSync(file, "utf8"), constant.name, v));
    console.log(`${constant.file}: ${constant.name} = ${v}`);
  }
}

function smoke(root: string, line: string, keep: boolean): number {
  const name = packageOf(line);
  if (name === undefined) throw new Error(`no package on a version line ${line}`);
  const dir = workspacePackages(root).find((p) => p.manifest.name === name)?.dir;
  if (dir === undefined) throw new Error(`${name} is not in the workspace`);
  const tmp = mkdtempSync(join(tmpdir(), `saveslot-${line}-smoke-`));
  try {
    // pnpm packs as it publishes: publishConfig applied, workspace ranges replaced.
    run("pnpm", ["pack", "--pack-destination", tmp], join(root, dir));
    const tarball = readdirSync(tmp).find((f) => f.endsWith(".tgz"));
    if (tarball === undefined) throw new Error("pnpm pack made no tarball");
    const entries = run("tar", ["-tzf", join(tmp, tarball)], tmp)
      .split("\n")
      .filter((e) => e !== "");
    const manifest = JSON.parse(
      run("tar", ["-xzOf", join(tmp, tarball), "package/package.json"], tmp),
    ) as Record<string, unknown>;
    const problems = tarballProblems(entries, manifest, OWN_LINE_DATA[name] ?? []);
    if (problems.length > 0) {
      for (const p of problems) console.error(p);
      return 1;
    }
    console.log(`packed ${tarball}: ${entries.length} files`);

    // A clean project: nothing of the workspace, an empty HOME and npm cache, the tarball alone.
    const app = join(tmp, "app");
    const env: NodeJS.ProcessEnv = {
      PATH: process.env["PATH"],
      HOME: join(tmp, "home"),
      npm_config_cache: join(tmp, "npm-cache"),
      npm_config_userconfig: join(tmp, "npmrc"),
      npm_config_update_notifier: "false",
      npm_config_audit: "false",
      npm_config_fund: "false",
    };
    run("mkdir", ["-p", app, join(tmp, "home")], tmp);
    writeFileSync(join(tmp, "npmrc"), "");
    writeFileSync(
      join(app, "package.json"),
      `${JSON.stringify({ name: "smoke", private: true, type: "module" }, null, 2)}\n`,
    );
    run("npm", ["install", join(tmp, tarball)], app, env);
    console.log(`installed ${name} in a clean project`);

    const expected = EXPECTED_EXPORTS[line] ?? [];
    writeFileSync(
      join(app, "import.mjs"),
      [
        `const m = await import(${JSON.stringify(name)});`,
        `const missing = ${JSON.stringify(expected)}.filter((k) => m[k] === undefined);`,
        `if (missing.length > 0) throw new Error("not exported: " + missing.join(", "));`,
        SMOKE_RUNS[line] ?? "",
        `console.log("imported: " + Object.keys(m).sort().join(", "));`,
        "",
      ].join("\n"),
    );
    process.stdout.write(run(process.execPath, ["import.mjs"], app, env));

    // Its types, as a project resolves them through `exports` (the repository's TypeScript).
    writeFileSync(
      join(app, "types.ts"),
      [
        `import * as m from ${JSON.stringify(name)};`,
        ...expected.map((k) => `export const ${k}: typeof m.${k} = m.${k};`),
        "",
      ].join("\n"),
    );
    run(
      process.execPath,
      [
        resolve(root, "node_modules/typescript/bin/tsc"),
        "--noEmit",
        "--strict",
        "--skipLibCheck",
        "--module",
        "nodenext",
        "--moduleResolution",
        "nodenext",
        "--target",
        "es2023",
        "--lib",
        "es2023,dom",
        "types.ts",
      ],
      app,
      env,
    );
    console.log(`its types resolve: ${expected.join(", ")}`);
    return 0;
  } finally {
    if (keep) console.log(`kept: ${tmp}`);
    else rmSync(tmp, { recursive: true, force: true });
  }
}

/** Marks the packages on their own line private, in the working tree only (the release workflow). */
function hide(root: string): void {
  for (const p of workspacePackages(root)) {
    if (lineOf(p.manifest.name) === undefined || p.manifest.private === true) continue;
    const file = join(root, p.dir, "package.json");
    const manifest = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    writeFileSync(file, `${JSON.stringify({ ...manifest, private: true }, null, 2)}\n`);
    console.log(`left out of this release: ${p.manifest.name} (a version line of its own)`);
  }
}

function notes(root: string, line: string, distTag: string): void {
  const name = packageOf(line);
  const p = workspacePackages(root).find((x) => x.manifest.name === name);
  if (name === undefined || p === undefined)
    throw new Error(`no package on a version line ${line}`);
  const v = (
    JSON.parse(readFileSync(join(root, p.dir, "package.json"), "utf8")) as { version: string }
  ).version;
  process.stdout.write(
    releaseNotes(readFileSync(join(root, p.dir, "CHANGELOG.md"), "utf8"), name, v, distTag),
  );
}

function info(root: string, line: string): void {
  const name = packageOf(line);
  const p = workspacePackages(root).find((x) => x.manifest.name === name);
  if (name === undefined || p === undefined)
    throw new Error(`no package on a version line ${line}`);
  const v = (
    JSON.parse(readFileSync(join(root, p.dir, "package.json"), "utf8")) as { version: string }
  ).version;
  console.log(`name=${name}\nversion=${v}\ntag=${tagOf(line, v)}\ndir=${p.dir}`);
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, "..");
  const [command, line, arg] = process.argv.slice(2);
  try {
    if (command === "version" && line !== undefined) version(root, line);
    else if (command === "smoke" && line !== undefined)
      process.exit(smoke(root, line, process.argv.includes("--keep")));
    else if (command === "hide") hide(root);
    else if (command === "info" && line !== undefined) info(root, line);
    else if (command === "notes" && line !== undefined && arg !== undefined) notes(root, line, arg);
    else {
      console.error(
        "usage: node scripts/release-line.ts version|smoke|info <line> | notes <line> <dist-tag> | hide",
      );
      process.exit(2);
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
