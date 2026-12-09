import { describe, expect, it } from "vitest";
import { CONSUMERS, checkCopies, copyOf, header, localImports } from "./shared-sources.ts";

const root = new URL("..", import.meta.url).pathname;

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
});
