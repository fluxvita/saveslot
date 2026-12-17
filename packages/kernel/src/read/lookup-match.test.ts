// `lookup`'s matching (04-contract §10 `lookup` «Words are matched against four things»; the decision record's §9): names,
// aliases and `enum` values each; Han substrings, underscores, a trailing `s`; a field name alone
// never answers; a tie does not guess and lists both. Fictional tables.

import type { CompiledTable } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { type MatchTable, match, wordMatches, wordsOf } from "./lookup-match.ts";

const field = (id: string, name: string, more: Record<string, unknown> = {}) => ({
  id,
  name,
  type: "text",
  description: name,
  ...more,
});

function table(
  name: string,
  fields: ReturnType<typeof field>[],
  more: Record<string, unknown> = {},
): CompiledTable {
  return {
    id: `t_${name}`,
    name,
    kind: "base",
    description: `the ${name}`,
    physical: { table: `t_${name}_v1` },
    time: { type: "none" },
    fields,
    ...more,
  } as unknown as CompiledTable;
}

const expenses = table(
  "expenses",
  [
    field("f1", "date", { type: "date" }),
    field("f2", "category", { type: "enum", values: ["food", "transport", "rent"] }),
    field("f3", "amount", { type: "quantity" }),
  ],
  { aliases: ["spending", "支出"] },
);
const workouts = table("workouts", [
  field("f1", "muscle_group", { type: "enum", values: ["legs", "back"] }),
  field("f2", "duration", { type: "integer" }),
]);
const sleep = table("sleep_log", [field("f1", "hours", { type: "decimal" })], {
  aliases: ["睡眠记录"],
});
const budgets = table("budgets", [field("f1", "amount", { type: "quantity" })]);

const ALL: MatchTable[] = [
  { slot: "ledger", table: expenses },
  { slot: "ledger", table: budgets },
  { slot: "health", table: workouts },
  { slot: "health", table: sleep },
];

const answered = (about: string, tables = ALL) => {
  const m = match(about, tables);
  if (m.status !== "answered") throw new Error(`${about}: ${m.status}`);
  return m.best;
};

describe("words", () => {
  it("are folded, split at what is not a letter or digit, Han runs apart", () => {
    expect(wordsOf("Food-Spending 2026")).toEqual(["food", "spending", "2026"]);
    expect(wordsOf("muscle_group")).toEqual(["muscle", "group"]);
    expect(wordsOf("leg训练")).toEqual(["leg", "训练"]);
    expect(wordsOf("ＦＯＯＤ")).toEqual(["food"]);
  });

  it("are folded as keymatch@1 folds (NFKC, simple case folding), not by the runtime's lowercasing", () => {
    // Simple case folding takes final sigma to sigma; toLowerCase keeps it, and writes a capital
    // sigma at a word's end as final sigma.
    expect(wordsOf("ΚΑΦΕΣ")).toEqual(wordsOf("καφεσ"));
    expect(wordsOf("καφες")).toEqual(["καφεσ"]);
    // Cherokee folds to its capitals; toLowerCase goes the other way.
    expect(wordsOf("ꭰ")).toEqual(wordsOf("Ꭰ"));
    expect(wordsOf("ﬁsh")).toEqual(["fish"]);
  });

  it("match as equal, once more without a trailing s, and Han as substrings either way", () => {
    expect(wordMatches("workout", "workouts")).toBe(true);
    expect(wordMatches("legs", "leg")).toBe(true);
    expect(wordMatches("leg", "legal")).toBe(false);
    expect(wordMatches("睡眠", "睡眠记录")).toBe(true);
    expect(wordMatches("昨晚睡眠", "睡眠")).toBe(true);
    expect(wordMatches("睡", "sleep")).toBe(false);
  });
});

describe("one table, by what matched", () => {
  it("by the table name", () => {
    const b = answered("workouts");
    expect(b.at.table.name).toBe("workouts");
    expect(b.matched).toEqual([{ term: "workouts", kind: "table" }]);
  });

  it("the term is the word as written in about, not as folded", () => {
    const b = answered("Workouts");
    expect(b.matched).toEqual([{ term: "Workouts", kind: "table" }]);
    expect(answered("RENT rent").matched).toEqual([
      { term: "RENT", kind: "enum_value", field: "f2", value: "rent" },
    ]);
  });

  it("by a table alias", () => {
    expect(answered("spending this month").at.table.name).toBe("expenses");
  });

  it("by an enum value, with the field it belongs to", () => {
    const b = answered("rent");
    expect(b.at.table.name).toBe("expenses");
    expect(b.matched).toEqual([{ term: "rent", kind: "enum_value", field: "f2", value: "rent" }]);
  });

  it("an enum value and a field name together: the value qualifies, the field adds", () => {
    const b = answered("leg duration");
    expect(b.at.table.name).toBe("workouts");
    expect(b.matched).toEqual([
      { term: "leg", kind: "enum_value", field: "f1", value: "legs" },
      { term: "duration", kind: "field", field: "f2" },
    ]);
  });

  it("a Han word inside an alias", () => {
    expect(answered("睡眠").at.table.name).toBe("sleep_log");
    expect(answered("饮食支出").at.table.name).toBe("expenses");
  });

  it("a name split at underscores", () => {
    expect(answered("sleep").at.table.name).toBe("sleep_log");
  });
});

describe("no guessing", () => {
  it("a field name alone never answers: the table is only close", () => {
    const m = match("amount", ALL);
    expect(m.status).toBe("no_match");
    if (m.status !== "no_match") return;
    expect(m.closest.map((c) => c.at.table.name)).toEqual(["budgets", "expenses"]);
  });

  it("a slot name alone never answers", () => {
    expect(match("ledger", ALL).status).toBe("no_match");
  });

  it("two tables tied: both listed, by full name", () => {
    const twin = { slot: "travel", table: expenses };
    const m = match("expenses", [...ALL, twin]);
    expect(m.status).toBe("ambiguous");
    if (m.status !== "ambiguous") return;
    expect(m.tied.map((c) => `${c.at.slot}.${c.at.table.name}`)).toEqual([
      "ledger.expenses",
      "travel.expenses",
    ]);
  });

  it("nothing at all: nothing close", () => {
    const m = match("weather", ALL);
    expect(m).toEqual({ status: "no_match", closest: [] });
  });

  it("only the tables given are looked at: one out of range is in no list", () => {
    const m = match(
      "rent",
      ALL.filter((t) => t.table.name !== "expenses"),
    );
    expect(m).toEqual({ status: "no_match", closest: [] });
  });
});
