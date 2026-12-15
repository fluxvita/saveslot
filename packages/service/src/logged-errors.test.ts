// The error names the service log may carry (./logged-errors.ts): every error class of saveslot's
// own packages is on the list, read from their sources; any other name, a provider's own included,
// is logged as `other`.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LinkedResolutionMalformed } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import { contractError, internalError } from "./contract-error.ts";
import { loggedName, OWN_ERROR_CLASSES } from "./logged-errors.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PACKAGES = [
  "kernel",
  "service",
  "schema-core",
  "contract-core",
  "store-pglite",
  "store-postgres",
];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "node_modules" ? [] : sources(p);
    return /\.ts$/.test(n) && !/\.(test|fixture)\.ts$/.test(n) ? [p] : [];
  });
}

describe("the error names the service log may carry", () => {
  // What is compared is an error's `name`, as `loggedName` does: a class's name, and every name a
  // source sets (`name = "…"` on a class, `this.name = "…"`). Its blind spot: a name made at run
  // time (from a variable) is not seen here, and is logged as `other`.
  it("every error class and every error name set in saveslot's own packages is on the list", () => {
    const found = new Set<string>();
    for (const pkg of PACKAGES)
      for (const f of sources(join(ROOT, pkg, "src"))) {
        const text = readFileSync(f, "utf8");
        for (const m of text.matchAll(
          /^\s*(?:export\s+)?(?:abstract\s+)?class ([A-Za-z]+)(?:<[^>]*>)? extends ([A-Za-z]*Error)\b/gm,
        ))
          found.add(m[1] as string);
        for (const m of text.matchAll(
          /(?:^\s*(?:override\s+)?(?:readonly\s+)?name\s*=|this\.name\s*=)\s*"([A-Za-z]+)"/gm,
        ))
          found.add(m[1] as string);
      }
    expect(found.size).toBeGreaterThan(20);
    expect({ missing: [...found].filter((n) => !OWN_ERROR_CLASSES.has(n)).sort() }).toEqual({
      missing: [],
    });
  });

  it("a name not on it is logged as other: a provider's error names nothing", () => {
    class Odd extends Error {
      override name = "PROVIDER-SECRET-NAME";
    }
    const lines: Record<string, string>[] = [];
    internalError(new Error("x", { cause: new Odd("PROVIDER-SECRET-TEXT") }), (_, f) =>
      lines.push({ ...f }),
    );
    internalError(new Odd("PROVIDER-SECRET-TEXT"), (_, f) => lines.push({ ...f }));
    expect(lines.map((l) => [l["error"], l["cause"]])).toEqual([
      ["Error", "other"],
      ["other", undefined],
    ]);
    expect(JSON.stringify(lines)).not.toContain("PROVIDER-SECRET");
    expect(loggedName(new TypeError("t"))).toBe("TypeError");
  });

  it("a provider's throw reaches the caller as internal, with nothing of the provider in it", () => {
    const lines: Record<string, string>[] = [];
    const e = contractError(new LinkedResolutionMalformed("provider_error"), (_, f) =>
      lines.push({ ...f }),
    );
    expect(e.code).toBe("internal");
    expect(Object.keys(e.detail)).toEqual(["incident"]);
    expect(lines[0]).toMatchObject({ linked_problem: "provider_error" });
  });
});
