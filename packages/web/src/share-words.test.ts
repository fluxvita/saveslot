// The words of what changed since a share was confirmed, and the names blocks, columns, and
// queries go by (docs/spec/13-web-viewer/05-browsing.md «Sharing one's own Artifact»).

import type { ArtifactEvaluation } from "@fluxvita/saveslot-contract";
import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import { givesByBlock, paramLabels, titlesOf } from "./share-titles.ts";

it("no key of the service's is shown for a table, in either language", () => {
  const keys = ["kind", "fields", "time", "key", "rule", "name", "added", "removed"];
  const zh = getStrings("zh-CN").shared;
  for (const k of keys) expect(zh.tableChanged("支出", [k])).not.toContain(k);
  expect(zh.tableChanged("支出", ["fields", "rule"])).toBe("表 支出 的定义改过：字段、派生规则");
  const en = getStrings("en").shared;
  expect(en.tableChanged("expense", ["fields", "rule"])).toBe(
    "The definition of the table expense changed: fields, derivation rule",
  );
  expect(en.tableChanged("expense", ["name"])).toBe("The name expense now means another table");
  // One a newer service gives is shown as it came.
  expect(en.tableChanged("expense", ["later"])).toContain("later");
});

it("a query goes by every block with a title that uses it, never by a hidden one", () => {
  const blocks = [
    { id: "a", type: "chart", title: "By category", query: "q" },
    { id: "b", type: "insight", title: "Note", based_on: ["q", "r"], body: "{{s.total}}" },
    { id: "c", type: "table", title: "Hidden", query: "t", hidden: true },
    { id: "d", type: "stats", query: "u" },
    null,
  ];
  const of = (q: string) => titlesOf(q, blocks);
  expect(["q", "r", "s", "t", "u"].map(of)).toEqual([
    ["By category", "Note"],
    ["Note"],
    ["Note"],
    [],
    [],
  ]);
});

it("givesByBlock lists visible blocks by title and page display labels while preserving every raw field", () => {
  const t = getStrings("en").shared;
  const blocks = [
    {
      id: "kpis",
      type: "stats",
      query: "summary",
      items: [
        { label: "Entries", column: "entries" },
        { label: "Spent", column: "total" },
      ],
    },
    {
      id: "tbl",
      type: "table",
      title: "Recent entries",
      query: "recent",
      bar_column: "amount",
      columns: [
        { label: "Merchant", column: "merchant" },
        { label: "Status", column: "status", tone_column: "tone" },
      ],
    },
    {
      id: "cat",
      type: "chart",
      title: "By category",
      query: "by_cat",
      kind: "donut",
      x: "category",
      y: ["total"],
    },
    {
      id: "secret",
      type: "table",
      title: "Hidden table",
      query: "hidden_q",
      hidden: true,
      columns: [{ label: "Secret", column: "secret_col" }],
    },
  ];
  const evaluation = {
    queries: {
      by_cat: {
        status: "ok",
        columns: [
          { name: "category", type: "text", label: { en: "Category", "zh-CN": "分类" } },
          { name: "total", type: "decimal", label: { en: "Total spent", "zh-CN": "总支出" } },
        ],
        rows: [],
      },
    },
  } as unknown as ArtifactEvaluation;

  const gives = {
    columns: {
      summary: ["entries", "total"],
      recent: ["merchant", "amount", "status", "tone"],
      by_cat: ["category", "total"],
      unmapped_q: ["extra_col"],
    },
  };

  const view = givesByBlock(gives, blocks, {
    evaluation,
    locale: "en",
    blockTypes: t.blockTypes,
  });

  expect(view.blocks).toEqual([
    { key: "kpis:0", title: "Key metrics", untitled: true, labels: ["Entries", "Spent"] },
    { key: "tbl:1", title: "Recent entries", labels: ["Merchant", "Status"] },
    { key: "cat:2", title: "By category", labels: ["Category", "Total spent"] },
    { key: "query:unmapped_q", title: "unmapped_q", fallbackQuery: true, labels: ["extra_col"] },
  ]);

  // Every raw query and underlying column (including visual modifiers like `tone` and `amount`) stays in rawQueries.
  expect(view.rawQueries).toEqual([
    { query: "summary", blockTitles: [], columns: ["entries", "total"] },
    {
      query: "recent",
      blockTitles: ["Recent entries"],
      columns: ["merchant", "amount", "status", "tone"],
    },
    { query: "by_cat", blockTitles: ["By category"], columns: ["category", "total"] },
    { query: "unmapped_q", blockTitles: [], columns: ["extra_col"] },
  ]);

  const zhView = givesByBlock(gives, blocks, {
    evaluation,
    locale: "zh-CN",
    blockTypes: getStrings("zh-CN").shared.blockTypes,
  });
  expect(zhView.blocks[0]?.title).toBe("核心指标");
  expect(zhView.blocks[2]?.labels).toEqual(["分类", "总支出"]);
});

it("paramLabels uses declared labels when present and falls back to raw names", () => {
  expect(
    paramLabels(["period", "raw_only"], {
      period: { kind: "date_range", label: "Period" },
    }),
  ).toEqual([
    { name: "period", label: "Period" },
    { name: "raw_only", label: "raw_only" },
  ]);
});
