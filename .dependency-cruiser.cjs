// Dependency rules from docs/zh-CN/spec/02-architecture.md: §11 (packages) and §4 (kernel modules,
// and their parts in schema-core).
// The allowed edges below are the whole rule set: anything not listed is forbidden.
//
// `reference` is the reference evaluator (§11 «The test matrix»): a test oracle that must not depend on
// the kernel's judging code. It may import only contract-core, and only test files may import it.

/** Package → workspace packages it may import (§11 table "依赖" column). */
const PACKAGE_DEPS = {
  "contract-core": [],
  // Reading schema documents and checking written values, for callers without the kernel.
  "schema-core": ["contract-core"],
  kernel: ["contract-core", "schema-core"],
  "store-pglite": ["kernel"],
  "store-postgres": ["kernel"],
  contract: ["contract-core"],
  // The Artifact Spec's structure and structural validation: pure, no kernel or storage.
  artifact: ["contract-core"],
  // The Artifact components the viewer and a deployer's console share: the contract's types and the
  // Artifact Spec's types only, never the service layer or the kernel.
  ui: ["contract", "artifact"],
  // The web viewer, a browser application: the Artifact components, the contract's types and the
  // Artifact Spec's structure only, never the service layer or the kernel.
  web: ["ui", "contract", "artifact"],
  service: ["kernel", "contract", "artifact", "skills"],
  server: ["service", "contract"],
  daemon: ["server", "service", "store-pglite", "store-postgres"],
  client: ["contract"],
  cli: ["client"],
  saveslot: ["cli", "daemon"],
  reference: ["contract-core"],
  // The backend tests open their stores with: either of the two (§11 «The test matrix»).
  "test-backend": ["kernel", "store-pglite", "store-postgres"],
  // The TypeScript connector SDK is a caller of the service over HTTP, like a script: it imports no package.
  "connector-ts": [],
  // Keeps what connectors report and syncs it into subscribed slots: a caller of the service over HTTP too.
  // Serving linked tables, it writes values as the kernel does (units, scales, date-time text) with
  // the workspace's shared source built in (scripts/shared-sources.ts), not by importing a package.
  "connector-core": [],
  // The official skills, one Agent Skill package per kind of record, with their format and its checks:
  // data a host serves, and code that reads it. It imports no package.
  skills: [],
};

/**
 * Package → workspace packages its test files may import besides: the connector SDK's tests start
 * the real local service and call it over its socket.
 */
const TEST_DEPS = {
  "connector-ts": ["daemon", "service", "store-pglite"],
  // connector-core's tests run the connector SDK against it, and its syncs against the real local
  // service; on PostgreSQL, they name their database as the run's others (store-postgres's fixture);
  // the provider of linked tables it serves is checked by the interface's conformance kit (contract).
  "connector-core": [
    "connector-ts",
    "contract",
    "daemon",
    "service",
    "store-pglite",
    "store-postgres",
  ],
  // The skills' tests compile every table they define with the kernel, derived tables too, and
  // hold the tools a skill names to the server's MCP tool list.
  skills: ["kernel", "server"],
  // The daemon's tests drive the web viewer's client against the real `/web` routes (13-web-viewer),
  // and the client and the command line against the real `/v1` ones.
  daemon: ["web", "client", "cli"],
  // The PGlite tests render a receipt the kernel gave as MCP writes it: what a deletion took of a
  // receipt sent again is said in its text (replayed-receipt-text.test.ts).
  "store-pglite": ["server"],
  // The command line's tests render MCP's result samples with both renderers and hold them to
  // the same facts (06-cli §1–2).
  cli: ["server"],
};

/** Test-only packages: any test file may import them, no other file may. */
const TEST_ONLY_PACKAGES = ["reference", "test-backend"];
/** Test files, and the fixtures only tests import. */
const TEST_FILE = "\\.(test|fixture)\\.ts$";

/** Kernel module → kernel modules it may import (§4 table "依赖" column). */
const KERNEL_MODULE_DEPS = {
  store: [],
  values: [],
  linked: [],
  log: ["store"],
  audit: ["store"],
  flags: ["store"],
  rules: ["store"],
  request: ["schema", "time", "values"],
  time: ["store"],
  delta: ["store"],
  judge: ["time", "delta"],
  derive: ["rules", "log", "delta"],
  apply: ["store", "log", "flags", "rules", "time", "values"],
  schema: ["store", "log", "audit", "rules", "time", "apply", "derive", "values"],
  pending: ["store", "log", "apply"],
  write: [
    "request",
    "store",
    "log",
    "audit",
    "rules",
    "time",
    "judge",
    "delta",
    "apply",
    "derive",
    "schema",
    "pending",
  ],
  read: ["store", "audit", "flags", "rules", "time", "schema", "pending", "request", "delta"],
  delete: ["store", "log", "rules", "time", "judge", "apply", "derive", "schema", "pending"],
  // The step to format 6 proves the log unchanged with `log`'s verify and hashing (decision
  // log-tables-in-an-upgrade §2: what is shared is above the rows).
  upgrade: ["store", "log", "apply"],
  jobs: ["write", "schema", "pending", "apply"],
  sync: ["log", "write", "apply"],
  maintenance: ["store", "log", "audit", "schema", "delete"],
  ops: [
    "store",
    "log",
    "audit",
    "flags",
    "rules",
    "time",
    "judge",
    "derive",
    "apply",
    "schema",
    "pending",
    "write",
    "read",
    "delete",
    "jobs",
    "sync",
    "maintenance",
    "values",
    "linked",
  ],
};

/**
 * schema-core holds the parts of kernel modules that read no storage (§4): each of its
 * directories is the part of the kernel module of that name, under the same rules among themselves.
 * `fold.ts` at its root is `apply`'s folding of names, which imports nothing.
 */
const SCHEMA_CORE_MODULE_DEPS = {
  // The workspace's shared source built in (scripts/shared-sources.ts): decimals, units, zones and
  // date-time text, the same files connector-core builds in. It imports nothing but itself.
  shared: [],
  values: ["shared"],
  time: ["shared"],
  schema: ["time", "values", "shared"],
  request: ["schema", "time", "values", "shared"],
};
/** schema-core's part → the kernel module that owns it. */
const SCHEMA_CORE_OWNER = {
  values: "values",
  time: "time",
  schema: "schema",
  request: "request",
  fold: "apply",
};
/** The kernel modules that import schema-core; the others reach it through these. */
const SCHEMA_CORE_IMPORTERS = ["apply", "request", "schema", "time", "values", "write"];

/** Node built-ins that carry a transport; the kernel must not depend on any transport (§11). */
const TRANSPORT_MODULES = ["http", "https", "http2", "net", "tls", "dgram"];

const alt = (names) => names.map((n) => n.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")).join("|");

const packageRule = (name, pkg, allowed, from) => ({
  name,
  comment: `${pkg} may only import workspace packages: ${allowed.join(", ") || "(none)"}`,
  severity: "error",
  from,
  to: {
    path: `^packages/(?!(?:${alt([pkg, ...allowed])})/)`,
    // Test-only packages are covered by the "test-only-package" rule instead.
    pathNot: `^packages/(?:${alt(TEST_ONLY_PACKAGES)})/`,
  },
});

const packageRules = Object.entries(PACKAGE_DEPS).flatMap(([pkg, allowed]) => {
  const tests = TEST_DEPS[pkg];
  if (tests === undefined) {
    return [packageRule(`package-${pkg}`, pkg, allowed, { path: `^packages/${pkg}/` })];
  }
  return [
    packageRule(`package-${pkg}`, pkg, allowed, { path: `^packages/${pkg}/`, pathNot: TEST_FILE }),
    packageRule(`package-${pkg}-tests`, pkg, [...allowed, ...tests], {
      path: `^packages/${pkg}/.*${TEST_FILE}`,
    }),
  ];
});

const kernelModuleRules = Object.entries(KERNEL_MODULE_DEPS).map(([mod, allowed]) => ({
  name: `kernel-module-${mod}`,
  comment: `kernel/${mod} may only import kernel modules: ${allowed.join(", ") || "(none)"}`,
  severity: "error",
  from: { path: `^packages/kernel/src/${mod}/` },
  to: {
    path: "^packages/kernel/src/[^/]+/",
    pathNot: `^packages/kernel/src/(?:${alt([mod, ...allowed])})/`,
  },
}));

const schemaCoreModuleRules = Object.entries(SCHEMA_CORE_MODULE_DEPS).map(([mod, allowed]) => ({
  name: `schema-core-module-${mod}`,
  comment: `schema-core/${mod} may only import schema-core parts: ${[...allowed, "fold"].join(", ")}`,
  severity: "error",
  from: { path: `^packages/schema-core/src/${mod}/` },
  to: {
    path: "^packages/schema-core/src/",
    pathNot: [
      `^packages/schema-core/src/(?:${alt([mod, ...allowed])})/`,
      "^packages/schema-core/src/fold\\.ts$",
    ],
  },
}));

/** The parts of schema-core a kernel module may import: those its §4 rules let it reach. */
const schemaCorePartsOf = (mod) =>
  Object.entries(SCHEMA_CORE_OWNER)
    .filter(([, owner]) => owner === mod || KERNEL_MODULE_DEPS[mod].includes(owner))
    .map(([part]) => part);
const schemaCorePartPath = (part) =>
  part === "fold"
    ? "^packages/schema-core/src/fold\\.ts$"
    : `^packages/schema-core/src/${part}/index\\.ts$`;

const kernelSchemaCoreRules = Object.keys(KERNEL_MODULE_DEPS).map((mod) => {
  const parts = SCHEMA_CORE_IMPORTERS.includes(mod) ? schemaCorePartsOf(mod) : [];
  return {
    name: `kernel-module-${mod}-schema-core`,
    comment: `kernel/${mod} may only import schema-core's parts (by their entries): ${parts.join(", ") || "(none)"}`,
    severity: "error",
    from: { path: `^packages/kernel/src/${mod}/` },
    to: {
      path: "^packages/schema-core/",
      ...(parts.length > 0 ? { pathNot: parts.map(schemaCorePartPath) } : {}),
    },
  };
});

module.exports = {
  forbidden: [
    ...packageRules,
    ...kernelModuleRules,
    ...schemaCoreModuleRules,
    ...kernelSchemaCoreRules,
    {
      name: "test-only-package",
      comment: `Only test files may import ${TEST_ONLY_PACKAGES.join(", ")} (§11 «The test matrix»)`,
      severity: "error",
      from: {
        path: "^packages/",
        pathNot: [`^packages/(?:${alt(TEST_ONLY_PACKAGES)})/`, TEST_FILE],
      },
      to: { path: `^packages/(?:${alt(TEST_ONLY_PACKAGES)})/` },
    },
    {
      name: "fixture-only-in-tests",
      comment: "A fixture (*.fixture.ts) serves tests: only test files and fixtures may import it",
      severity: "error",
      from: { path: "^packages/", pathNot: [TEST_FILE] },
      to: { path: "\\.fixture\\.ts$" },
    },
    {
      name: "kernel-unknown-module",
      comment:
        "Every directory under kernel/src must be a module listed in §4, so that the module rules cover it",
      severity: "error",
      from: { path: "^packages/kernel/src/" },
      to: {
        path: "^packages/kernel/src/[^/]+/",
        pathNot: `^packages/kernel/src/(?:${alt(Object.keys(KERNEL_MODULE_DEPS))})/`,
      },
    },
    {
      name: "kernel-module-no-root",
      comment:
        "Files in a kernel module must not import files at the kernel/src root (including the package entry, by path or by package name): a root file could forward to any module and bypass the module rules",
      severity: "error",
      from: { path: "^packages/kernel/src/[^/]+/" },
      to: { path: "^packages/kernel/src/[^/]+$" },
    },
    {
      name: "schema-core-unknown-module",
      comment:
        "Every directory under schema-core/src must be a part listed with its kernel module, so that the module rules cover it",
      severity: "error",
      from: { path: "^packages/schema-core/src/" },
      to: {
        path: "^packages/schema-core/src/[^/]+/",
        pathNot: `^packages/schema-core/src/(?:${alt(Object.keys(SCHEMA_CORE_MODULE_DEPS))})/`,
      },
    },
    {
      name: "schema-core-module-no-root",
      comment:
        "Files in a schema-core part must not import files at the schema-core/src root other than fold.ts: the package entry forwards to every part",
      severity: "error",
      from: { path: "^packages/schema-core/src/[^/]+/" },
      to: {
        path: "^packages/schema-core/src/[^/]+$",
        pathNot: "^packages/schema-core/src/fold\\.ts$",
      },
    },
    {
      name: "schema-core-fold-leaf",
      comment: "schema-core's fold.ts (apply's folding of names) imports nothing of the package",
      severity: "error",
      from: { path: "^packages/schema-core/src/fold\\.ts$" },
      to: { path: "^packages/schema-core/" },
    },
    {
      name: "kernel-no-transport",
      comment: "The kernel does not depend on any transport (§11)",
      severity: "error",
      from: { path: "^packages/kernel/" },
      to: { dependencyTypes: ["core"], path: `^(?:node:)?(?:${alt(TRANSPORT_MODULES)})$` },
    },
    {
      name: "no-undeclared-dependency",
      comment: "Imports of packages must be declared in the importing package's package.json",
      severity: "error",
      from: { path: "^packages/" },
      to: { dependencyTypes: ["npm-no-pkg", "npm-unknown"] },
    },
    {
      name: "no-unresolvable",
      severity: "error",
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: { path: "(^|/)dist/" },
    tsPreCompilationDeps: true,
    combinedDependencies: false,
    enhancedResolveOptions: {
      // Resolve workspace packages to their sources so the rules see real package paths.
      conditionNames: ["source", "import", "default"],
      exportsFields: ["exports"],
      mainFields: ["module", "main", "types"],
      extensions: [".ts", ".tsx", ".js"],
    },
  },
};
