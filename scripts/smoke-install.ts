// The packages as npm installs them (02-architecture §11 «Publishing»): publishes every package of the
// fixed group (those not private, but for those on a version line of their own), and before them
// the packages of a line of their own the group depends on (`OWN_LINE_DEPENDENCIES`), to a throwaway
// npm registry on 127.0.0.1, installs `@fluxvita/saveslot` globally into a prefix of its own, with
// an empty HOME, and runs the installed command. Nothing is published anywhere else. Run it before
// a release, after `pnpm build`.
//
// Usage: pnpm build && node scripts/smoke-install.ts [--keep]
//
// The registry is verdaccio, fetched by npx at the version below; packages that are not ours are
// proxied from npmjs. `--keep` leaves the temporary directory (registry storage, prefix, HOME and
// the logs) for a look afterwards; it is removed otherwise.
//
// `releaseProblems` checks the release set without publishing anything; its test runs in
// `pnpm check`.

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { inlineProblems } from "../packages/web/src/csp.ts";

export const ENTRY = "@fluxvita/saveslot";
/** The Artifact components, which a host page installs apart from SaveSlot. */
export const UI = "@fluxvita/saveslot-ui";
export const VERDACCIO = "verdaccio@7.1.2";
export const INTERNAL_NOTE = "**Internal package of SaveSlot.**";
/**
 * The fixed group's packages whose interface is promised, so their README does not call them
 * internal: the entry, and the Artifact components, whose properties and events host pages build
 * on (02-architecture §11 «Publishing»; 13-web-viewer/04-host-components).
 */
export const PROMISED: readonly string[] = [ENTRY, UI];
/** Where every published package says its source, home page and issues are. */
export const REPOSITORY = "git+https://github.com/fluxvita/saveslot.git";
export const HOMEPAGE = "https://github.com/fluxvita/saveslot#readme";
/** The one exception to HOMEPAGE: the package people install and see on npm links the website. */
export const ENTRY_HOMEPAGE = "https://saveslot.ai";
/** The home page a published package must name. */
export const homepageOf = (name: string): string => (name === ENTRY ? ENTRY_HOMEPAGE : HOMEPAGE);
export const BUGS = "https://github.com/fluxvita/saveslot/issues";
/** What every published package leaves out of `dist`: test fixtures and the build cache. */
export const FILES = ["dist", "!dist/**/*.fixture.*", "!dist/.tsbuildinfo"];

/**
 * Packages released on a version line of their own, apart from the fixed group (RELEASING.md,
 * "Packages on their own version line"), by name: the line, which also starts their git tags
 * (`<line>-v<version>`).
 */
export const OWN_LINES: Readonly<Record<string, string>> = {
  "@fluxvita/saveslot-connector-core": "connector-core",
  "@fluxvita/saveslot-connector-ts": "connector-ts",
  "@fluxvita/saveslot-skills": "skills",
};
/**
 * The one dependency of the fixed group on a package on a line of its own (02-architecture §11
 * «Publishing»), by the package that depends: `service` on the official skills of the line that
 * names this saveslot's tools, by `workspace:^`, which is published as `^<its version>`. The value
 * is that line's first release: a range below it would take the skills of an older line.
 */
export const OWN_LINE_DEPENDENCIES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "@fluxvita/saveslot-service": { "@fluxvita/saveslot-skills": "0.3.0" },
};

/** What a package on its own line ships: as the others, and the notice (npm adds LICENSE itself). */
export const OWN_LINE_FILES = [...FILES, "NOTICE"];
/**
 * The folders a package on its own line ships besides, by name: data it reads at run time from
 * beside its build (the official skills' packages).
 */
export const OWN_LINE_DATA: Readonly<Record<string, readonly string[]>> = {
  "@fluxvita/saveslot-skills": ["skills"],
};
/**
 * What the entry ships besides: saveslot's skill (06-cli §3.5), copied from the repository's
 * `skills/` beside its build when it is packed (scripts/bundle-skill.ts).
 */
export const ENTRY_DATA: readonly string[] = ["skills"];
/** What a package ships, as its `files` says it. */
export const filesOf = (name: string, own: boolean): string[] =>
  own
    ? [...OWN_LINE_FILES, ...(OWN_LINE_DATA[name] ?? [])]
    : name === ENTRY
      ? [...FILES, ...ENTRY_DATA]
      : FILES;

interface Manifest {
  name: string;
  private?: boolean;
  files?: unknown;
  publishConfig?: { access?: unknown };
  dependencies?: Record<string, string>;
  repository?: { type?: unknown; url?: unknown; directory?: unknown };
  homepage?: unknown;
  bugs?: unknown;
  engines?: { node?: unknown };
  peerDependencies?: Record<string, string>;
}

export interface Pkg {
  dir: string;
  manifest: Manifest;
}

export function workspacePackages(root: string): Pkg[] {
  const out: Pkg[] = [];
  for (const name of readdirSync(join(root, "packages")).sort()) {
    const file = join(root, "packages", name, "package.json");
    if (!existsSync(file)) continue;
    out.push({ dir: join("packages", name), manifest: JSON.parse(readFileSync(file, "utf8")) });
  }
  return out;
}

/** Where the service's package keeps the viewer's built files (13-web-viewer/01-origins §2). */
export const VIEWER_FILES = "dist/web";

/**
 * The constants in the packages' source that write a version down on purpose: each records the
 * version something first shipped in, which is fixed and does not follow the current version.
 * The check that no source or test file writes the current version (./smoke-install.test.ts)
 * passes over these, and only these, when that version is current; every entry says why.
 */
export const FIRST_SHIPPED_CONSTANTS: readonly {
  readonly file: string;
  readonly name: string;
  readonly why: string;
}[] = [
  {
    file: "packages/service/src/web-sessions.ts",
    name: "since",
    why: "the release the web tables first ship in, recorded with their format (02-architecture §8)",
  },
];

/**
 * Of `files` (paths from the repository's root, with their text), those that write `version`
 * as a string literal (`"0.5.0"`), but for a constant `allowed` lists in that file
 * (`since: "0.5.0"`, `since = "0.5.0"`): it would be wrong after the next version.
 */
export function versionWrittenIn(
  files: readonly { readonly path: string; readonly text: string }[],
  version: string,
  allowed: typeof FIRST_SHIPPED_CONSTANTS = FIRST_SHIPPED_CONSTANTS,
): string[] {
  const quoted = `"${version}"`;
  const literal = quoted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return files
    .filter(({ path, text }) => {
      let rest = text;
      for (const a of allowed.filter((x) => x.file === path)) {
        rest = rest.replace(new RegExp(`\\b${a.name}\\s*[:=]\\s*${literal}`, "g"), "");
      }
      return rest.includes(quoted);
    })
    .map(({ path }) => path);
}

/**
 * What is wrong with the viewer's files in an installed service package (`daemon`, its directory):
 * the entry page, the build's manifest and at least one asset there, and the entry page free of
 * inline code (`inlineProblems`). None: they are all there and clean.
 */
export function viewerProblems(daemon: string): string[] {
  const at = join(daemon, VIEWER_FILES);
  const problems: string[] = [];
  const page = join(at, "index.html");
  if (!existsSync(page)) problems.push(`${VIEWER_FILES}/index.html is missing`);
  else problems.push(...inlineProblems(`${VIEWER_FILES}/index.html`, readFileSync(page, "utf8")));
  if (!existsSync(join(at, ".vite", "manifest.json")))
    problems.push(
      `${VIEWER_FILES}/.vite/manifest.json is missing: every file would be served no-cache`,
    );
  const files = join(at, "static");
  if (
    !existsSync(files) ||
    !readdirSync(files, { recursive: true }).some((f) => /\.js$/.test(String(f)))
  )
    problems.push(`${VIEWER_FILES}/static is missing or empty`);
  return problems;
}

/** The installed package `name` under a global prefix, wherever npm put it. */
function installedPackage(prefix: string, name: string): string | undefined {
  const seen = new Set<string>();
  const walk = (dir: string, depth: number): string | undefined => {
    if (depth > 6 || seen.has(dir) || !existsSync(dir)) return undefined;
    seen.add(dir);
    const here = join(dir, "node_modules", ...name.split("/"));
    if (existsSync(join(here, "package.json"))) return here;
    const modules = join(dir, "node_modules");
    if (!existsSync(modules)) return undefined;
    for (const e of readdirSync(modules)) {
      const sub = e.startsWith("@")
        ? readdirSync(join(modules, e)).map((x) => join(modules, e, x))
        : [join(modules, e)];
      for (const d of sub) {
        const found = walk(d, depth + 1);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  };
  return walk(join(prefix, "lib"), 0) ?? walk(prefix, 0);
}

/**
 * What is wrong with the release set under `root`, one line each: the published packages (those
 * not private) must be the Changesets fixed group, be closed under their workspace dependencies,
 * carry the same `files`, public access, repository (with their own directory), home page, issues
 * link and Node range as the root, and have a README whose opening says what they are. npm checks
 * a provenance statement against `repository`.
 *
 * Packages on a line of their own (`ownLines`) are published too, but not in the fixed group: they
 * depend on no package of the workspace (none is published on their line), ship the root's LICENSE
 * and NOTICE, and their README does not call them internal.
 */
export function releaseProblems(
  root: string,
  ownLines: Readonly<Record<string, string>> = OWN_LINES,
  allowed: typeof OWN_LINE_DEPENDENCIES = OWN_LINE_DEPENDENCIES,
): string[] {
  const problems: string[] = [];
  const pkgs = workspacePackages(root);
  const isOwnLine = (name: string) => Object.hasOwn(ownLines, name);
  const published = pkgs.filter((p) => p.manifest.private !== true);
  for (const n of Object.keys(ownLines)) {
    if (!published.some((p) => p.manifest.name === n))
      problems.push(`${n}: on a version line of its own, but not published`);
  }
  const names = new Set(published.map((p) => p.manifest.name).filter((n) => !isOwnLine(n)));
  if (!names.has(ENTRY)) problems.push(`${ENTRY} is not published`);

  const config = JSON.parse(readFileSync(join(root, ".changeset/config.json"), "utf8")) as {
    fixed?: string[][];
  };
  const rootEngines = (JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Manifest)
    .engines?.node;
  const fixed = config.fixed ?? [];
  const group = new Set(fixed[0] ?? []);
  if (fixed.length !== 1)
    problems.push(`.changeset/config.json: expected one fixed group, found ${fixed.length}`);
  for (const n of names)
    if (!group.has(n)) problems.push(`${n}: published but not in the fixed group`);
  for (const n of group) {
    if (isOwnLine(n)) problems.push(`${n}: on a version line of its own, but in the fixed group`);
    else if (!names.has(n)) problems.push(`${n}: in the fixed group but not published`);
  }

  // The viewer's files go into the service's package by `pnpm build` (./copy-web.ts), when the
  // workspace has the viewer: its build in the script, the package publishing `dist`.
  const web = pkgs.find((p) => p.manifest.name === "@fluxvita/saveslot-web");
  const daemon = pkgs.find((p) => p.manifest.name === "@fluxvita/saveslot-daemon");
  if (web !== undefined && daemon !== undefined) {
    const build = (
      JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Manifest & {
        scripts?: Record<string, string>;
      }
    ).scripts?.["build"];
    if (build === undefined || !build.includes("scripts/copy-web.ts"))
      problems.push(
        "package.json: the build does not copy the viewer's files (scripts/copy-web.ts)",
      );
    const files = daemon.manifest.files;
    if (!Array.isArray(files) || !files.includes("dist"))
      problems.push(`${daemon.manifest.name}: does not publish dist, where the viewer's files are`);
  }

  for (const { dir, manifest: m } of published) {
    const own = isOwnLine(m.name);
    for (const [dep, range] of Object.entries(m.dependencies ?? {})) {
      if (!range.startsWith("workspace:")) continue;
      if (own)
        problems.push(`${m.name}: on a line of its own, but depends on ${dep} of the workspace`);
      else if (isOwnLine(dep)) {
        // The one allowed edge, by a range on that line (its floor: publishedRangeProblems).
        if (allowed[m.name]?.[dep] === undefined)
          problems.push(`${m.name}: depends on ${dep}, which is on a version line of its own`);
        else if (range !== "workspace:^")
          problems.push(`${m.name}: ${dep} is ${range}, not workspace:^`);
      } else if (!names.has(dep))
        problems.push(`${m.name}: depends on ${dep}, which is not published`);
      else if (range !== "workspace:*")
        problems.push(`${m.name}: ${dep} is ${range}, not workspace:*`);
    }
    const files = filesOf(m.name, own);
    if (JSON.stringify(m.files) !== JSON.stringify(files)) {
      problems.push(`${m.name}: files is ${JSON.stringify(m.files)}, not ${JSON.stringify(files)}`);
    }
    if (own) {
      for (const legal of ["LICENSE", "NOTICE"]) {
        const mine = join(root, dir, legal);
        if (
          !existsSync(mine) ||
          !existsSync(join(root, legal)) ||
          readFileSync(mine, "utf8") !== readFileSync(join(root, legal), "utf8")
        )
          problems.push(`${m.name}: ${legal} is not the root's`);
      }
    }
    if (m.publishConfig?.access !== "public")
      problems.push(`${m.name}: publishConfig.access is not "public"`);
    const repo = m.repository;
    if (repo?.type !== "git" || repo.url !== REPOSITORY || repo.directory !== dir)
      problems.push(
        `${m.name}: repository is not {"type": "git", "url": "${REPOSITORY}", "directory": "${dir}"}`,
      );
    const homepage = homepageOf(m.name);
    if (m.homepage !== homepage) problems.push(`${m.name}: homepage is not ${homepage}`);
    if (m.bugs !== BUGS) problems.push(`${m.name}: bugs is not ${BUGS}`);
    if (m.engines?.node !== rootEngines)
      problems.push(`${m.name}: engines.node is not the root's ${JSON.stringify(rootEngines)}`);
    const readme = join(root, dir, "README.md");
    if (!existsSync(readme)) {
      problems.push(`${m.name}: no README.md`);
      continue;
    }
    const lines = readFileSync(readme, "utf8").split("\n");
    if (lines[0] !== `# ${m.name}`)
      problems.push(`${m.name}: README.md does not begin with "# ${m.name}"`);
    const internal = (lines[2] ?? "").startsWith(INTERNAL_NOTE);
    if (own) {
      if (internal) problems.push(`${m.name}: README.md calls it internal, on a line of its own`);
      continue;
    }
    const promised = PROMISED.includes(m.name);
    if (!promised && !internal) {
      problems.push(`${m.name}: README.md does not open with ${JSON.stringify(INTERNAL_NOTE)}`);
    }
    if (promised && internal) problems.push(`${m.name}: README.md calls it internal`);
  }
  return problems;
}

/** A version's numbers and its prerelease part: `0.2.0-rc.1` is `[0, 2, 0]` and `rc.1`. */
function versionOf(v: string): { n: [number, number, number]; pre: string } | undefined {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(v);
  return m === null
    ? undefined
    : { n: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ?? "" };
}

/**
 * What is wrong with the ranges the fixed group would be published with on the packages of a line
 * of their own (OWN_LINE_DEPENDENCIES): `workspace:^` becomes `^<the version in the repository>`,
 * which must be a release of the line, at or above its first: not a prerelease (`^0.2.0` takes no
 * `0.2.0-rc.x`, RELEASING.md), not below the line (it would take an older line's), not on another.
 * Run before the fixed group is published (`smoke`), after the line's release.
 */
export function publishedRangeProblems(
  root: string,
  allowed: typeof OWN_LINE_DEPENDENCIES = OWN_LINE_DEPENDENCIES,
): string[] {
  const problems: string[] = [];
  const pkgs = workspacePackages(root);
  const versionIn = (name: string) =>
    (pkgs.find((p) => p.manifest.name === name)?.manifest as { version?: string } | undefined)
      ?.version;
  for (const [from, deps] of Object.entries(allowed)) {
    for (const [dep, floor] of Object.entries(deps)) {
      const v = versionIn(dep) ?? "";
      const have = versionOf(v);
      const want = versionOf(floor) as NonNullable<ReturnType<typeof versionOf>>;
      if (have === undefined) {
        problems.push(`${from}: ${dep} has no version to publish a range from`);
        continue;
      }
      // On 0.x a caret range keeps to its minor: the line is major.minor there, major otherwise.
      const line = (n: readonly number[]) => (n[0] === 0 ? `${n[0]}.${n[1]}` : `${n[0]}`);
      if (have.pre !== "")
        problems.push(
          `${from}: would depend on ${dep} ^${v}, a prerelease: release ${v.split("-")[0]} first`,
        );
      else if (line(have.n) !== line(want.n))
        problems.push(`${from}: would depend on ${dep} ^${v}, not on the line of ${floor}`);
      else if (have.n[2] < want.n[2])
        problems.push(`${from}: would depend on ${dep} ^${v}, below ${floor}`);
    }
  }
  return problems;
}

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() =>
        typeof a === "object" && a !== null ? ok(a.port) : fail(new Error("no port")),
      );
    });
  });
}

async function waitFor(url: string, child: ChildProcess, ms: number): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`the registry exited with ${child.exitCode}`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`the registry did not answer at ${url} within ${ms / 1000} s`);
}

interface Step {
  name: string;
  ok: boolean;
  seconds: number;
  detail: string;
}

function run(
  steps: Step[],
  name: string,
  cmd: string,
  args: string[],
  opts: { cwd?: string; env: NodeJS.ProcessEnv; expect?: number },
): boolean {
  const t = Date.now();
  const r = spawnSync(cmd, args, { cwd: opts.cwd, env: opts.env, encoding: "utf8" });
  const code = r.status ?? -1;
  const ok = code === (opts.expect ?? 0);
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  steps.push({
    name,
    ok,
    seconds: (Date.now() - t) / 1000,
    detail: `exit ${code}${r.error ? ` (${r.error.message})` : ""}${ok ? "" : `\n${out}`}`,
  });
  return ok;
}

/** How many tools an answer to `tools/list` names; 0 when it is not one. */
function toolsListed(out: string): number {
  try {
    const tools = (JSON.parse(out) as { result?: { tools?: unknown } }).result?.tools;
    return Array.isArray(tools) ? tools.length : 0;
  } catch {
    return 0;
  }
}

async function smoke(root: string, keep: boolean): Promise<number> {
  const problems = [...releaseProblems(root), ...publishedRangeProblems(root)];
  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    return 1;
  }
  // The fixed group, and before it the packages of a line of their own it depends on
  // (OWN_LINE_DEPENDENCIES), as they are on npm when the group is published; those lines have a
  // smoke of their own besides (scripts/release-line.ts).
  const dependedOn = new Set(Object.values(OWN_LINE_DEPENDENCIES).flatMap((d) => Object.keys(d)));
  const all = workspacePackages(root);
  const published = [
    ...all.filter((p) => dependedOn.has(p.manifest.name)),
    ...all.filter((p) => p.manifest.private !== true && !Object.hasOwn(OWN_LINES, p.manifest.name)),
  ];
  for (const p of published) {
    if (!existsSync(join(root, p.dir, "dist"))) {
      console.error(`${p.dir}/dist does not exist: run pnpm build first`);
      return 1;
    }
  }

  const tmp = mkdtempSync(join(tmpdir(), "saveslot-smoke-"));
  const port = await freePort();
  const registry = `http://127.0.0.1:${port}/`;
  const host = `//127.0.0.1:${port}/`;
  writeFileSync(
    join(tmp, "verdaccio.yaml"),
    [
      `storage: ${join(tmp, "storage")}`,
      "auth:",
      "  htpasswd:",
      `    file: ${join(tmp, "htpasswd")}`,
      "uplinks:",
      "  npmjs:",
      "    url: https://registry.npmjs.org/",
      "packages:",
      "  '@fluxvita/*':",
      "    access: $all",
      "    publish: $authenticated",
      "  '**':",
      "    access: $all",
      "    proxy: npmjs",
      "log: { type: stdout, format: pretty, level: warn }",
      "",
    ].join("\n"),
  );
  const nodeBin = dirname(process.execPath);
  const base: NodeJS.ProcessEnv = {
    PATH: `${nodeBin}:/usr/bin:/bin`,
    HOME: join(tmp, "home"),
    npm_config_cache: join(tmp, "npm-cache"),
    npm_config_userconfig: join(tmp, "npmrc"),
    npm_config_update_notifier: "false",
  };
  mkdirSync(join(tmp, "home"));
  const log = join(tmp, "verdaccio.log");
  writeFileSync(log, "");
  const registryProc = spawn(
    "npx",
    ["--yes", VERDACCIO, "--config", join(tmp, "verdaccio.yaml"), "--listen", `127.0.0.1:${port}`],
    {
      env: { ...process.env, npm_config_cache: join(tmp, "npx-cache") },
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    },
  );
  const chunks: Buffer[] = [];
  registryProc.stdout?.on("data", (b: Buffer) => chunks.push(b));
  registryProc.stderr?.on("data", (b: Buffer) => chunks.push(b));

  const steps: Step[] = [];
  let failed = true;
  /** The local service the smoke started, stopped on the way out. */
  let started: { bin: string; env: NodeJS.ProcessEnv } | undefined;
  try {
    let t = Date.now();
    await waitFor(`${registry}-/ping`, registryProc, 120_000);
    steps.push({ name: "registry", ok: true, seconds: (Date.now() - t) / 1000, detail: registry });

    t = Date.now();
    const res = await fetch(`${registry}-/user/org.couchdb.user:smoke`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "smoke", password: "smoke-local-only" }),
    });
    const { token } = (await res.json()) as { token?: string };
    if (!res.ok || token === undefined)
      throw new Error(`could not add the registry user: HTTP ${res.status}`);
    writeFileSync(join(tmp, "npmrc"), `registry=${registry}\n${host}:_authToken=${token}\n`);
    steps.push({ name: "registry user", ok: true, seconds: (Date.now() - t) / 1000, detail: "" });

    const pnpm = { ...base, PATH: process.env["PATH"] };
    for (const p of published) {
      const ok = run(
        steps,
        `publish ${p.manifest.name}`,
        "pnpm",
        ["publish", "--no-git-checks", "--registry", registry],
        {
          cwd: join(root, p.dir),
          env: pnpm,
        },
      );
      if (!ok) return 1;
    }

    const prefix = join(tmp, "prefix");
    const user: NodeJS.ProcessEnv = { ...base, npm_config_prefix: prefix };
    if (!run(steps, "npm install -g", "npm", ["install", "-g", ENTRY], { env: user })) return 1;
    const bin = join(prefix, "bin", "saveslot");
    const cmd = { ...user, PATH: `${join(prefix, "bin")}:${user["PATH"]}` };
    if (!run(steps, "saveslot --help", bin, ["--help"], { env: cmd })) return 1;
    // The viewer's files in the installed service package, its manifest included.
    {
      const t0 = Date.now();
      const daemon = installedPackage(prefix, "@fluxvita/saveslot-daemon");
      const problems =
        daemon === undefined
          ? ["@fluxvita/saveslot-daemon is not installed"]
          : viewerProblems(daemon);
      steps.push({
        name: "the web viewer's files",
        ok: problems.length === 0,
        seconds: (Date.now() - t0) / 1000,
        detail: problems.join("; "),
      });
      if (problems.length > 0) return 1;
    }
    // The Artifact components as a host page installs them, with the React its peers name, in a
    // project of their own: every entry imported, rendered once, the stylesheet and the lazy chunks
    // there (scripts/smoke-ui-host.mjs). No browser.
    {
      const host = join(tmp, "host");
      mkdirSync(host);
      writeFileSync(
        join(host, "package.json"),
        JSON.stringify({ name: "smoke-host", private: true, type: "module" }),
      );
      const peers = all.find((p) => p.manifest.name === UI)?.manifest.peerDependencies ?? {};
      const react = Object.entries(peers).map(([name, version]) => `${name}@${version}`);
      if (
        !run(steps, `npm install ${UI}`, "npm", ["install", UI, ...react], { cwd: host, env: base })
      )
        return 1;
      copyFileSync(join(root, "scripts/smoke-ui-host.mjs"), join(host, "check.mjs"));
      if (
        !run(steps, "the Artifact components in a host", process.execPath, ["check.mjs"], {
          cwd: host,
          env: base,
        })
      )
        return 1;
    }
    if (
      !run(steps, "saveslot status (not set up: exit 7)", bin, ["status"], { env: cmd, expect: 7 })
    )
      return 1;
    // The official skills as the installed service gives them (04-contract «skills»): from the
    // skills package npm installed beside it, over the local service, as `saveslot skill read`.
    if (!run(steps, "saveslot init", bin, ["init"], { env: cmd })) return 1;
    if (!run(steps, "saveslot start", bin, ["start"], { env: cmd })) return 1;
    started = { bin, env: cmd };
    const began = Date.now();
    const read = spawnSync(bin, ["skill", "read"], { env: cmd, encoding: "utf8" });
    const lines = (read.stdout ?? "").trimEnd().split("\n");
    const ok = read.status === 0 && lines.length > 1 && /^If none fits/.test(lines.at(-1) ?? "");
    steps.push({
      name: "saveslot skill read",
      ok,
      seconds: (Date.now() - began) / 1000,
      detail: `exit ${read.status}, ${lines.length - 1} skills${ok ? "" : `\n${read.stdout}${read.stderr}`}`,
    });
    if (!ok) return 1;
    // `saveslot mcp` as a host runs it: it loads files the other commands do not (the `./internal/*`
    // exports of the packages), which only an installation finds missing. The token is not printed.
    {
      const t0 = Date.now();
      const connected = spawnSync(bin, ["connect", "shell", "--name", "smoke"], {
        env: cmd,
        encoding: "utf8",
      });
      const token = /slt_[A-Za-z0-9_-]{43}/.exec(connected.stdout ?? "")?.[0];
      const mcp =
        token === undefined
          ? undefined
          : spawnSync(bin, ["mcp"], {
              env: { ...cmd, SAVESLOT_TOKEN: token },
              encoding: "utf8",
              input: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n',
              timeout: 60_000,
            });
      const tools = toolsListed(mcp?.stdout ?? "");
      const answered = mcp?.status === 0 && tools > 0;
      steps.push({
        name: "saveslot mcp",
        ok: answered,
        seconds: (Date.now() - t0) / 1000,
        detail:
          mcp === undefined
            ? `no token from saveslot connect (exit ${connected.status})`
            : `exit ${mcp.status}, ${tools} tools${answered ? "" : `\n${mcp.stderr}`}`,
      });
      if (!answered) return 1;
    }
    failed = false;
    return 0;
  } catch (e) {
    steps.push({
      name: "error",
      ok: false,
      seconds: 0,
      detail: e instanceof Error ? e.message : String(e),
    });
    return 1;
  } finally {
    if (started !== undefined)
      run(steps, "saveslot stop", started.bin, ["stop"], { env: started.env });
    try {
      if (registryProc.pid !== undefined) process.kill(-registryProc.pid, "SIGTERM");
    } catch {
      // Already gone.
    }
    writeFileSync(log, Buffer.concat(chunks));
    for (const s of steps)
      console.log(`${s.ok ? "ok  " : "FAIL"} ${s.name} (${s.seconds.toFixed(1)} s) ${s.detail}`);
    if (keep || failed) console.log(`kept: ${tmp}`);
    else rmSync(tmp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, "..");
  process.exitCode = await smoke(root, process.argv.includes("--keep"));
}
