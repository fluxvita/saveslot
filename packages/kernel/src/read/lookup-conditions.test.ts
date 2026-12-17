// `lookup`'s conditions (04-contract §10 `lookup` «Words are matched against four things»): at most one per word. A word that matched
// values of one field of the table answered from gives that field's `IN`; one that matched values
// of two or more of its fields, or also its name or an alias, gives none and still answers. Values
// of one field from different words share one `IN`; different fields are each a condition. A
// `text` value covering several words counts as matched by each, scores once, and gives no condition
// if any of them gives none. Fictional tables.

import type { CompiledTable } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { conditionsOf } from "./lookup.ts";
import { type MatchTable, match } from "./lookup-match.ts";

const enumField = (id: string, name: string, values: string[]) => ({
  id,
  name,
  type: "enum",
  values,
  description: name,
});

function table(name: string, fields: ReturnType<typeof enumField>[], aliases?: string[]) {
  return {
    id: `t_${name}`,
    name,
    kind: "base",
    description: `the ${name}`,
    physical: { table: `t_${name}_v1` },
    time: { type: "none" },
    fields,
    ...(aliases !== undefined ? { aliases } : {}),
  } as unknown as CompiledTable;
}

const expenses = table("expenses", [
  enumField("f1", "category", ["food", "transport", "rent"]),
  enumField("f2", "paid_by", ["card", "cash"]),
]);
// "train" is a value of two fields of one table.
const trips = table("trips", [
  enumField("f1", "mode", ["train", "bus"]),
  enumField("f2", "topic", ["train", "rest"]),
]);
// "rent" is the table's alias and a value of its field.
const housing = table("housing", [enumField("f1", "kind", ["rent", "repairs"])], ["rent"]);

const conditions = (about: string, tables: MatchTable[]) => {
  const m = match(about, tables);
  if (m.status !== "answered") throw new Error(`${about}: ${m.status}`);
  return Object.fromEntries([...conditionsOf(m.best.matched)].map(([f, vs]) => [f, [...vs]]));
};

describe("conditions, at most one per word", () => {
  it("a word on values of one field: that field takes them", () => {
    expect(conditions("food", [{ slot: "ledger", table: expenses }])).toEqual({ f1: ["food"] });
  });

  it("different words on one field share one IN", () => {
    expect(conditions("food rent", [{ slot: "ledger", table: expenses }])).toEqual({
      f1: ["food", "rent"],
    });
  });

  it("different fields: one condition each", () => {
    expect(conditions("food cash", [{ slot: "ledger", table: expenses }])).toEqual({
      f1: ["food"],
      f2: ["cash"],
    });
  });

  it("a word on values of two fields gives none, and still answers", () => {
    expect(conditions("train", [{ slot: "travel", table: trips }])).toEqual({});
    // Another word on one of those fields still gives its condition.
    expect(conditions("train bus", [{ slot: "travel", table: trips }])).toEqual({ f1: ["bus"] });
  });

  it("a word that also matched the table's alias gives none, and still answers", () => {
    expect(conditions("rent", [{ slot: "home", table: housing }])).toEqual({});
    expect(conditions("rent repairs", [{ slot: "home", table: housing }])).toEqual({
      f1: ["repairs"],
    });
  });

  it("a word that also matched the table's name gives none", () => {
    const named = table("food", [enumField("f1", "meal", ["food", "snack"])]);
    expect(conditions("food", [{ slot: "diet", table: named }])).toEqual({});
  });
});

describe("a text value covering several words", () => {
  const textField = (id: string, name: string) => ({
    id,
    name,
    type: "text",
    description: name,
  });
  const purchases = table("purchases", [
    textField("f1", "payee") as never,
    enumField("f2", "kind", ["market", "online"]),
  ]);
  const at = (values: string[]): MatchTable => ({
    slot: "ledger",
    table: purchases,
    texts: [{ field: "f1", values }],
  });

  it("each word it covers matches it; its term is the stretch; it is a condition", () => {
    const m = match("green leaf grocer last week", [at(["Green Leaf Grocer", "Corner Shop"])]);
    if (m.status !== "answered") throw new Error(m.status);
    expect(m.best.matched).toEqual([
      {
        term: "green leaf grocer",
        kind: "text_value",
        field: "f1",
        value: "Green Leaf Grocer",
        covers: ["green", "leaf", "grocer"],
      },
    ]);
    // The value counts once, however many words it covers.
    expect(m.best.score).toBe(3);
    expect(Object.fromEntries(conditionsOf(m.best.matched))).toEqual({
      f1: new Set(["Green Leaf Grocer"]),
    });
  });

  it("gives none when one of its words gives none, and still answers", () => {
    // "market" is also a value of another field: that word gives no condition, so the value none.
    expect(conditions("leaf market", [{ ...at(["Leaf Market"]) }])).toEqual({});
    // A word on the table's name gives none either.
    expect(conditions("purchases corner shop", [at(["Purchases Corner Shop"])])).toEqual({});
    // Words elsewhere in about still give theirs.
    expect(conditions("corner shop online", [at(["Corner Shop"])])).toEqual({
      f1: ["Corner Shop"],
      f2: ["online"],
    });
  });

  it("scores once: a table name outranks a value of several words", () => {
    const subscriptions = table("subscriptions", []);
    const m = match("green leaf grocer subscription", [
      at(["Green Leaf Grocer"]),
      { slot: "ledger", table: subscriptions },
    ]);
    if (m.status !== "answered") throw new Error(m.status);
    expect(m.best.at.table.name).toBe("subscriptions");
    expect(m.best.score).toBe(4);
  });

  it("a value inside a longer one adds nothing; words the value does not cover count apart", () => {
    const m = match("green leaf grocer online", [at(["Green Leaf", "Green Leaf Grocer"])]);
    if (m.status !== "answered") throw new Error(m.status);
    // The longer value takes the three words (3), the enum value "online" counts on its own (3).
    expect(m.best.score).toBe(3 + 3);
  });

  it("a word with a better match counts by it, the value by its other words", () => {
    const m = match("purchases corner shop", [at(["Purchases Corner Shop"])]);
    if (m.status !== "answered") throw new Error(m.status);
    // "purchases" by the table name (4); "corner shop" by the value, once (3).
    expect(m.best.score).toBe(4 + 3);
  });

  it("as many words: the value of the field first by name, then by value, takes them first", () => {
    // "Bee Cat" overlaps both others; it counts only when it is shared out before them.
    const twoFields = (first: string, second: string): MatchTable => ({
      slot: "ledger",
      table: table("purchases", [
        textField("f1", first) as never,
        textField("f2", second) as never,
      ]),
      texts: [
        { field: "f1", values: ["Ant Bee", "Cat Dog"] },
        { field: "f2", values: ["Bee Cat"] },
      ],
    });
    const scoreOf = (t: MatchTable) => {
      const m = match("ant bee cat dog", [t]);
      if (m.status !== "answered") throw new Error(m.status);
      return m.best.score;
    };
    // f1 first: "Ant Bee" and "Cat Dog" take all four words, "Bee Cat" gets none.
    expect(scoreOf(twoFields("payee", "shop"))).toBe(3 + 3);
    // f2 first: "Bee Cat" takes bee and cat, the others still get ant and dog.
    expect(scoreOf(twoFields("shop", "payee"))).toBe(3 + 3 + 3);
  });
});
