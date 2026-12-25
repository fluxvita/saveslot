// The types from the contract and the Spec that the components' properties and the root entry's
// functions take are exported from the root entry (README.md): with pnpm, a host that does not depend
// on those packages itself cannot import them from there. A signature is an exported function's head, up to
// its body, or an exported interface, type or constant.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));
const read = (file: string) => readFileSync(join(SRC, file), "utf8");

/** The root entry's re-exports from its own modules: each module, and the names taken from it. */
const reexports = [...read("index.ts").matchAll(/^export \{([^}]*)\} from "\.\/([^"]+)";$/gm)].map(
  (m) => ({
    file: m[2] as string,
    names: (m[1] as string)
      .split(",")
      .map((n) => n.trim().replace(/^type\s+/, ""))
      .filter(Boolean),
  }),
);

it("every dependency type in an exported signature is exported from the root entry", () => {
  expect(reexports.map((r) => r.file)).toContain("artifact-view.tsx");
  const wanted = new Set<string>();
  for (const { file, names } of reexports) {
    const text = read(file);
    const imported = [
      ...text.matchAll(
        /^import type \{([^}]*)\} from "@fluxvita\/saveslot-(?:contract|artifact)";$/gm,
      ),
    ].flatMap((m) =>
      (m[1] as string)
        .split(",")
        .map(
          (n) =>
            n
              .trim()
              .split(/\s+as\s+/)
              .pop() as string,
        )
        .filter(Boolean),
    );
    // A function's head ends at the line that closes its parameters and opens its body; an
    // interface's at its closing brace; a type's or a constant's at its semicolon.
    const heads = [
      ...text.matchAll(
        /^export (?:function (\w+)[\s\S]*?\)[^()\n]*\{$|interface (\w+)[\s\S]*?^\}$|(?:type|const) (\w+)[\s\S]*?;$)/gm,
      ),
    ]
      .filter((m) => names.includes((m[1] ?? m[2] ?? m[3]) as string))
      .map((m) => m[0]);
    for (const n of imported)
      if (heads.some((h) => new RegExp(`\\b${n}\\b`).test(h))) wanted.add(n);
  }
  const exported = new Set(
    [
      ...read("index.ts").matchAll(
        /^export type \{([^}]*)\} from "@fluxvita\/saveslot-(?:contract|artifact)";$/gm,
      ),
    ].flatMap((m) =>
      (m[1] as string)
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean),
    ),
  );
  expect(wanted.size).toBeGreaterThanOrEqual(4);
  expect([...wanted].filter((n) => !exported.has(n)).sort()).toEqual([]);
  expect([...exported].filter((n) => !wanted.has(n)).sort()).toEqual([]);
});
