// The pure parts of `catalog`'s `list` hints and of `lookup`'s `text` values (04-contract §10
// `catalog` «Hints at the list level», `lookup`): the order of magnitude of rows at each boundary, and a
// value matching only when it appears whole in the words.

import { describe, expect, it } from "vitest";
import { rowsAbout } from "./hints.ts";
import { textValueAt } from "./lookup-match.ts";

const words = (about: string) =>
  about
    .split(/\s+/)
    .filter((w) => w !== "")
    .map((term) => ({ word: term.toLowerCase(), term }));

describe("rows_about", () => {
  it("below 10, then the power of 10 not above the count, a million and above alike", () => {
    expect(
      [0, 9, 10, 99, 100, 999, 1_000, 9_999, 10_000, 100_000, 1_000_000, 5e7].map(rowsAbout),
    ).toEqual([
      "<10",
      "<10",
      "10+",
      "10+",
      "100+",
      "100+",
      "1k+",
      "1k+",
      "10k+",
      "100k+",
      "1M+",
      "1M+",
    ]);
  });
});

describe("a text value in the words", () => {
  it("its words consecutive among the words, folded", () => {
    expect(textValueAt("Whole Foods", words("whole foods last week"))?.map((x) => x.term)).toEqual([
      "whole",
      "foods",
    ]);
    expect(textValueAt("Whole Foods", words("foods whole"))).toBeUndefined();
  });

  it("not the other way round: a word that is only part of a value does not match", () => {
    expect(textValueAt("Whole Foods", words("foods"))).toBeUndefined();
    expect(textValueAt("盒马鲜生", words("盒马"))).toBeUndefined();
  });

  it("a Han value inside a run of the words matches", () => {
    expect(textValueAt("盒马鲜生", words("上个月盒马鲜生花了多少"))).toHaveLength(1);
  });

  it("a value of one character, or longer than 40, is not used", () => {
    expect(textValueAt("馬", words("馬"))).toBeUndefined();
    expect(textValueAt("x".repeat(41), words("x".repeat(41)))).toBeUndefined();
  });
});
