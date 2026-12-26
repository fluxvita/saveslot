// The check of how the product's name is written (./check-product-name.ts).

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkProductName,
  DEBT,
  exitCode,
  kindOf,
  lowercaseLines,
  productNameOffsets,
} from "./check-product-name.ts";

const named = (text: string, valueAfter = false): boolean =>
  productNameOffsets(text, valueAfter).length > 0;

describe("product name", () => {
  it("finds the name the product goes by", () => {
    for (const text of [
      "saveslot keeps the history.",
      "the saveslot service is not running",
      "an export, loaded into an empty saveslot",
      "this saveslot's version",
      "用 saveslot 记下来",
      "Run saveslot by its installed path",
      "the local saveslot service)",
      "the saveslot server is busy",
      "a skill of saveslot reads the file",
      "\\nsaveslot is stopping",
      '"兼容 saveslot""saveslot 的 MCP 客户端"',
      "saveslot 0.5 on `^0.2.0`",
    ]) {
      expect(named(text), text).toBe(true);
    }
  });

  it("leaves what is typed or matched: the command, a package, a path, a scope, an entry", () => {
    for (const text of [
      "saveslot",
      "saveslot.",
      "run saveslot start, then saveslot status",
      "saveslot slot create <name>",
      "saveslot server init --user <name>",
      "withdraw it (saveslot server tenant delete --cancel <deletion>)",
      "to delete the slot: saveslot slot delete <slot>",
      "saveslot deletion list --json",
      "then run saveslot migrate",
      "it can be cancelled (see saveslot pending).",
      "saveslot service install",
      "saveslot skill takes --path alone",
      "run saveslot server alone for its usage",
      "usage: saveslot <command> [options]",
      "See saveslot --help.",
      "saveslot delete --source s_1",
      "@fluxvita/saveslot",
      "saveslot-cli",
      "~/.saveslot/run/saveslot.log",
      "saveslot.read",
      "https://saveslot.ai",
      "saveslot://x",
      "saveslot@0.5.0",
      "SAVESLOT_HOME and saveslot_now()",
      "npx saveslot setup",
      "npm install -g saveslot",
      "its look-up (mcp get saveslot)",
      "an entry named saveslot",
      'the entry "saveslot"',
      'with or without the prefix \\"saveslot.\\"',
      "the ## saveslot section",
      "`saveslot start`",
    ]) {
      expect(named(text), text).toBe(false);
    }
    expect(named("note: saveslot ", true)).toBe(false);
    expect(named("its scope: saveslot.", true)).toBe(false);
  });

  it("reads Markdown's prose only", () => {
    const text = [
      "# saveslot · Time",
      "Run `saveslot start`; see [saveslot's guide](../saveslot/README.md).",
      "```sh",
      "saveslot is in a fence",
      "```",
      "<img alt=saveslot src=x> https://example.com/saveslot is a link",
      "SaveSlot, and saveslot again",
    ].join("\n");
    expect(lowercaseLines(text, "markdown")).toEqual([1, 2, 7]);
    const skill = [
      "---",
      "name: saveslot",
      "description: >-",
      "  The user's saveslot",
      "---",
      "saveslot is here",
    ];
    expect(lowercaseLines(skill.join("\n"), "markdown")).toEqual([4, 6]);
  });

  it("reads code's string literals and JSX text, not comments, imports or log lines", () => {
    const text = [
      'import { x } from "@fluxvita/saveslot";',
      "// saveslot in a comment",
      'const a = "the saveslot service";',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a source's text, not a template
      "const b = `saveslot ${cmd} and saveslot ${x} is here`;",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a source's text, not a template
      "console.error(`saveslot tenant pool: ${x}`);",
      "const c = <p>Open saveslot</p>;",
      'const d = ["mcp", "get", "saveslot"];',
    ].join("\n");
    expect(lowercaseLines(text, "code", "x.tsx")).toEqual([3, 6]);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a source's text, not a template
    expect(lowercaseLines("const b = `saveslot ${cmd}: saveslot is ${x}`;", "code")).toEqual([1]);
  });

  it("reads a manifest's description", () => {
    expect(
      lowercaseLines(
        '{\n  "name": "@fluxvita/saveslot-cli",\n  "description": "The saveslot CLI."\n}',
        "manifest",
      ),
    ).toEqual([3]);
  });

  it("checks the documents, the packages' sources and manifests; not tests, process records, evals or changelogs", () => {
    expect(kindOf("docs/guide/01-what-is-saveslot.md")).toBe("markdown");
    expect(kindOf("README.md")).toBe("markdown");
    expect(kindOf("packages/cli/src/texts.ts")).toBe("code");
    expect(kindOf("packages/web/src/App.tsx")).toBe("code");
    expect(kindOf("packages/cli/package.json")).toBe("manifest");
    expect(kindOf("packages/cli/src/texts.test.ts")).toBeUndefined();
    expect(kindOf("packages/daemon/src/contract-suite.fixture.ts")).toBeUndefined();
    expect(kindOf("docs/zh-CN/process/decisions/x.md")).toBeUndefined();
    expect(kindOf("evals/cases/x.md")).toBeUndefined();
    expect(kindOf("packages/cli/CHANGELOG.md")).toBeUndefined();
  });

  it("passes on the repository: no file has more lowercase lines than its count", () => {
    const root = join(import.meta.dirname, "..");
    expect(checkProductName(root).hits).toEqual([]);
  });

  it("reports a count left higher than a file's lines without failing", () => {
    const root = join(import.meta.dirname, "..");
    const result = checkProductName(root, { ...DEBT, "README.md": 3 });
    expect(result.hits).toEqual([]);
    expect(result.paidDown).toContain("README.md: 3 → 0");
    expect(exitCode(result)).toBe(0);
    expect(exitCode({ hits: ["README.md:1"] })).toBe(1);
  });
});
