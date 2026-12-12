// `{{query_name.column_name}}` in a body (02-blocks «Dynamic values in text»).

import { describe, expect, it } from "vitest";
import { literalText, templateRefs } from "./template.ts";

describe("templateRefs", () => {
  it("finds the references in order", () => {
    expect(templateRefs("Total {{summary.total}} over {{daily.days}} days")).toEqual([
      { query: "summary", column: "total" },
      { query: "daily", column: "days" },
    ]);
  });

  it("a column name may have dots and spaces inside", () => {
    expect(templateRefs("{{q.a.b c}}")).toEqual([{ query: "q", column: "a.b c" }]);
  });

  it("\\{{ is a literal {{", () => {
    expect(templateRefs("Write \\{{q.c}} to show a value")).toEqual([]);
  });

  it.each(["{{q.c", "{{qc}}", "{{Q.c}}", "{{q.}}", "{{q. c}}", "{{q.c{}}"])(
    "%s is not well formed",
    (body) => {
      expect(templateRefs(body)).toBeUndefined();
    },
  );
});

describe("literalText", () => {
  it("takes out references and escaped braces", () => {
    expect(literalText("A {{q.n}} B \\{{ C")).toBe("A  B  C");
  });
});
