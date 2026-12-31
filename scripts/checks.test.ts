// Tests for the repository check scripts: each check must fail on the inputs it exists to catch.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  type Changed,
  changedSince,
  changesetFileProblems,
  changesetProblem,
  changesetsAdded,
  changesetsIn,
  noChangesetReason,
  packagesIn,
  publishedIn,
  titleType,
} from "./check-changesets.ts";
import { checkClaims, claimRows, testCases } from "./check-claims.ts";
import {
  commitsIn,
  dcoProblem,
  ownCommits,
  stopGpg,
  WEB_FLOW_KEYS,
  webFlowSigned,
} from "./check-dco.ts";
import { checkDocLinks, headingAnchors, slugify } from "./check-doc-links.ts";
import {
  decodeTerms,
  formatHit,
  scan,
  termMatcher,
  trackedFiles,
} from "./check-forbidden-terms.ts";
import { checkJsonExamples, parseError } from "./check-json-examples.ts";
import { titleProblem } from "./check-mr-title.ts";
import {
  checkTranslations,
  IN_LINE_COMMITS,
  lastChange,
  missingEnglish,
  NOT_YET,
  switchLine,
  switchOf,
  ZH_LINKS_KEPT,
  zhLinksWithEnglish,
} from "./check-translations.ts";
import { ciEnv } from "./ci-env.ts";
import { listMarkdownFiles } from "./markdown.ts";

const REPO = resolve(import.meta.dirname, "..");
const dirs: string[] = [];

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "saveslot-checks-"));
  dirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("doc links", () => {
  it("slugs headings the way GitHub does, including CJK text", () => {
    expect(slugify("8. 存储抽象")).toBe("8-存储抽象");
    expect(slugify("`ops` 的调用上下文")).toBe("ops-的调用上下文");
    expect([...headingAnchors("# A\n## A\n```\n# not a heading\n```\n")]).toEqual(["a", "a-1"]);
  });

  it("reports missing files and missing anchors, and ignores code and external links", () => {
    const root = tree({
      "a.md": [
        "[ok](b.md) [ok anchor](b.md#2-存储格式-v1) [self](#top)",
        "[missing](nope.md) [bad anchor](b.md#no-such) [outside](../x.md)",
        "`[in code](nope2.md)` [ext](https://example.com/nope.md)",
        "```",
        "[in fence](nope3.md)",
        "```",
        "# Top",
      ].join("\n"),
      "b.md": "## 2. 存储格式 v1\n",
    });
    const problems = checkDocLinks(root).map((p) => `${p.line}:${p.target}:${p.reason}`);
    expect(problems).toEqual([
      "2:nope.md:file does not exist",
      "2:b.md#no-such:no heading with this anchor",
      "2:../x.md:points outside the repository",
    ]);
  });

  it("reports every line naming an internal host, in links, prose or code, without the name", () => {
    const domains = new Set([createHash("sha256").update("internal.example").digest("hex")]);
    const root = tree({
      "a.md": [
        "[tracker](https://git.internal.example/p/-/issues/1)",
        "mirror at Ci.Internal.Example:8443, see `internal.example`",
        "fine: notinternal.example, internal.examples, example.com",
        "```",
        "git clone ssh://git@git.internal.example/p.git",
        "```",
      ].join("\n"),
    });
    const problems = checkDocLinks(root, ["a.md"], domains).map(
      (p) => `${p.line}:${p.target}:${p.reason}`,
    );
    expect(problems).toEqual([
      "1:(not shown):names an internal host",
      "2:(not shown):names an internal host",
      "5:(not shown):names an internal host",
    ]);
    expect(checkDocLinks(root, ["a.md"], new Set())).toEqual([]);
  });

  it("finds no internal host in the repository's own documents", () => {
    expect(checkDocLinks(REPO).filter((p) => p.reason === "names an internal host")).toEqual([]);
  });
});

describe("English documents", () => {
  const SRC = "English · [简体中文](../zh-CN/guide/01-what.md)";

  it("checks links within the English tree, to the Chinese tree, and English heading anchors", () => {
    const root = tree({
      "docs/zh-CN/guide/01-what.md": "# 1. 它是什么\n## 1.1 一条日志\n",
      "docs/zh-CN/guide/02-how.md": "# 2. 怎么用\n",
      "docs/zh-CN/spec/02-architecture.md": "## 格式版本、导出导入与恢复\n",
      "docs/guide/01-what.md": [
        "# 1. What it is",
        "",
        SRC,
        "## 1.1 One log per user, the `ver` of a row",
        "[self](#11-one-log-per-user-the-ver-of-a-row) [ok](#1-what-it-is) [bad](#11-一条日志)",
        "[untranslated](../zh-CN/guide/02-how.md) [zh anchor](../zh-CN/guide/01-what.md#11-一条日志)",
        "[spec](../zh-CN/spec/02-architecture.md#格式版本导出导入与恢复)",
        "[missing](02-how.md) [en spec](../spec/02-architecture.md#format-versions)",
        "```json",
        '{"ok": true}',
        "```",
        "```json",
        "{bad}",
        "```",
      ].join("\n"),
    });
    const problems = checkDocLinks(root).map((p) => `${p.file}:${p.line}:${p.target}:${p.reason}`);
    expect(problems).toEqual([
      "docs/guide/01-what.md:5:#11-一条日志:no heading with this anchor",
      "docs/guide/01-what.md:8:02-how.md:file does not exist",
      "docs/guide/01-what.md:8:../spec/02-architecture.md#format-versions:file does not exist",
    ]);
    const { problems: json, blocks } = checkJsonExamples(root);
    expect(blocks).toBe(2);
    expect(json.map((p) => `${p.file}:${p.line}`)).toEqual(["docs/guide/01-what.md:13"]);
  });

  it("requires both files of a pair to link each other near the top", () => {
    const en = "docs/spec/03-data-model/05-time.md";
    const zh = "docs/zh-CN/spec/03-data-model/05-time.md";
    expect(switchLine(en)).toBe("English · [简体中文](../../zh-CN/spec/03-data-model/05-time.md)");
    expect(switchLine(zh)).toBe("[English](../../../spec/03-data-model/05-time.md) · 简体中文");
    expect(switchOf(en, `# T\n\n${switchLine(en)}\n`)).toEqual({ line: 3, path: zh });
    expect(switchOf(zh, `# T\n\n> ${switchLine(zh)}\n`)).toEqual({ line: 3, path: en });
    expect(switchOf(en, "# T\n\nEnglish · [简体中文](%E0%A4%A.md)\n")).toBeUndefined(); // bad escape
    expect(switchOf(en, `# T\n\n${switchLine(zh)}\n`)).toBeUndefined(); // the other edition's form
    expect(switchOf(en, `${"\n".repeat(6)}${switchLine(en)}`)).toBeUndefined(); // too far down
    const sw = (f: string) => `# T\n\n${switchLine(f)}\n`;
    const root = tree({
      "docs/zh-CN/guide/01-what.md": sw("docs/zh-CN/guide/01-what.md"),
      "docs/guide/01-what.md": sw("docs/guide/01-what.md"),
      "docs/zh-CN/guide/02-how.md": "# 2\n\n没有切换行。\n",
      "docs/guide/02-how.md": "# 2\n\nNo switch.\n",
      "docs/guide/03-gone.md": sw("docs/guide/03-gone.md"),
      "docs/zh-CN/guide/04-old.md": sw("docs/zh-CN/guide/04-old.md"),
      "docs/guide/04-old.md":
        "# 4\n\n> Translated from docs/zh-CN/guide/04-old.md, updated in the same commit as this file.\n",
      "docs/zh-CN/guide/05-left.md": sw("docs/zh-CN/guide/05-left.md"),
      "docs/guide/05-left.md": `${sw("docs/guide/05-left.md")}> The Chinese edition is authoritative; where the two differ, the Chinese one holds.\n`,
      "docs/zh-CN/spec/02-architecture.md": "# 2\n\n[English](../../spec/09-other.md) · 简体中文\n",
      "docs/spec/02-architecture.md": sw("docs/spec/02-architecture.md"),
      "docs/spec/09-other.md": "# 9\n",
      "docs/zh-CN/spec/09-other.md": "# 9\n",
      "docs/README.md": "# Not one of a pair\n",
      "README.md": "# Not one of a pair\n",
    });
    expect(
      checkTranslations(root, undefined, () => undefined).problems.map(
        (p) => `${p.file}: ${p.reason}`,
      ),
    ).toEqual([
      `docs/guide/02-how.md: no "${switchLine("docs/guide/02-how.md")}" in its first 6 lines`,
      `docs/zh-CN/guide/02-how.md: no "${switchLine("docs/zh-CN/guide/02-how.md")}" in its first 6 lines`,
      "docs/guide/03-gone.md: no Chinese edition (docs/zh-CN/guide/03-gone.md)",
      `docs/guide/04-old.md: still has the old "Translated from …" head; replace it with "${switchLine("docs/guide/04-old.md")}"`,
      'docs/guide/05-left.md: still has a line of the old "Translated from …" head; remove it',
      "docs/zh-CN/spec/02-architecture.md: its language switch links docs/spec/09-other.md, expected docs/spec/02-architecture.md",
      `docs/spec/09-other.md: no "${switchLine("docs/spec/09-other.md")}" in its first 6 lines`,
      `docs/zh-CN/spec/09-other.md: no "${switchLine("docs/zh-CN/spec/09-other.md")}" in its first 6 lines`,
    ]);
  });

  it("lists the file of a pair the other one has moved past as drift, not as a problem", () => {
    const zh = "docs/zh-CN/guide/01-what.md";
    const en = "docs/guide/01-what.md";
    const head = (f: string, extra = "") => `# 1\n\n${switchLine(f)}\n${extra}`;
    const root = tree({ [zh]: head(zh), [en]: head(en) });
    const run = (at: Record<string, number>) => checkTranslations(root, undefined, (f) => at[f]);
    const zhLater = { [zh]: 2_000_000_000, [en]: 1_999_000_000 };
    const enLater = { [zh]: 1_999_000_000, [en]: 2_000_000_000 };
    expect(run(zhLater).problems).toEqual([]);
    expect(run(zhLater).drift).toEqual([
      {
        file: en,
        reason: `${zh} changed after it (2033-05-18, this file 2033-05-06); bring it in line, or add "The Chinese edition has changed since: …" under the language switch`,
      },
    ]);
    expect(run(enLater).drift).toEqual([
      {
        file: zh,
        reason: `${en} changed after it (2033-05-18, this file 2033-05-06); bring it in line, or add "英文版此后有改动：…" under the language switch`,
      },
    ]);
    expect(run({ [zh]: 2_000_000_000, [en]: 2_000_000_000 }).drift).toEqual([]); // one commit
    writeFileSync(join(root, en), head(en, "> The Chinese edition has changed since: 1.2.\n"));
    writeFileSync(join(root, zh), head(zh, "> 英文版此后有改动：1.2。\n"));
    expect(run(zhLater).drift).toEqual([]);
    expect(run(enLater).drift).toEqual([]);
    expect(checkTranslations(root, undefined, () => undefined).drift).toEqual([]); // outside git
  });

  it("requires an English file for each Chinese document, outside the directories not due yet", () => {
    const root = tree({
      "docs/zh-CN/guide/01-what.md": "# 1\n",
      "docs/zh-CN/guide/02-how.md": "# 2\n",
      "docs/zh-CN/spec/03-data-model/01-objects.md": "# 3.1\n",
      "docs/zh-CN/process/decisions/a.md": "# a\n",
      "docs/zh-CN/research/b.md": "# b\n",
      "docs/guide/01-what.md": `# 1\n\n${SRC}\n`,
    });
    expect(missingEnglish(root, listMarkdownFiles(root))).toEqual([
      { file: "docs/zh-CN/guide/02-how.md", reason: "no English edition (docs/guide/02-how.md)" },
      {
        file: "docs/zh-CN/spec/03-data-model/01-objects.md",
        reason: "no English edition (docs/spec/03-data-model/01-objects.md)",
      },
    ]);
    // Each exception says why, and when an English edition is due or that none is scheduled.
    for (const n of NOT_YET) expect(n.why.length > 0 && n.schedule.length > 0).toBe(true);
  });

  it("dates files by their last commit", () => {
    const root = tree({ "docs/zh-CN/guide/01-what.md": "# 1\n" });
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
    expect(lastChange(root, "docs/zh-CN/guide/01-what.md")).toBeUndefined(); // not a repository
    git("init", "-q");
    git("add", ".");
    git(
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      "commit",
      "-qm",
      "a",
      "--date=@1800000000",
    );
    expect(lastChange(root, "docs/zh-CN/guide/01-what.md")).toBeGreaterThan(0);
    expect(lastChange(root, "docs/guide/01-what.md")).toBeUndefined(); // never committed
  });

  it("leaves out of the dating the commits checked to keep the editions aligned, and no later one", () => {
    const root = tree({
      "docs/zh-CN/guide/01-what.md": "# 1\n\n[English](../../guide/01-what.md) · 简体中文\n",
      "docs/guide/01-what.md": "# 1\n\nEnglish · [简体中文](../zh-CN/guide/01-what.md)\n",
    });
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" });
    const commit = (m: string, at: number) =>
      execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", m],
        // Files are dated by the committer's time.
        {
          cwd: root,
          stdio: "pipe",
          env: { ...process.env, GIT_COMMITTER_DATE: `@${at}`, GIT_AUTHOR_DATE: `@${at}` },
        },
      );
    const zh = "docs/zh-CN/guide/01-what.md";
    const change = (file: string, text: string, at: number) => {
      writeFileSync(join(root, file), `${readFileSync(join(root, file), "utf8")}${text}`);
      git("add", ".");
      commit(text, at);
      return git("rev-parse", "HEAD").trim();
    };
    git("init", "-q");
    git("add", ".");
    commit("both", 1_800_000_000);
    const inLine = change(zh, "链接\n", 1_800_100_000);
    const drift = (skip: readonly string[]) =>
      checkTranslations(root, listMarkdownFiles(root), (f) => lastChange(root, f, skip)).drift;

    expect(drift([])).toHaveLength(1);
    expect(drift([inLine])).toEqual([]);
    expect(lastChange(root, zh, [inLine])).toBe(1_800_000_000);
    // A later change to either edition still counts.
    change(zh, "更多\n", 1_800_200_000);
    expect(drift([inLine]).map((d) => d.file)).toEqual(["docs/guide/01-what.md"]);
    // Brought in line: both editions in one commit.
    writeFileSync(join(root, zh), `${readFileSync(join(root, zh), "utf8")}对齐\n`);
    change("docs/guide/01-what.md", "In line.\n", 1_800_300_000);
    expect(drift([inLine])).toEqual([]);
    change("docs/guide/01-what.md", "More.\n", 1_800_400_000);
    expect(drift([inLine]).map((d) => d.file)).toEqual([zh]);
    // Each entry of the list is a full commit id with a reason.
    for (const c of IN_LINE_COMMITS) {
      expect(c.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(c.why.length).toBeGreaterThan(0);
    }
  });

  it("fails an English document that links the Chinese edition of a page that has an English one", () => {
    const root = tree({
      "docs/zh-CN/guide/README.md": "# 讲解\n",
      "docs/zh-CN/spec/06-cli.md": "# 命令行\n",
      "docs/zh-CN/process/README.md": "# 过程\n",
      "docs/guide/README.md": "# Guide\n\nEnglish · [简体中文](../zh-CN/guide/README.md)\n",
      // Its own Chinese edition passes from its language line (line 3), and only from there.
      "docs/zh-CN/guide/03-own.md": "# 3\n",
      "docs/guide/03-own.md":
        "# 3\n\nEnglish · [简体中文](../zh-CN/guide/03-own.md)\n\nSee [it](../zh-CN/guide/03-own.md#一).\n",
      "docs/spec/06-cli.md": "# CLI\n",
      "README.md": [
        "# saveslot",
        "[zh](docs/zh-CN/) is the Chinese edition; docs/zh-CN/guide/README.md, as prose.",
        "| [`docs/zh-CN/guide/`](docs/zh-CN/guide/README.md) | Guide |",
        "| [`docs/zh-CN/guide/`](docs/zh-CN/guide/) | Guide, the directory |",
        "| [`docs/zh-CN/process/`](docs/zh-CN/process/README.md) | Chinese only for now |",
        "Steps: [cli](docs/zh-CN/spec/06-cli.md#3-入门) [en](docs/spec/06-cli.md) [web](https://x.example/docs/zh-CN/spec/06-cli.md)",
        "```",
        "[in code](docs/zh-CN/spec/06-cli.md)",
        "```",
      ].join("\n"),
      "README.zh-CN.md": "[讲解](docs/zh-CN/guide/README.md)\n",
      "docs/guide/02-x.md":
        "[cli](../zh-CN/spec/06-cli.md) [process](../zh-CN/process/README.md)\n",
      "AGENTS.md": "[spec](docs/zh-CN/spec/06-cli.md) [guide](docs/zh-CN/guide/README.md)\n",
      "docs/README.md": "[zh](zh-CN/guide/README.md)\n",
    });
    const found = zhLinksWithEnglish(root, listMarkdownFiles(root)).map(
      (p) => `${p.file}:${p.line}: ${p.reason}`,
    );
    const en = (zh: string, to: string) => `links ${zh}, which has an English edition: link ${to}`;
    expect(found).toEqual([
      `AGENTS.md:1: ${en("docs/zh-CN/guide/README.md", "docs/guide/README.md")}`,
      `README.md:3: ${en("docs/zh-CN/guide/README.md", "docs/guide/README.md")}`,
      `README.md:4: ${en("docs/zh-CN/guide/", "docs/guide/")}`,
      `README.md:6: ${en("docs/zh-CN/spec/06-cli.md", "docs/spec/06-cli.md")}`,
      `docs/guide/02-x.md:1: ${en("docs/zh-CN/spec/06-cli.md", "docs/spec/06-cli.md")}`,
      `docs/guide/03-own.md:5: ${en("docs/zh-CN/guide/03-own.md", "docs/guide/03-own.md")}`,
    ]);
    // The same failures reach checkTranslations, and so `pnpm docs:translations`.
    expect(checkTranslations(root, undefined, () => undefined).problems.map((p) => p.file)).toEqual(
      expect.arrayContaining(["README.md:3", "README.md:4", "README.md:6"]),
    );
    // Each kept link says why.
    for (const k of ZH_LINKS_KEPT) expect(k.why.length > 0).toBe(true);
  });

  it("passes on the repository as it is", () => {
    expect(checkTranslations(REPO).problems).toEqual([]);
  });
});

describe("JSON examples", () => {
  it("accepts JSON values and member fragments, rejects anything else", () => {
    expect(parseError('{"a": [1, 2]}')).toBeUndefined();
    expect(parseError('"deps": [{"event": 15}]')).toBeUndefined();
    expect(parseError('{ "name": "x", … }')).toBeDefined();
    expect(parseError('targets/0  {"a": 1}')).toBeDefined();
    expect(parseError("{'a': 1}")).toBeDefined();
  });

  it("checks only json blocks and reports their first content line", () => {
    const root = tree({
      "a.md": '```json\n{"ok": 1}\n```\n\n```text\nnot json\n```\n\n```json\n{bad}\n```\n',
    });
    const { problems, blocks } = checkJsonExamples(root);
    expect(blocks).toBe(2);
    expect(problems.map((p) => p.line)).toEqual([10]);
  });
});

describe("claims index", () => {
  const TEST = [
    'describe("outer", () => {',
    '  it("holds", () => {});',
    '  it.each([1, 2])("case %s", () => {});',
    '  it.skip("skipped", () => {});',
    '  it.todo("to do");',
    '  describe.skip("off", () => {',
    '    it("inside", () => {});',
    "  });",
    '  describe.skipIf(process.env.X === undefined)("with a server", () => {',
    '    it("needs it", () => {});',
    "  });",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a test file's source, as text
    "  it(`a ${1} template`, () => {});",
    "});",
    'it("holds", () => {});',
    'const title = "not a case"; call("neither");',
  ].join("\n");
  const HEAD = "| 编号 | 断言 | 预言 | 测试 | 状态 |\n|---|---|---|---|---|\n";
  const index = (...rows: string[]) => ({
    "docs/zh-CN/spec/11-claims.md": `# Claims\n\n${HEAD}${rows.join("\n")}\n`,
    "docs/zh-CN/spec/a.md": "# A\n",
    "p/x.test.ts": TEST,
  });
  const reasons = (root: string) => checkClaims(root).problems.map((p) => `${p.id}: ${p.reason}`);

  it("reads a test file's cases: titles with their blocks, each's, skips and conditions", () => {
    expect(
      testCases(TEST).map(
        (c) => `${c.skipped ? "S " : ""}${c.conditional ? "C " : ""}${c.chain.join(" › ")}`,
      ),
    ).toEqual([
      "outer › holds",
      "outer › case %s",
      "S outer › skipped",
      "S outer › to do",
      "S outer › off › inside",
      "C outer › with a server › needs it",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the title as the source has it
      "outer › a ${1} template",
      "holds",
    ]);
  });

  it("reads rows by the header's columns, test references from code spans, an escaped pipe", () => {
    const [row] = claimRows(
      `${HEAD}| J1 | a [claim](a.md) | compares x \\| y | \`p/x.test.ts\` › \`outer\` › \`holds\`<br>\`p/y.test.ts\` › \`other\` | 成立 | \`kernel\` |\n\n| not | a | claims | table |\n|---|---|---|---|\n| 1 | 2 | 3 | 4 |\n`,
    );
    expect(row).toMatchObject({
      line: 3,
      id: "J1",
      oracle: "compares x | y",
      status: "成立",
      tests: [
        { file: "p/x.test.ts", chain: ["outer", "holds"] },
        { file: "p/y.test.ts", chain: ["other"] },
      ],
    });
    expect(claimRows(`${HEAD}| J1 | c | o | — | 无测试 |\n\ntext\n| a | b |\n`)).toHaveLength(1);
  });

  it("passes rows whose tests exist and run, a conditional one counted", () => {
    const root = tree(
      index(
        "| A1 | [c](a.md) | o | `p/x.test.ts` › `outer` › `holds`<br>`p/x.test.ts` › `case %s` | 成立 |",
        "| A2 | [c](a.md) | o | `p/x.test.ts` › `needs it` | 部分有测试 |",
        "| A3 | [c](a.md) | o | — | 无测试 |",
      ),
    );
    expect(checkClaims(root)).toEqual({ problems: [], rows: 3, tests: 3, conditional: 1 });
  });

  it("fails a test that is missing, skipped or unnamed, and a file that is missing", () => {
    const root = tree(
      index(
        "| B1 | [c](a.md) | o | `p/x.test.ts` › `no such case` | 成立 |",
        "| B2 | [c](a.md) | o | `p/x.test.ts` › `skipped` | 成立 |",
        "| B3 | [c](a.md) | o | `p/x.test.ts` › `off` › `inside` | 成立 |",
        "| B4 | [c](a.md) | o | `p/x.test.ts` › `to do` | 成立 |",
        "| B5 | [c](a.md) | o | `p/gone.test.ts` › `holds` | 成立 |",
        "| B6 | [c](a.md) | o | `p/x.test.ts` | 成立 |",
        "| B7 | [c](a.md) | o | `p/x.test.ts` › `inner` › `holds` | 成立 |",
        "| B8 | [c](a.md) | o | `holds` | 成立 |",
      ),
    );
    expect(reasons(root)).toEqual([
      'B1: p/x.test.ts: no case titled "no such case"',
      'B2: p/x.test.ts: "skipped" is skipped',
      'B3: p/x.test.ts: "off › inside" is skipped',
      'B4: p/x.test.ts: "to do" is skipped',
      "B5: p/gone.test.ts: file does not exist",
      "B6: p/x.test.ts: no case named; write the case's title after the file",
      'B7: p/x.test.ts: no case titled "inner › holds"',
      'B8: status "成立" needs a test reference; a row with no test is 无测试',
      'B8: title "holds" comes before any test file',
    ]);
  });

  it("fails a row without an id, a link, an oracle or a known status, and a status against its tests", () => {
    const root = tree(
      index(
        "| C1 | no link | o | `p/x.test.ts` › `holds` | 成立 |",
        "| C1 | [c](a.md) |  | `p/x.test.ts` › `holds` | holds |",
        "|  | [c](a.md) | o | — | 成立 |",
        "| C4 | [c](a.md) | o | `p/x.test.ts` › `holds` | 无测试 |",
      ),
    );
    expect(reasons(root)).toEqual([
      "C1: the claim does not link to where the spec states it",
      "C1: the id is used by an earlier row",
      "C1: no oracle",
      'C1: status "holds" is not one of: 成立, 部分有测试, 已知不成立, 无测试',
      ": no id",
      ': status "成立" needs a test reference; a row with no test is 无测试',
      "C4: status 无测试 on a row that names a test",
    ]);
  });

  it("fails an index with no rows, and passes the repository's own", () => {
    const root = tree({ "docs/zh-CN/spec/11-claims.md": "# Claims\n\nNo table yet.\n" });
    expect(reasons(root)).toEqual([": no claim rows found"]);
    const own = checkClaims(REPO);
    expect(own.problems).toEqual([]);
    expect(own.rows).toBeGreaterThan(20);
  });
});

describe("DCO", () => {
  const commit = (message: string) => ({
    sha: "0",
    authorName: "A",
    authorEmail: "a@example.com",
    committerName: "A",
    committerEmail: "a@example.com",
    message,
  });
  /** A pull request's squash merge on GitHub: the account's noreply address its author. */
  const squash = (
    message: string,
    committer = { name: "GitHub", email: "noreply@github.com" },
  ) => ({
    sha: "0",
    authorName: "N",
    authorEmail: "1+n@users.noreply.github.com",
    committerName: committer.name,
    committerEmail: committer.email,
    message,
  });
  const SIGNED_N = "feat: x (#1)\n\nSigned-off-by: N <n@example.com>\n";

  it("requires a sign-off by the author", () => {
    expect(dcoProblem(commit("feat: x\n\nSigned-off-by: A <a@example.com>\n"))).toBeUndefined();
    expect(dcoProblem(commit("feat: x\n"))).toBe("missing Signed-off-by");
    expect(dcoProblem(commit("feat: x\n\nSigned-off-by: B <b@example.com>\n"))).toMatch(
      /from the author/,
    );
  });
  it("takes a squash merge GitHub made and signed, with a sign-off, though its author is the account's address", () => {
    const signed = () => true;
    expect(dcoProblem(squash(SIGNED_N), signed)).toBeUndefined();
  });

  it("refuses a sign-off not by the author otherwise, whatever the signature check says", () => {
    const signed = () => true;
    // GitHub's signature not verified (none, another key's, or no gpg here).
    expect(dcoProblem(squash(SIGNED_N), () => false)).toMatch(/from the author/);
    expect(dcoProblem(squash(SIGNED_N))).toMatch(/from the author/);
    // GitHub's merge with no sign-off at all.
    expect(dcoProblem(squash("feat: x (#1)\n"), signed)).toBe("missing Signed-off-by");
    // A commit made elsewhere: committer not GitHub's web merge.
    const local = squash(SIGNED_N, { name: "N", email: "n@example.com" });
    expect(dcoProblem(local, signed)).toMatch(/from the author/);
    // GitHub as the committer but an author that is not an account's noreply address.
    expect(dcoProblem({ ...squash(SIGNED_N), authorEmail: "m@example.com" }, signed)).toMatch(
      /from the author/,
    );
    // GitHub's signed merge whose sign-off is not by its author's name.
    expect(
      dcoProblem(squash("feat: x (#1)\n\nSigned-off-by: M <n@example.com>\n"), signed),
    ).toMatch(/from the author/);
    // A local commit whose author and sign-off differ.
    expect(dcoProblem(commit("feat: x\n\nSigned-off-by: B <b@example.com>\n"), signed)).toMatch(
      /from the author/,
    );
  });

  it("verifies GitHub's signature with the keys in the repository, and nothing else", () => {
    const root = mkdtempSync(join(tmpdir(), "saveslot-dco-sig-"));
    const home = join(root, "gnupg");
    mkdirSync(home, { mode: 0o700 });
    try {
      const git = (args: string[], env: NodeJS.ProcessEnv = {}) =>
        execFileSync("git", args, {
          cwd: root,
          encoding: "utf8",
          stdio: "pipe",
          env: { ...process.env, ...env },
        }).trim();
      git(["init", "-q"]);
      // A squash merge GitHub made and signed with web-flow's key, as it is: its tree and parent
      // are not here, which `git verify-commit` does not need. Its names and addresses are real,
      // unlike the rest of the test data: the signature covers every byte of it, and it is a commit
      // of this repository's public history.
      const real = git([
        "hash-object",
        "-w",
        "-t",
        "commit",
        join(import.meta.dirname, "fixtures", "web-flow-squash.commit"),
      ]);
      expect(webFlowSigned(root, real)).toBe(true);
      // The same commit, with keys that are not GitHub's: not verified.
      const gpg = (...args: string[]) =>
        execFileSync("gpg", ["--batch", "--homedir", home, ...args], { stdio: "pipe" });
      gpg(
        "--passphrase",
        "",
        "--quick-gen-key",
        "Mallory <m@example.com>",
        "ed25519",
        "sign",
        "never",
      );
      const other = join(root, "other.gpg");
      writeFileSync(other, gpg("--armor", "--export", "m@example.com"));
      expect(webFlowSigned(root, real, { keys: other })).toBe(false);
      // No gpg to run: not verified.
      expect(webFlowSigned(root, real, { gpg: join(root, "no-such-gpg") })).toBe(false);

      // A commit made here with GitHub as its committer, signed with another key, or not at all.
      writeFileSync(join(root, "f.txt"), "x\n");
      git(["add", "."]);
      const forged = {
        GIT_AUTHOR_NAME: "N",
        GIT_AUTHOR_EMAIL: "1+n@users.noreply.github.com",
        GIT_COMMITTER_NAME: "GitHub",
        GIT_COMMITTER_EMAIL: "noreply@github.com",
        GNUPGHOME: home,
      };
      git(["-c", "user.signingkey=m@example.com", "commit", "-q", "-S", "-m", SIGNED_N], forged);
      const signedElsewhere = git(["rev-parse", "HEAD"]);
      expect(webFlowSigned(root, signedElsewhere)).toBe(false);
      git(["commit", "-q", "--allow-empty", "-m", SIGNED_N], forged);
      const unsigned = git(["rev-parse", "HEAD"]);
      expect(webFlowSigned(root, unsigned)).toBe(false);
      // Each read back as a commit and judged: only the real one is taken.
      const judged = commitsIn(root, [real, signedElsewhere, unsigned, "--no-walk"]).map((c) => [
        c.sha,
        dcoProblem(c, (x) => webFlowSigned(root, x.sha)),
      ]);
      expect(Object.fromEntries(judged)).toEqual({
        [real]: undefined,
        [signedElsewhere]: expect.stringMatching(/from the author/),
        [unsigned]: expect.stringMatching(/from the author/),
      });
      expect(WEB_FLOW_KEYS).toMatch(/github-web-flow\.gpg$/);
    } finally {
      stopGpg(home);
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("takes only a good signature by a key on the list, by gpg's status lines", () => {
    const root = mkdtempSync(join(tmpdir(), "saveslot-dco-keys-"));
    const home = join(root, "gnupg");
    mkdirSync(home, { mode: 0o700 });
    try {
      const git = (args: string[], env: NodeJS.ProcessEnv = {}) =>
        execFileSync("git", args, {
          cwd: root,
          encoding: "utf8",
          stdio: "pipe",
          env: { ...process.env, GNUPGHOME: home, ...env },
        }).trim();
      const gpg = (...args: string[]) =>
        execFileSync("gpg", ["--batch", "--homedir", home, ...args], { stdio: "pipe" });
      const fingerprintOf = (email: string) =>
        String(gpg("--with-colons", "--fingerprint", email))
          .split("\n")
          .find((l) => l.startsWith("fpr:"))
          ?.split(":")[9] as string;
      const keyFile = (email: string) => {
        const f = join(root, `${email}.gpg`);
        writeFileSync(f, gpg("--armor", "--export", email));
        return f;
      };
      git(["init", "-q"]);
      const signedBy = (email: string) => {
        git(
          ["-c", `user.signingkey=${email}`, "commit", "-q", "--allow-empty", "-S", "-m", SIGNED_N],
          {
            GIT_AUTHOR_NAME: "N",
            GIT_AUTHOR_EMAIL: "1+n@users.noreply.github.com",
            GIT_COMMITTER_NAME: "GitHub",
            GIT_COMMITTER_EMAIL: "noreply@github.com",
          },
        );
        return git(["rev-parse", "HEAD"]);
      };
      // A good signature by a key that is not on the list: refused; with it on the list, taken.
      gpg(
        "--passphrase",
        "",
        "--quick-gen-key",
        "Mallory <m@example.com>",
        "ed25519",
        "sign",
        "never",
      );
      const byMallory = signedBy("m@example.com");
      const mallory = fingerprintOf("m@example.com");
      expect(webFlowSigned(root, byMallory, { keys: keyFile("m@example.com") })).toBe(false);
      expect(
        webFlowSigned(root, byMallory, { keys: keyFile("m@example.com"), fingerprints: [mallory] }),
      ).toBe(true);
      // A key that has expired since it signed: refused, on the list or not (EXPKEYSIG).
      gpg(
        "--passphrase",
        "",
        "--quick-gen-key",
        "Eve <e@example.com>",
        "ed25519",
        "sign",
        "seconds=2",
      );
      const byEve = signedBy("e@example.com");
      const eve = fingerprintOf("e@example.com");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
      expect(
        webFlowSigned(root, byEve, { keys: keyFile("e@example.com"), fingerprints: [eve] }),
      ).toBe(false);
      // A key revoked since it signed: refused, on the list or not (REVKEYSIG).
      gpg("--passphrase", "", "--quick-gen-key", "Rex <r@example.com>", "ed25519", "sign", "never");
      const byRex = signedBy("r@example.com");
      const rex = fingerprintOf("r@example.com");
      const certificate = readFileSync(join(home, "openpgp-revocs.d", `${rex}.rev`), "utf8");
      // GnuPG keeps it with a ":" before its armor, so that it is not imported by mistake.
      const revocation = join(root, "revocation.asc");
      writeFileSync(revocation, certificate.replace(/^:-----BEGIN/m, "-----BEGIN"));
      gpg("--import", revocation);
      expect(
        webFlowSigned(root, byRex, { keys: keyFile("r@example.com"), fingerprints: [rex] }),
      ).toBe(false);
    } finally {
      stopGpg(home);
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("checks a pull request's own commits, not those of main it merged in", () => {
    const root = mkdtempSync(join(tmpdir(), "saveslot-dco-"));
    try {
      const git = (...args: string[]) =>
        execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
      const as = (name: string, email: string, ...args: string[]) =>
        git("-c", `user.name=${name}`, "-c", `user.email=${email}`, ...args);
      const commitAs = (name: string, email: string, message: string) => {
        // A file of each commit's own, so that merging main in meets no conflict.
        writeFileSync(join(root, `${message.split("\n")[0]}.txt`), `${message}\n`);
        git("add", ".");
        as(name, email, "commit", "-qm", message);
        return git("rev-parse", "HEAD");
      };
      git("init", "-q", "-b", "main");
      const base = commitAs("A", "a@example.com", "c1\n\nSigned-off-by: A <a@example.com>");
      git("checkout", "-q", "-b", "pr");
      const own = commitAs("A", "a@example.com", "p1\n\nSigned-off-by: A <a@example.com>");
      git("checkout", "-q", "main");
      // A squash commit on main: the hosting account's address as its author, the person's own
      // address in its sign-off.
      const squash = commitAs(
        "N",
        "1+n@users.noreply.example.com",
        "m2\n\nSigned-off-by: N <n@example.com>",
      );
      git("checkout", "-q", "pr");
      as("A", "a@example.com", "merge", "-q", "--no-ff", "--no-edit", "main");

      // The range from the pull request's base, older than main, takes the squash commit in.
      const byBase = commitsIn(root, [`${base}..HEAD`]);
      expect(byBase.map((c) => c.sha).sort()).toEqual([own, squash].sort());
      expect(byBase.find((c) => c.sha === squash)).toSatisfy(
        (c: Parameters<typeof dcoProblem>[0]) => dcoProblem(c) !== undefined,
      );
      // The pull request's own commits leave main's out: signed off.
      const mine = ownCommits(root, [base, "main"]);
      expect(mine.map((c) => c.sha)).toEqual([own]);
      expect(mine.map((c) => dcoProblem(c))).toEqual([undefined]);
      // A ref that names no commit is left out; none at all is refused.
      expect(ownCommits(root, ["no-such-ref", base, "main"]).map((c) => c.sha)).toEqual([own]);
      expect(() => ownCommits(root, ["no-such-ref"])).toThrow(/names a commit/);

      // A commit of its own without a sign-off is still found.
      const unsigned = commitAs("A", "a@example.com", "p2");
      const after = ownCommits(root, [base, "main"]);
      expect(after.map((c) => c.sha).sort()).toEqual([own, unsigned].sort());
      expect(after.filter((c) => dcoProblem(c) !== undefined).map((c) => c.sha)).toEqual([
        unsigned,
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("MR title", () => {
  it("accepts Conventional Commits, with or without a scope or a breaking-change mark", () => {
    for (const t of [
      "feat(store-pglite): add the DB Worker backend",
      "fix: trace the writer itself",
      "docs(spec)!: rename a block",
      "Draft: test(reference): cover D.5",
    ]) {
      expect(titleProblem(t), t).toBeUndefined();
    }
  });

  it("rejects other titles", () => {
    for (const t of [
      "Add the DB Worker backend",
      "feature: x",
      "Feat: x",
      "feat(Kernel): x",
      "feat(): x",
      "feat:x",
      "feat: ",
      "feat(kernel) x",
      " feat: x",
      "",
    ]) {
      expect(titleProblem(t), JSON.stringify(t)).toBeDefined();
    }
  });
});

describe("forbidden terms", () => {
  // A made-up list; the real one is never part of the repository.
  const FAKE = ["Zorblax", "Quux Widget", "紫色河马"];
  const b64 = (terms: string[]) => Buffer.from(terms.join("\n")).toString("base64");

  function repo(files: Record<string, string | Buffer>): string {
    const root = mkdtempSync(join(tmpdir(), "saveslot-terms-"));
    dirs.push(root);
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), body);
    }
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
    git("init", "-q");
    git("add", "-A");
    return root;
  }

  it("decodes newline-separated terms, ignoring blank lines and spaces", () => {
    expect(decodeTerms(Buffer.from(" a \r\n\nb c\n").toString("base64"))).toEqual(["a", "b c"]);
  });

  it("matches case-insensitively at word boundaries, and CJK terms inside CJK text", () => {
    const m = termMatcher("Zorblax");
    expect(m.test("see ZORBLAX here")).toBe(true);
    expect(m.test("zorblax.")).toBe(true);
    expect(m.test("Zorblaxes")).toBe(false);
    expect(m.test("myZorblax")).toBe(false);
    expect(termMatcher("Quux Widget").test("a quux  widget b")).toBe(true);
    expect(termMatcher("紫色河马").test("这是紫色河马的说明")).toBe(true);
    expect(termMatcher("a.b").test("axb")).toBe(false);
  });

  it("reports terms in contents, file names, commit messages and the title, by index", () => {
    const root = repo({
      "docs/a.md": "line one\nmentions zorblax here\n",
      "zorblax-notes.txt": "clean\n",
      "src/b.ts": "// 紫色河马\nconst quux = 1;\n",
      "img.bin": Buffer.from([0, 1, 2, 0x5a, 0x6f, 0x72, 0x62, 0x6c, 0x61, 0x78]),
    });
    const hits = scan({
      root,
      files: trackedFiles(root),
      terms: FAKE,
      commits: [{ sha: "abcdef0123456789", message: "feat: x\n\nabout Quux Widget\n" }],
      title: "fix: zorblax",
    }).map(formatHit);
    expect(hits.sort()).toEqual(
      [
        "docs/a.md:2: forbidden term #1",
        "zorblax-notes.txt (file name): forbidden term #1",
        "src/b.ts:1: forbidden term #3",
        "commit abcdef012345:3: forbidden term #2",
        "MR title: forbidden term #1",
      ].sort(),
    );
  });

  it("reports ruling-number references in packages and the spec, not elsewhere", () => {
    const root = repo({
      "packages/kernel/src/x.ts": "// see R204\n",
      "docs/zh-CN/spec/a.md": "按 R112 处理\n",
      "docs/zh-CN/process/b.md": "R204 is fine here\n",
      // Two digits, a leading zero, or inside a word: not a ruling number.
      "packages/kernel/src/y.ts": "const R20 = 1; // XR204 R042\n",
      // Any number from R100 up: R461 and R1000 as much as R204.
      "packages/kernel/src/z.test.ts": 'it("a fate (R461 ①)", () => {});\n',
      "docs/zh-CN/guide/c.md": "见 R1000\n",
    });
    const hits = scan({ root, files: trackedFiles(root), terms: [] }).map(formatHit);
    expect(hits.sort()).toEqual(
      [
        "docs/zh-CN/guide/c.md:1: ruling-number reference (cite the spec section instead)",
        "docs/zh-CN/spec/a.md:1: ruling-number reference (cite the spec section instead)",
        "packages/kernel/src/x.ts:1: ruling-number reference (cite the spec section instead)",
        "packages/kernel/src/z.test.ts:1: ruling-number reference (cite the spec section instead)",
      ].sort(),
    );
  });

  const SCRIPT = join(REPO, "scripts/check-forbidden-terms.ts");
  function run(root: string, env: Record<string, string>) {
    const clean = Object.fromEntries(
      Object.entries(process.env).filter(
        ([k]) =>
          !k.startsWith("CI_") &&
          !k.startsWith("SAVESLOT_CI_") &&
          k !== "SAVESLOT_FORBIDDEN_TERMS_B64",
      ),
    );
    const r = spawnSync("node", ["--no-warnings", SCRIPT], {
      cwd: root,
      env: { ...clean, ...env },
      encoding: "utf8",
    });
    return { code: r.status, output: `${r.stdout}${r.stderr}` };
  }

  it("fails on a hit and never prints a term or the encoded list", () => {
    const root = repo({ "a.md": "one Quux Widget, one 紫色河马\n" });
    const encoded = b64(FAKE);
    const r = run(root, { SAVESLOT_FORBIDDEN_TERMS_B64: encoded });
    expect(r.code).toBe(1);
    expect(r.output).toContain("a.md:1: forbidden term #2");
    expect(r.output).toContain("a.md:1: forbidden term #3");
    for (const secret of [...FAKE, encoded, ...FAKE.map((t) => t.toLowerCase())]) {
      expect(r.output).not.toContain(secret);
    }
    expect(r.output.toLowerCase()).not.toMatch(/zorblax|quux|widget|河马/);
  });

  it("passes a clean tree", () => {
    const root = repo({ "a.md": "nothing to see\n" });
    const r = run(root, { SAVESLOT_FORBIDDEN_TERMS_B64: b64(FAKE) });
    expect(r.code).toBe(0);
    expect(r.output).toContain("Forbidden terms OK: 3 term(s)");
  });

  it("without the list: fails where the workflow says it is required, warns elsewhere (a fork)", () => {
    const root = repo({ "a.md": "nothing to see\n" });
    expect(run(root, { SAVESLOT_CI_TERMS_REQUIRED: "true" }).code).toBe(1);
    const fork = run(root, { SAVESLOT_CI_TERMS_REQUIRED: "false" });
    expect(fork.code).toBe(0);
    expect(fork.output).toMatch(/Warning: SAVESLOT_FORBIDDEN_TERMS_B64 is not set/);
  });
});

describe("the CI run's variables", () => {
  it("the base, the title, and whether the list is required", () => {
    expect(
      ciEnv({
        SAVESLOT_CI_BASE: "def",
        SAVESLOT_CI_TITLE: "docs: y",
        SAVESLOT_CI_BODY: "Some text.\nNo changeset: docs only",
        SAVESLOT_CI_TERMS_REQUIRED: "false",
      }),
    ).toEqual({
      base: "def",
      title: "docs: y",
      body: "Some text.\nNo changeset: docs only",
      termsRequired: false,
    });
    expect(ciEnv({ SAVESLOT_CI_TERMS_REQUIRED: "true" }).termsRequired).toBe(true);
    expect(ciEnv({})).toEqual({
      base: undefined,
      title: undefined,
      body: undefined,
      termsRequired: false,
    });
  });

  it("an empty base is none; an empty title is still a title, to be refused", () => {
    expect(ciEnv({ SAVESLOT_CI_BASE: "", SAVESLOT_CI_TITLE: "" })).toEqual({
      base: undefined,
      title: "",
      body: undefined,
      termsRequired: false,
    });
  });
});

describe("changesets", () => {
  const published = (dir: string) =>
    !["reference", "connector-ts", "connector-core", "test-backend"].includes(dir);
  const src: Changed = { path: "packages/kernel/src/write/write.ts", status: "M" };
  const added: Changed = { path: ".changeset/some-fix.md", status: "A" };
  const check = (title: string, changed: Changed[], body = "") =>
    changesetProblem(title, body, changed, published);

  it("asks a fix, feat or perf that changes a published package's source for a changeset", () => {
    for (const t of ["fix(kernel): x", "feat: x", "perf(kernel)!: x"]) {
      expect(check(t, [src]), t).toMatch(
        /packages\/kernel\/src\/write\/write\.ts\) adds no changeset/,
      );
    }
    // A file shipped from src/ that is not TypeScript counts too.
    expect(
      check("fix: x", [{ path: "packages/daemon/src/templates.json", status: "M" }]),
    ).toBeDefined();
  });

  it("passes with an added changeset, and not with one only changed or the README", () => {
    expect(check("fix: x", [src, added])).toBeUndefined();
    expect(check("fix: x", [src, { ...added, status: "M" }])).toBeDefined();
    expect(check("fix: x", [src, { path: ".changeset/README.md", status: "A" }])).toBeDefined();
    expect(check("fix: x", [src, { path: ".changeset/pre/a.md", status: "A" }])).toBeDefined();
    // One kept back for the next patch release, with the others of that version.
    expect(check("fix: x", [src, { path: ".changeset/0.7.1/a.md", status: "A" }])).toBeUndefined();
    expect(
      check("fix: x", [src, { path: ".changeset/0.7.1/README.md", status: "A" }]),
    ).toBeDefined();
  });

  it("passes with a line in the description that begins `No changeset:` and gives a reason", () => {
    expect(
      check("fix: x", [src], "Summary.\n\nNo changeset: internal refactor, no change seen"),
    ).toBeUndefined();
    expect(noChangesetReason("No changeset:   a reason  ")).toBe("a reason");
    for (const body of [
      "No changeset:",
      "No changeset:   ",
      "No changeset: <reason>",
      "- [ ] or a line `No changeset: <reason>` in the description",
      "<!-- No changeset: hidden in a comment -->",
      "no changeset: lower case",
    ]) {
      expect(check("fix: x", [src], body), JSON.stringify(body)).toBeDefined();
    }
  });

  it("passes what users cannot notice: tests, private packages, other title types", () => {
    for (const path of [
      "packages/kernel/src/write/write.test.ts",
      "packages/kernel/src/write/write.prop.test.ts",
      "packages/store-pglite/src/testing.fixture.ts",
      "packages/server/src/mcp/__golden__/catalog.txt",
      "packages/reference/src/evaluate.ts",
      "packages/connector-ts/src/index.ts",
      "packages/kernel/README.md",
      "docs/spec/04-contract.md",
    ]) {
      expect(check("fix: x", [{ path, status: "M" }]), path).toBeUndefined();
    }
    for (const t of [
      "docs: x",
      "test(kernel): x",
      "chore: x",
      "refactor(kernel): x",
      "not a title",
    ]) {
      expect(check(t, [src]), t).toBeUndefined();
    }
    expect(titleType("feat(cli)!: x")).toBe("feat");
  });

  it("reads which packages are published from their package.json", () => {
    const root = tree({
      "packages/kernel/package.json": JSON.stringify({ name: "k" }),
      "packages/reference/package.json": JSON.stringify({ name: "r", private: true }),
    });
    const p = publishedIn(root);
    expect([p("kernel"), p("reference"), p("missing")]).toEqual([true, false, false]);
  });

  it("reads the changed files from git, a rename as a deletion and an addition", () => {
    const root = tree({ "a.txt": "a\n", "b.txt": "b\n" });
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
    const commit = (m: string) =>
      git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", m);
    git("init", "-q");
    git("add", ".");
    commit("a");
    const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    writeFileSync(join(root, "a.txt"), "a2\n");
    writeFileSync(join(root, "c.txt"), "c\n");
    git("mv", "b.txt", "d.txt");
    git("add", ".");
    commit("b");
    expect(changedSince(root, base).sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: "a.txt", status: "M" },
      { path: "b.txt", status: "D" },
      { path: "c.txt", status: "A" },
      { path: "d.txt", status: "A" },
    ]);
  });

  describe("before there is a pull request (--local)", () => {
    const SCRIPT = join(REPO, "scripts/check-changesets.ts");
    const made: string[] = [];
    afterEach(() => {
      for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
    });
    /** A repository with a published package, `origin/main` at its first commit. */
    function repository(main = true) {
      const root = mkdtempSync(join(tmpdir(), "saveslot-changesets-"));
      made.push(root);
      const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
      const commit = (message: string, files: Readonly<Record<string, string | null>>) => {
        for (const [path, text] of Object.entries(files)) {
          mkdirSync(dirname(join(root, path)), { recursive: true });
          if (text === null) rmSync(join(root, path));
          else writeFileSync(join(root, path), text);
        }
        git("add", "-A");
        git("-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", message);
      };
      git("init", "-q");
      git("config", "user.name", "Robin");
      git("config", "user.email", "robin@example.com");
      commit("chore: start", {
        "packages/kernel/package.json": '{ "name": "@fluxvita/saveslot-kernel" }',
      });
      if (main) git("update-ref", "refs/remotes/origin/main", "HEAD");
      const run = (env: Readonly<Record<string, string>> = {}) => {
        const {
          CI: _ci,
          SAVESLOT_CI_BASE: _b,
          SAVESLOT_CI_TITLE: _t,
          SAVESLOT_CI_BODY: _y,
          ...rest
        } = process.env;
        const r = spawnSync(process.execPath, [SCRIPT, "--local"], {
          cwd: root,
          encoding: "utf8",
          env: { ...rest, ...env },
        });
        return { status: r.status, said: `${r.stdout}${r.stderr}` };
      };
      return { root, commit, run };
    }
    const SRC = { "packages/kernel/src/a.ts": "export const a = 1;\n" };
    const SET = '---\n"@fluxvita/saveslot-kernel": patch\n---\n\nText.\n';

    it("refuses a fix without one, whichever commit it is, and passes once a commit adds it", () => {
      const { commit, run } = repository();
      expect(run().status).toBe(0);
      commit("fix(kernel): a", SRC);
      commit("test: more", { "packages/kernel/src/a.test.ts": "" });
      expect(run()).toMatchObject({
        status: 1,
        said: expect.stringContaining("adds no changeset"),
      });
      commit("chore: say it", { ".changeset/a.md": SET });
      expect(run()).toEqual({ status: 0, said: "Changesets OK.\n" });
    });

    it("asks nothing of a refactor alone, and asks when a fix comes with it", () => {
      const { commit, run } = repository();
      commit("refactor(kernel): a", SRC);
      commit("fix: a test", { "packages/kernel/src/b.test.ts": "" });
      // The fix is of a test only, but the change is judged whole, as a pull request is.
      expect(run().status).toBe(1);
      const other = repository();
      other.commit("refactor(kernel): a", SRC);
      expect(other.run().status).toBe(0);
    });

    it("takes the line that says why there is none from a commit's message, or from a description", () => {
      const { commit, run } = repository();
      commit("fix(kernel): a", SRC);
      expect(run({ SAVESLOT_CI_BODY: "Text.\n\nNo changeset: nobody sees it" }).status).toBe(0);
      commit("chore: b\n\nNo changeset: nobody sees it", {});
      expect(run().status).toBe(0);
    });

    it("passes a release, which takes out the changesets its commits brought", () => {
      const { root, commit, run } = repository();
      commit("fix(kernel): a", { ...SRC, ".changeset/0.7.1/a.md": SET });
      commit("chore(release): 0.7.1", { ".changeset/0.7.1/a.md": null });
      expect(run().status).toBe(0);
      expect(changesetsAdded(root, "origin/main")).toEqual([
        { path: ".changeset/0.7.1/a.md", status: "A" },
      ]);
    });

    it("checks nothing in CI, nor without origin/main, and says so", () => {
      const { commit, run } = repository();
      commit("fix(kernel): a", SRC);
      expect(run({ CI: "true" })).toMatchObject({
        status: 0,
        said: expect.stringContaining("not checked here"),
      });
      const alone = repository(false);
      alone.commit("fix(kernel): a", SRC);
      expect(alone.run()).toMatchObject({
        status: 0,
        said: expect.stringContaining("no origin/main"),
      });
    });
  });

  describe("each changeset added or changed", () => {
    const packages = [
      { name: "@fluxvita/saveslot-kernel", private: false },
      { name: "@fluxvita/saveslot-cli", private: false },
      { name: "@fluxvita/saveslot-skills", private: false },
      { name: "@fluxvita/saveslot-connector-core", private: false },
      { name: "@fluxvita/saveslot-reference", private: true },
    ];
    const text = (...names: string[]) =>
      `---\n${names.map((n) => `"@fluxvita/saveslot-${n}": patch\n`).join("")}---\n\nText.\n`;
    const problems = (t: string) => changesetFileProblems(".changeset/x.md", t, packages);

    it("refuses one that names a private package, saying which file and which package", () => {
      expect(problems(text("kernel", "reference"))).toEqual([
        ".changeset/x.md names @fluxvita/saveslot-reference, a private package, which is not versioned: take its line out",
      ]);
      expect(problems(text("reference"))).toHaveLength(1);
    });

    it("refuses one that names packages of more than one version line, saying which", () => {
      expect(problems(text("cli", "skills"))).toEqual([
        ".changeset/x.md names packages of 2 version lines (saveslot: @fluxvita/saveslot-cli; skills: @fluxvita/saveslot-skills), which are versioned apart: give each line a changeset of its own",
      ]);
      expect(problems(text("skills", "connector-core"))).toHaveLength(1);
      expect(problems(text("kernel", "cli", "skills", "reference"))).toHaveLength(2);
    });

    it("refuses one that names a package the workspace does not have, and counts no line for it", () => {
      expect(problems(text("krenel", "skills"))).toEqual([
        ".changeset/x.md names @fluxvita/saveslot-krenel, which is not one of the packages under packages/",
      ]);
    });

    it("passes one of the fixed group, or of one package on its own line, and refuses one it cannot read", () => {
      expect(problems(text("kernel", "cli"))).toEqual([]);
      expect(problems(text("skills"))).toEqual([]);
      expect(problems("---\n---\n\nNothing.\n")).toEqual([]);
      expect(problems("Text.\n")).toEqual([".changeset/x.md: no head between --- lines"]);
    });

    it("are the changesets a pull request adds or changes, not the README, pre/ or deleted ones", () => {
      expect(
        changesetsIn([
          { path: ".changeset/a.md", status: "A" },
          { path: ".changeset/b.md", status: "M" },
          { path: ".changeset/c.md", status: "D" },
          { path: ".changeset/README.md", status: "M" },
          { path: ".changeset/pre/d.md", status: "A" },
          { path: ".changeset/config.json", status: "M" },
        ]),
      ).toEqual([".changeset/a.md", ".changeset/b.md"]);
    });

    it("hold for every changeset waiting in the repository", () => {
      const all = packagesIn(REPO);
      expect(all.find((p) => p.name === "@fluxvita/saveslot-reference")?.private).toBe(true);
      const dir = join(REPO, ".changeset");
      for (const f of readdirSync(dir).filter((x) => x.endsWith(".md") && x !== "README.md")) {
        expect(
          changesetFileProblems(`.changeset/${f}`, readFileSync(join(dir, f), "utf8"), all),
        ).toEqual([]);
      }
    });
  });
});

describe("dependency rules", () => {
  function violations(files: Record<string, string>, links: Record<string, string> = {}): string[] {
    const root = tree(files);
    for (const [link, target] of Object.entries(links)) {
      mkdirSync(dirname(join(root, link)), { recursive: true });
      symlinkSync(target, join(root, link));
    }
    let out: string;
    try {
      out = execFileSync(
        join(REPO, "node_modules/.bin/depcruise"),
        ["packages", "--config", join(REPO, ".dependency-cruiser.cjs"), "--output-type", "json"],
        { cwd: root, encoding: "utf8" },
      );
    } catch (e) {
      out = (e as { stdout: string }).stdout;
    }
    const result = JSON.parse(out) as {
      summary: { violations: { rule: { name: string }; from: string; to: string }[] };
    };
    return result.summary.violations.map((v) => `${v.rule.name}: ${v.from} -> ${v.to}`).sort();
  }

  it("passes allowed edges", () => {
    expect(
      violations({
        "packages/contract-core/src/index.ts": "export const c = 1;\n",
        "packages/kernel/src/time/t.ts": "export const t = 1;\n",
        "packages/kernel/src/judge/j.ts":
          'import { t } from "../time/t.ts";\nexport const j = t;\n',
        "packages/kernel/src/index.ts":
          'import "../../contract-core/src/index.ts";\nimport "./judge/j.ts";\n',
      }),
    ).toEqual([]);
  });

  it("rejects upward package edges, kernel module edges outside §4, unknown modules and transports", () => {
    expect(
      violations({
        "packages/service/src/index.ts": "export const s = 1;\n",
        "packages/contract/src/index.ts": "export const c = 1;\n",
        "packages/kernel/src/write/w.ts": "export const w = 1;\n",
        "packages/kernel/src/misc/m.ts": "export const m = 1;\n",
        "packages/kernel/src/judge/j.ts": [
          'import "../write/w.ts";',
          'import "../misc/m.ts";',
          'import "node:http";',
          "export const j = 1;",
        ].join("\n"),
        "packages/kernel/src/index.ts": [
          'import "../../service/src/index.ts";',
          'import "./judge/j.ts";',
        ].join("\n"),
        "packages/contract-core/src/index.ts": 'import "../../contract/src/index.ts";\n',
      }),
    ).toEqual([
      "kernel-module-judge: packages/kernel/src/judge/j.ts -> packages/kernel/src/misc/m.ts",
      "kernel-module-judge: packages/kernel/src/judge/j.ts -> packages/kernel/src/write/w.ts",
      "kernel-no-transport: packages/kernel/src/judge/j.ts -> http",
      "kernel-unknown-module: packages/kernel/src/judge/j.ts -> packages/kernel/src/misc/m.ts",
      "package-contract-core: packages/contract-core/src/index.ts -> packages/contract/src/index.ts",
      "package-kernel: packages/kernel/src/index.ts -> packages/service/src/index.ts",
    ]);
  });

  it("rejects a kernel module reaching another module through a file at the kernel/src root", () => {
    expect(
      violations({
        "packages/kernel/src/write/w.ts": "export const w = 1;\n",
        "packages/kernel/src/barrel.ts": 'export { w } from "./write/w.ts";\n',
        "packages/kernel/src/judge/j.ts":
          'import { w } from "../barrel.ts";\nexport const j = w;\n',
      }),
    ).toEqual([
      "kernel-module-no-root: packages/kernel/src/judge/j.ts -> packages/kernel/src/barrel.ts",
    ]);
  });

  it("rejects the same bypass through the kernel's own package name", () => {
    const kernelPkg = JSON.stringify({
      name: "@fluxvita/saveslot-kernel",
      type: "module",
      exports: { ".": { source: "./src/index.ts", default: "./dist/index.js" } },
    });
    expect(
      violations(
        {
          "packages/kernel/package.json": kernelPkg,
          "packages/kernel/src/write/w.ts": "export const w = 1;\n",
          "packages/kernel/src/index.ts": 'export { w } from "./write/w.ts";\n',
          "packages/kernel/src/judge/j.ts":
            'import { w } from "@fluxvita/saveslot-kernel";\nexport const j = w;\n',
        },
        { "node_modules/@fluxvita/saveslot-kernel": "../../packages/kernel" },
      ),
    ).toContain(
      "kernel-module-no-root: packages/kernel/src/judge/j.ts -> packages/kernel/src/index.ts",
    );
  });
});
