// Source shared by packages that cannot depend on each other: `shared/contract-values/` holds how
// units, dimensions, decimals and date-time text are written, as the kernel accepts them. The fixed
// group has them (contract-core, schema-core), and so does connector-core, which is released on a
// line of its own and so depends on no package of the workspace (RELEASING.md). The directory is not
// a package and is never published: each package below builds a copy of the files it needs, in its
// own `src/shared/`, so that every one of them has one definition, word for word.
//
// Usage:
//   node scripts/shared-sources.ts           check the copies and, once built, what they build to
//   node scripts/shared-sources.ts --write   write the copies from `shared/contract-values/`
//
// The check: each package's `src/shared/` holds exactly its files, each the shared file under a
// line saying where it comes from; the files a copy imports are copied too; and where the packages
// are built, each file's `dist/shared/` output (`.js`, `.d.ts`) is the same byte for byte in every
// package that has it, so that the built copies come from the same file.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SHARED_DIR = "shared/contract-values";

/** Package directory → the shared files it builds in, under `src/shared/`. */
export const CONSUMERS: Readonly<Record<string, readonly string[]>> = {
  // The unit vocabulary, and the event format's instants and dates.
  "packages/contract-core": ["dates.ts", "unit.ts", "units-currency.ts", "units.ts"],
  // Decimals and their conversion between units, zones, and date-time text.
  "packages/schema-core": [
    "convert-value.ts",
    "dates.ts",
    "decimal.ts",
    "times.ts",
    "unit.ts",
    "zone.ts",
  ],
  // A linked table's values, written as the kernel writes them.
  "packages/connector-core": [
    "convert-value.ts",
    "dates.ts",
    "decimal.ts",
    "times.ts",
    "unit.ts",
    "units-currency.ts",
    "units.ts",
    "zone.ts",
  ],
};

/** The line a copy starts with. */
export const header = (file: string): string =>
  `// Built from ${SHARED_DIR}/${file} by scripts/shared-sources.ts: edit that file, not this copy.\n`;

/** The copy of a shared file's text. */
export const copyOf = (file: string, source: string): string => header(file) + source;

/** The files a source imports from its own directory (`./x.ts`), type imports too. */
export function localImports(source: string): string[] {
  return [...source.matchAll(/\bfrom "\.\/([^"/]+\.ts)"/g)].map((m) => m[1] as string);
}

const sourceText = (root: string, file: string): string =>
  readFileSync(join(root, SHARED_DIR, file), "utf8");

/** Writes every package's copies; returns the paths written. */
export function writeCopies(root: string): string[] {
  const out: string[] = [];
  for (const [pkg, files] of Object.entries(CONSUMERS)) {
    const dir = join(root, pkg, "src", "shared");
    mkdirSync(dir, { recursive: true });
    for (const file of files) {
      writeFileSync(join(dir, file), copyOf(file, sourceText(root, file)));
      out.push(join(pkg, "src", "shared", file));
    }
  }
  return out;
}

/** What does not hold of the copies in the repository at `root`, and of their built output. */
export function checkCopies(root: string): string[] {
  const problems: string[] = [];
  const shared = readdirSync(join(root, SHARED_DIR)).filter((f) => f.endsWith(".ts"));
  const used = new Set(Object.values(CONSUMERS).flat());
  for (const f of shared)
    if (!used.has(f)) problems.push(`${SHARED_DIR}/${f}: built into no package`);
  for (const [pkg, files] of Object.entries(CONSUMERS)) {
    const dir = join(root, pkg, "src", "shared");
    const present = existsSync(dir) ? readdirSync(dir) : [];
    for (const f of present) {
      if (!files.includes(f)) problems.push(`${pkg}/src/shared/${f}: not one of its shared files`);
    }
    for (const file of files) {
      const where = `${pkg}/src/shared/${file}`;
      if (!shared.includes(file)) {
        problems.push(`${where}: no ${SHARED_DIR}/${file}`);
        continue;
      }
      const source = sourceText(root, file);
      for (const dep of localImports(source)) {
        if (!files.includes(dep)) problems.push(`${where}: imports ./${dep}, which is not copied`);
      }
      if (!present.includes(file)) {
        problems.push(`${where}: missing (node scripts/shared-sources.ts --write)`);
      } else if (readFileSync(join(dir, file), "utf8") !== copyOf(file, source)) {
        problems.push(
          `${where}: differs from ${SHARED_DIR}/${file} (node scripts/shared-sources.ts --write)`,
        );
      }
    }
  }
  // The built copies, where every package that has the file is built.
  for (const file of used) {
    const base = file.replace(/\.ts$/, "");
    for (const ext of [".js", ".d.ts"]) {
      const built = Object.entries(CONSUMERS)
        .filter(([, files]) => files.includes(file))
        .map(([pkg]) => join(pkg, "dist", "shared", base + ext));
      if (!built.every((p) => existsSync(join(root, p)))) continue;
      const [first, ...rest] = built.map((p) => readFileSync(join(root, p)));
      rest.forEach((b, i) => {
        if (first !== undefined && !b.equals(first)) {
          problems.push(`${built[i + 1]}: built differently from ${built[0]}`);
        }
      });
    }
  }
  return problems;
}

if (import.meta.main) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  if (process.argv.includes("--write")) {
    for (const p of writeCopies(root)) console.log(`wrote ${p}`);
  } else {
    const problems = checkCopies(root);
    if (problems.length > 0) {
      for (const p of problems) console.error(p);
      process.exit(1);
    }
    const n = Object.values(CONSUMERS).flat().length;
    console.log(`Shared sources OK: ${n} copies in ${Object.keys(CONSUMERS).length} packages.`);
  }
}
