// Which `$n` a query's SQL uses (01-spec-format «Queries»).

import { describe, expect, it } from "vitest";
import { paramsMatch, positionalParams } from "./sql-params.ts";

describe("positionalParams", () => {
  it.each([
    ["SELECT $1, $2", [1, 2]],
    ["SELECT $2 + $1 + $2", [1, 2]],
    ["SELECT $10", [10]],
    ["SELECT '$1', $2", [2]],
    ["SELECT 'it''s $1', $2", [2]],
    ["SELECT E'\\'$1', $2", [2]],
    ['SELECT "$1" FROM t WHERE x = $2', [2]],
    ["SELECT $1 -- and $2\n, $3", [1, 3]],
    ["SELECT /* $1 /* $2 */ $3 */ $4", [4]],
    ["SELECT $$ $1 $$, $tag$ $2 $tag$, $3", [3]],
    ["SELECT a$1, $2", [2]],
  ])("%s", (sql, used) => {
    expect(positionalParams(sql)).toEqual(used);
  });
});

describe("paramsMatch", () => {
  it("is exactly $1 … $count", () => {
    expect(paramsMatch("SELECT 1", 0)).toBe(true);
    expect(paramsMatch("SELECT $1, $2", 2)).toBe(true);
    expect(paramsMatch("SELECT $1", 2)).toBe(false);
    expect(paramsMatch("SELECT $1, $3", 2)).toBe(false);
    expect(paramsMatch("SELECT $1, $2", 1)).toBe(false);
  });
});
