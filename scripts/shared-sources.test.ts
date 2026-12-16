import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CONSUMERS, checkCopies, copyOf, header, localImports } from "./shared-sources.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

describe("shared sources", () => {
  it("reads the files a source imports from its own directory, type imports too", () => {
    const src = `import type { Unit } from "./unit.ts";\nimport { a } from "../x.ts";\nexport * from "./zone.ts";\n`;
    expect(localImports(src)).toEqual(["unit.ts", "zone.ts"]);
  });

  it("writes a copy as the shared file under a line saying where it comes from", () => {
    expect(copyOf("dates.ts", "x\n")).toBe(`${header("dates.ts")}x\n`);
    expect(header("dates.ts")).toContain("shared/contract-values/dates.ts");
  });

  it("builds connector-core's values from the files the fixed group builds", () => {
    const connector = CONSUMERS["packages/connector-core"] ?? [];
    const group = new Set([
      ...(CONSUMERS["packages/contract-core"] ?? []),
      ...(CONSUMERS["packages/schema-core"] ?? []),
    ]);
    expect(connector.length).toBeGreaterThan(0);
    for (const f of connector) expect(group.has(f)).toBe(true);
  });

  it("has no problem in this repository", () => {
    expect(checkCopies(root)).toEqual([]);
  });

  it("uses fileURLToPath and import.meta.main instead of URL.pathname or argv[1] file URLs", () => {
    const URL_PATHNAME = /import\.meta\.url\s*\)\s*\.pathname\b/;
    const FILE_ARGV = /file:\/\/\$\{\s*process\.argv\[1\]\s*\}/;
    const files = execFileSync("git", ["ls-files", "-z", "*.ts"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\0")
      .filter(Boolean);
    expect(files.length).toBeGreaterThan(0);

    const offenders: string[] = [];
    for (const file of files) {
      const lines = readFileSync(join(root, file), "utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? "";
        if (URL_PATHNAME.test(line) || FILE_ARGV.test(line)) {
          offenders.push(`${file}:${i + 1}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
