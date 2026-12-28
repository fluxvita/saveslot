// The words of what changed since a share was confirmed, and the names a query goes by
// (docs/spec/13-web-viewer/05-browsing.md «Sharing one's own Artifact»).

import { expect, it } from "vitest";
import { getStrings } from "./i18n.ts";
import { titlesOf } from "./share-titles.ts";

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
