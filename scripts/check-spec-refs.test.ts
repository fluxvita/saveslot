// The check of the code's references to the specification (./check-spec-refs.ts): what names a
// file, what counts as a title, and that a reference with no such title is reported.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkSpecRefs, filesNamed, refsIn, titlesIn } from "./check-spec-refs.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "saveslot-spec-refs-"));
  dirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

const SPEC = {
  "docs/spec/02-architecture.md": "# Architecture\n\n## 5. Service layer\n\n| Handle | Signed |\n",
  "docs/spec/07-scope-v1.md": "# Scope\n\n## 2. What to leave out\n",
  "docs/spec/03-data-model/05-time.md":
    "# Time\n\n### State machine: reads never stop\n\n#### Version mark `ver`\n\n- **Stop point**: one place.\n- **① Fallback record**\n\n```\n## Not a title\n```\n",
  "docs/spec/03-data-model/07-schema-evolution.md":
    "## Kinds of change and how to migrate\n\n#### Reference field (`ref`)\n",
};
const FILES = Object.keys(SPEC);
/** The Chinese edition of one of the files: its titles are no titles a reference may give. */
const ZH = { "docs/zh-CN/spec/03-data-model/05-time.md": "# 时间\n\n- **挡点**：一处。\n" };

describe("spec references", () => {
  it("takes headings, bold items and table row names as titles, in their short forms too", () => {
    const t = titlesIn(SPEC["docs/spec/03-data-model/05-time.md"]);
    expect([...t].sort()).toEqual(
      [
        "Time",
        "State machine: reads never stop",
        "State machine",
        "Version mark ver",
        "Version mark",
        "Stop point",
        "Fallback record",
      ].sort(),
    );
    expect(titlesIn(SPEC["docs/spec/02-architecture.md"]).has("Handle")).toBe(true);
    expect(titlesIn(SPEC["docs/spec/02-architecture.md"]).has("Service layer")).toBe(true);
    expect(
      titlesIn(SPEC["docs/spec/03-data-model/07-schema-evolution.md"]).has("Reference field"),
    ).toBe(true);
  });

  it("names files by number, by name with or without the number, and by the directory", () => {
    expect(filesNamed("07", FILES)).toEqual([
      "docs/spec/07-scope-v1.md",
      "docs/spec/03-data-model/07-schema-evolution.md",
    ]);
    expect(filesNamed("05-time.md", FILES)).toEqual(["docs/spec/03-data-model/05-time.md"]);
    expect(filesNamed("schema-evolution", FILES)).toEqual([
      "docs/spec/03-data-model/07-schema-evolution.md",
    ]);
    expect(filesNamed("data-model", FILES)).toHaveLength(2);
    expect(filesNamed("write-pipeline", FILES)).toEqual([]);
  });

  it("gives a reference the last file named before it, on its line or earlier in its comment", () => {
    const refs = refsIn(
      [
        "// The points (05-time «Stop point», «State machine»; 02-architecture §5",
        "// «Handle»), with K12 and §11 between: «Service layer».",
        "const a = 1; // «Stop point»",
        'it("a title (07 «Kinds of change and how to migrate»)", () => {});',
      ].join("\n"),
      FILES,
    );
    expect(refs.map((r) => [r.ref, r.named.map((f) => f.split("/").at(-1))])).toEqual([
      ["Stop point", ["05-time.md"]],
      ["State machine", ["05-time.md"]],
      ["Handle", ["02-architecture.md"]],
      ["Service layer", ["02-architecture.md"]],
      ["Stop point", []],
      ["Kinds of change and how to migrate", ["07-scope-v1.md", "07-schema-evolution.md"]],
    ]);
  });

  it("passes references that name a title of the named file, `A · B` by both", () => {
    const root = tree({
      ...SPEC,
      "packages/a/src/x.ts":
        "// 05-time «Stop point», «State machine · Stop point»; 07 «Kinds of change and how to migrate».\nexport const a = 1; // «Handle» of any file\n",
      "packages/a/src/golden/y.ts": "// 05-time «Nothing»\n",
      "packages/a/node_modules/z.ts": "// 05-time «Nothing»\n",
    });
    expect(checkSpecRefs(root)).toEqual({ problems: [], refs: 4, files: 1 });
  });

  it("reports a title the named file does not have, one no file has, and a shortened one", () => {
    const root = tree({
      ...SPEC,
      "packages/a/src/x.ts": "// 05-time «Handle»\n// «Nowhere»\n",
      "scripts/y.ts": "// 07 «Kinds of change»\n",
    });
    expect(
      checkSpecRefs(root).problems.map((p) => `${p.file}:${p.line} ${p.ref}: ${p.reason}`),
    ).toEqual([
      "packages/a/src/x.ts:1 Handle: no heading or bold item «Handle» in docs/spec/03-data-model/05-time.md",
      "packages/a/src/x.ts:2 Nowhere: no heading or bold item «Nowhere» in docs/spec/03-data-model/05-time.md",
      "scripts/y.ts:1 Kinds of change: no heading or bold item «Kinds of change» in docs/spec/03-data-model/07-schema-evolution.md or docs/spec/07-scope-v1.md",
    ]);
  });

  it("reports a title only the Chinese edition has, alone and in `A · B`", () => {
    const root = tree({
      ...SPEC,
      ...ZH,
      "packages/a/src/x.ts": "// 05-time «挡点»\n// 05-time «State machine · 挡点»\n",
    });
    expect(checkSpecRefs(root).problems.map((p) => `${p.line} ${p.reason}`)).toEqual([
      "1 no heading or bold item «挡点» in docs/spec/03-data-model/05-time.md",
      "2 no heading or bold item «State machine · 挡点» in docs/spec/03-data-model/05-time.md",
    ]);
  });

  it("takes a whole name for that file alone, and a name cut short only when one file starts with it", () => {
    const files = [
      ...FILES,
      "docs/spec/04-contract.md",
      "docs/spec/04-contract-types.md",
      "docs/spec/03-data-model/02-integrity-and-records.md",
    ];
    expect(filesNamed("04-contract", files)).toEqual(["docs/spec/04-contract.md"]);
    expect(filesNamed("contract", files)).toEqual(["docs/spec/04-contract.md"]);
    expect(filesNamed("04-contract-types.md", files)).toEqual(["docs/spec/04-contract-types.md"]);
    expect(filesNamed("02-integrity", files)).toEqual([
      "docs/spec/03-data-model/02-integrity-and-records.md",
    ]);
    // Two files start with it: it names neither.
    expect(filesNamed("07-sc", files)).toEqual([]);
    expect(filesNamed("07-s", files)).toEqual([]);

    const root = tree({
      ...SPEC,
      "docs/spec/04-contract.md": "# Contract\n\n- **Encoding of values**: one place.\n",
      "docs/spec/04-contract-types.md": "# Types\n\n| Overview | Rows |\n",
      "packages/a/src/x.ts":
        "// 04-contract «Encoding of values»; 04-contract-types «Overview».\n// 04-contract «Overview»\n",
    });
    expect(checkSpecRefs(root).problems.map((p) => `${p.line} ${p.reason}`)).toEqual([
      "2 no heading or bold item «Overview» in docs/spec/04-contract.md",
    ]);
  });

  it("reports a name that starts with a file's number and is no file, and looks in no other file", () => {
    const root = tree({
      ...SPEC,
      "packages/a/src/x.ts": [
        "// 05-time «Stop point»; 05-tiem «Stop point», and «State machine» after it.",
        "// 99 §2 «Stop point»",
        "const a = 1; // Until 11-05 nothing changes; 24 of them: «Stop point».",
      ].join("\n"),
    });
    expect(checkSpecRefs(root).problems.map((p) => `${p.line} ${p.reason}`)).toEqual([
      "1 «Stop point» is said to be in 05-tiem, which is no file of the specification",
      "1 «State machine» is said to be in 05-tiem, which is no file of the specification",
      "2 «Stop point» is said to be in 99, which is no file of the specification",
    ]);
  });

  it("passes on the repository", () => {
    expect(checkSpecRefs(join(import.meta.dirname, "..")).problems).toEqual([]);
  });
});
