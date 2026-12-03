// The check of how the company name is written (./check-company-name.ts).

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkCompanyName, misnamedLines } from "./check-company-name.ts";

describe("company name", () => {
  it("finds the lines that write the name another way, and no others", () => {
    const flux = "Flux";
    const text = [
      `Copyright 2026 ${flux}Vita Corporation`,
      `Copyright 2026 ${flux}vita Corporation`,
      `made by ${flux.toUpperCase()}VITA CORP.`,
      `${flux}vita Plugins, the organization on another platform`,
      `${flux}Vita Corporation and ${flux}vita  Corp on one line`,
    ].join("\n");
    expect(misnamedLines(text)).toEqual([2, 3, 5]);
  });

  it("passes on the repository", () => {
    expect(checkCompanyName(join(import.meta.dirname, "..")).hits).toEqual([]);
  });
});
