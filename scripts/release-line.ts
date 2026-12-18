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
//                                               publishes, tags and lists none of them (and lets
//                                               Changesets take a tree where the group depends on
//                                               one of them)
//   node scripts/release-line.ts info <line>     the package, its version and its git tag, as
//                                               `name=…`, `version=…`, `tag=…` lines
//   node scripts/release-line.ts notes <line> <dist-tag>
//                                               the GitHub Release's text of the line's version:
//                                               the npm package and its dist-tag, then the
//                                               version's entries of its CHANGELOG
//
// `--keep` after `smoke <line>` leaves its temporary directory for a look afterwards.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  skills: [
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
 * exports: the skills package reads its Skill packages from beside its build.
 */
export const SMOKE_RUNS: Readonly<Record<string, string>> = {
  skills:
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

/** The published packages outside `line`: their versions and changesets are left for their lines. */
export function outsideOf(root: string, line: string): string[] {
  const published = workspacePackages(root)
    .map((p) => p.manifest)
    .filter((m) => m.private !== true);
  if (line === FIXED_LINE)
    return published.map((m) => m.name).filter((n) => lineOf(n) !== undefined);
  if (packageOf(line) === undefined) throw new Error(`no version line ${line}`);
  return published.map((m) => m.name).filter((n) => lineOf(n) !== line);
}

/**
 * The packages outside `line` that `changeset version` can be told to ignore: Changesets refuses to
 * ignore a package that a published package it versions depends on (not as a dev dependency), so a
 * package the line depends on, and what depends on that, is held by its changesets instead
 * (`holdsFor`). That it keeps its version is checked after the run.
 */
export function ignoredFor(root: string, line: string): string[] {
  const outside = new Set(outsideOf(root, line));
  const published = workspacePackages(root)
    .map((p) => p.manifest)
    .filter((m) => m.private !== true);
  const ignored = new Set(outside);
  for (let changed = true; changed; ) {
    changed = false;
    for (const m of published) {
      if (ignored.has(m.name)) continue;
      for (const field of ["dependencies", "peerDependencies", "optionalDependencies"] as const) {
        const deps = (m as unknown as Record<string, Record<string, string> | undefined>)[field];
        for (const dep of Object.keys(deps ?? {})) {
          if (ignored.delete(dep)) changed = true;
        }
      }
    }
  }
  return [...ignored].sort();
}

/** A changeset: the packages it names with their bumps, in order, and the text after its head. */
export interface Changeset {
  readonly packages: readonly (readonly [string, string])[];
  readonly body: string;
}

/** Reads a changeset's text; throws on one without a head of `"package": bump` lines. */
export function parseChangeset(text: string): Changeset {
  const m = /^---\r?\n([\s\S]*?)\r?\n?---(\r?\n|$)/.exec(text);
  if (m === null) throw new Error("no head between --- lines");
  const packages: (readonly [string, string])[] = [];
  for (const line of (m[1] as string).split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const p = /^\s*(["']?)([^"':\s]+)\1\s*:\s*(\w+)\s*$/.exec(line);
    if (p === null) throw new Error(`not a "package": bump line: ${line}`);
    packages.push([p[2] as string, p[3] as string]);
  }
  return { packages, body: text.slice(m[0].length) };
}

/** A changeset's text with only the packages `keep` holds. */
function changesetWith(c: Changeset, keep: (name: string) => boolean): string {
  const head = c.packages.filter(([n]) => keep(n)).map(([n, b]) => `${JSON.stringify(n)}: ${b}\n`);
  return `---\n${head.join("")}---\n${c.body}`;
}

/**
 * How a changeset naming packages outside the line is held while `changeset version` runs for the
 * line, by its file name under `.changeset/`: `during` is its text for the run (`undefined`: it is set
 * aside), and `after` what is left of it for the other lines once the run has consumed it.
 */
export interface Hold {
  readonly file: string;
  readonly original: string;
  readonly during: string | undefined;
  readonly after: string;
}

/**
 * The holds for the changesets `files` (file name under `.changeset/` → text) when `outside` are the
 * packages of other lines: one naming only those is set aside; one naming both is run with the
 * line's packages only, and leaves a changeset of the others' behind. Changesets naming none are
 * not held.
 */
export function holdsFor(
  files: Readonly<Record<string, string>>,
  outside: ReadonlySet<string>,
): Hold[] {
  const holds: Hold[] = [];
  for (const [file, original] of Object.entries(files)) {
    let c: Changeset;
    try {
      c = parseChangeset(original);
    } catch (err) {
      throw new Error(`.changeset/${file}: ${err instanceof Error ? err.message : String(err)}`);
    }
    const out = c.packages.filter(([n]) => outside.has(n)).length;
    if (out === 0) continue;
    const others = changesetWith(c, (n) => outside.has(n));
    holds.push({
      file,
      original,
      during: out === c.packages.length ? undefined : changesetWith(c, (n) => !outside.has(n)),
      after: others,
    });
  }
  return holds;
}

/** The changesets waiting under `.changeset/`, by file name. */
function readChangesets(root: string): Record<string, string> {
  const base = join(root, ".changeset");
  const out: Record<string, string> = {};
  for (const f of readdirSync(base).sort()) {
    if (f.startsWith(".") || !f.endsWith(".md") || /^(README|AGENTS|CLAUDE|GEMINI)\.md$/i.test(f))
      continue;
    out[f] = readFileSync(join(base, f), "utf8");
  }
  return out;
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

/** The version of each package of the workspace named in `names`. */
function versionsOf(root: string, names: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of workspacePackages(root)) {
    if (!names.includes(p.manifest.name)) continue;
    const m = JSON.parse(readFileSync(join(root, p.dir, "package.json"), "utf8")) as {
      version: string;
    };
    out.set(p.manifest.name, m.version);
  }
  return out;
}

/**
 * `changeset version` for `line` only (`changeset` is its command, `[program, ...args]`): the
 * packages of other lines are ignored where Changesets allows it, and their changesets held
 * (`holdsFor`) and put back afterwards, so none of them changes version or loses a changeset; what
 * the run consumed of a changeset naming both is left behind as one of the others' packages. Returns
 * the exit status; throws, after putting the changesets back, if a package of another line changed
 * version all the same.
 */
export function version(
  root: string,
  line: string,
  changeset: readonly string[] = [
    process.execPath,
    resolve(import.meta.dirname, "../node_modules/@changesets/cli/bin.js"),
  ],
): number {
  const outside = outsideOf(root, line);
  const base = join(root, ".changeset");
  const pre = join(base, "pre.json");
  if (
    line !== FIXED_LINE &&
    existsSync(pre) &&
    (JSON.parse(readFileSync(pre, "utf8")) as { mode?: unknown }).mode === "pre"
  )
    throw new Error(
      `not in pre mode (.changeset/pre.json): ${line} would be versioned as a prerelease (RELEASING.md)`,
    );
  const holds = holdsFor(readChangesets(root), new Set(outside));
  const before = versionsOf(root, outside);
  // A copy outside the tree, should the run be stopped before the changesets are put back.
  const kept = mkdtempSync(join(tmpdir(), "saveslot-release-line-"));
  for (const h of holds) writeFileSync(join(kept, h.file), h.original);
  if (holds.length > 0)
    console.log(
      `held for the run, put back after it (a copy in ${kept}): ${holds.map((h) => h.file).join(", ")}`,
    );
  let status: number;
  try {
    for (const h of holds) {
      if (h.during === undefined) rmSync(join(base, h.file));
      else writeFileSync(join(base, h.file), h.during);
    }
    const [program, ...args] = changeset;
    const cmd = [...args, "version"];
    for (const name of ignoredFor(root, line)) cmd.push("--ignore", name);
    const r = spawnSync(program as string, cmd, { cwd: root, stdio: "inherit" });
    status = r.status ?? 1;
  } finally {
    for (const h of holds) {
      const at = join(base, h.file);
      // Still there as it was run: not consumed (or set aside), so it is put back whole.
      const unconsumed =
        h.during === undefined || (existsSync(at) && readFileSync(at, "utf8") === h.during);
      // Otherwise consumed (deleted; in pre mode moved to pre/ with the line's packages only).
      writeFileSync(at, unconsumed ? h.original : h.after);
    }
  }
  rmSync(kept, { recursive: true, force: true });
  const after = versionsOf(root, outside);
  const moved = outside.filter((n) => before.get(n) !== after.get(n));
  if (moved.length > 0)
    throw new Error(
      `changeset version changed the version of packages of other lines: ${moved
        .map((n) => `${n} ${before.get(n)} → ${after.get(n)}`)
        .join(
          ", ",
        )}. The changesets are put back, but the tree is versioned in part: restore it (git restore) before looking into why`,
    );
  if (status !== 0) return status;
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
  return 0;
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

/**
 * Marks the packages on their own line private, in the working tree only (the release workflow), so
 * that `changeset publish`, `next` and the release notes leave them out. Changesets takes a private
 * package for one it skips (`privatePackages.version: false`), and refuses a tree where a package it
 * does not skip depends on one it does (the fixed group's service on skills): so the working tree's
 * `.changeset/config.json` is set to version private packages too. That changes nothing a publish
 * does, which never publishes a private package, and tags none (`privatePackages.tag: false`).
 */
export function hide(root: string): void {
  for (const p of workspacePackages(root)) {
    if (lineOf(p.manifest.name) === undefined || p.manifest.private === true) continue;
    const file = join(root, p.dir, "package.json");
    const manifest = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    writeFileSync(file, `${JSON.stringify({ ...manifest, private: true }, null, 2)}\n`);
    console.log(`left out of this release: ${p.manifest.name} (a version line of its own)`);
  }
  const file = join(root, ".changeset", "config.json");
  const config = JSON.parse(readFileSync(file, "utf8")) as {
    privatePackages?: { version?: boolean; tag?: boolean };
  };
  if (config.privatePackages?.tag === true)
    throw new Error("privatePackages.tag is set: a publish would tag the packages left out");
  writeFileSync(
    file,
    `${JSON.stringify({ ...config, privatePackages: { ...config.privatePackages, version: true } }, null, 2)}\n`,
  );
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
    if (command === "version" && line !== undefined) process.exit(version(root, line));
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
