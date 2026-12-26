// The progress of a row of `goals`, by the table of 12-artifacts/02-blocks «Core blocks».

import { describe, expect, it } from "vitest";
import { type GoalKind, goalKind, goalProgress, minus } from "./blocks/goal-progress.ts";
import { formatDifference } from "./i18n.ts";

type Cell = string | number | null;
const of = (kind: GoalKind, current: Cell, target: Cell, start?: Cell) =>
  goalProgress(current, target, start, kind);
const share = (percent: number, tone: string, bar = percent) => ({
  bar,
  text: { kind: "share", percent },
  tone,
});
const reached = { text: { kind: "reached" }, tone: "good" };
const left = (amount: string) => ({ text: { kind: "left", amount }, tone: "flat" });
const over = (amount: string) => ({ bar: 100, text: { kind: "over", amount }, tone: "bad" });

describe("a goal to come down to a value", () => {
  it.each<[string, Cell, Cell, Cell | undefined, unknown]>([
    ["on the way", "68.2", "67.5", "70", { bar: 72, ...left("0.7") }],
    ["on the way, just begun", "10000", "2000", "10000", { bar: 0, ...left("8000") }],
    ["almost there: the bar is not full", "67.501", "67.5", "70", { bar: 99, ...left("0.001") }],
    ["a share binary fractions put just below 58", "21", "0", "50", { bar: 58, ...left("21") }],
    [
      "a remainder a float loses",
      "0.00000000000000000001",
      "0",
      "50",
      { bar: 99, ...left("0.00000000000000000001") },
    ],
    ["numbers with an exponent", 1e-20, 0, 50, { bar: 99, ...left("1e-20") }],
    ["at the target", "67.5", "67.5", "70", { bar: 100, ...reached }],
    ["below the target and still going down", "66.0", "67.5", "70", { bar: 100, ...reached }],
    ["above the start", "71", "67.5", "70", { bar: 0, ...left("3.5") }],
    ["a start equal to the target", "68", "67.5", "67.5", left("0.5")],
    ["a start equal to the target, reached", "67", "67.5", "67.5", reached],
    ["a start below the target", "68", "67.5", "60", left("0.5")],
    ["no start", "68.2", "67.5", undefined, left("0.7")],
    ["no start in this row", "68.2", "67.5", null, left("0.7")],
    ["no start, reached", "67", "67.5", undefined, reached],
    ["a target of 0", 3, 0, 12, { bar: 75, ...left("3") }],
    ["a target of 0, reached", 0, 0, 12, { bar: 100, ...reached }],
    ["a target below 0", "-2", "-5", "0", { bar: 40, ...left("3") }],
    ["no current value", null, "67.5", "70", undefined],
    ["no target", "68.2", null, "70", undefined],
  ])("%s", (_name, current, target, start, expected) => {
    expect(of("down_to", current, target, start)).toEqual(expected);
  });
});

describe("a ceiling", () => {
  it.each<[string, Cell, Cell, unknown]>([
    ["under it", "680.50", "900.00", share(76, "good")],
    ["exactly at it", "350", "350.00", share(100, "good")],
    ["over it: the amount, not a share", "415", "350", over("65")],
    ["over it by little", "350.01", "350", over("0.01")],
    ["over a ceiling of 0", 2, 0, over("2")],
    ["at a ceiling of 0", 0, 0, undefined],
    ["over a ceiling below 0", "-1", "-3", over("2")],
    ["no current value", null, "350", undefined],
    ["no ceiling", "415", null, undefined],
  ])("%s", (_name, current, target, expected) => {
    expect(of("down_good", current, target)).toEqual(expected);
  });
});

describe("a goal to reach, and one without a direction", () => {
  it("shows the share, full at most; the color only of a goal that is met", () => {
    expect(of("up_good", 30, 60)).toEqual(share(50, "flat"));
    expect(of("up_good", 60, 60)).toEqual(share(100, "good"));
    expect(of("up_good", 90, 60)).toEqual(share(150, "good", 100));
    expect(of("up_good", 199, 200)).toEqual(share(100, "flat"));
    expect(of("neutral", 90, 60)).toEqual(share(150, "flat", 100));
    expect(of("up_good", -3, 60)).toEqual(share(-5, "flat", 0));
  });

  it("has no progress where the target is not above 0, or a value is not there", () => {
    for (const kind of ["up_good", "neutral"] as const) {
      expect(of(kind, 3, 0)).toBeUndefined();
      expect(of(kind, 3, -1)).toBeUndefined();
      expect(of(kind, null, 5)).toBeUndefined();
      expect(of(kind, 3, null)).toBeUndefined();
      expect(of(kind, "", 5)).toBeUndefined();
    }
  });

  it("the start is used in down_to rows only", () => {
    expect(of("up_good", 30, 60, 90)).toEqual(share(50, "flat"));
    expect(of("down_good", 30, 60, 90)).toEqual(share(50, "good"));
  });

  it("no column is up_good; any other value, null included, is neutral", () => {
    expect(goalKind(undefined)).toBe("up_good");
    expect(goalKind("down_to")).toBe("down_to");
    for (const v of [null, "", "DOWN_TO", "between", 1, true]) expect(goalKind(v)).toBe("neutral");
  });
});

describe("the amount over or left", () => {
  it("is computed in decimals", () => {
    expect(minus("68.2", "67.5")).toBe("0.7");
    expect(minus(68.2, 67.5)).toBe("0.7");
    expect(minus("1.10", "1.1")).toBe("0");
    expect(minus("-2", "3.05")).toBe("-5.05");
    expect(minus("90071992547409930.1", "90071992547409929")).toBe("1.1");
  });

  const say = (amount: string, unit?: string, locale: "en" | "zh-CN" = "en") =>
    formatDifference(
      amount,
      { name: "n", type: "decimal", ...(unit !== undefined ? { unit } : {}) },
      locale,
    );

  it("has the unit; of percentages it is in points; without a unit it is the number", () => {
    expect(say("65", "CNY")).toBe("¥65");
    expect(say("0.7", "kg")).toBe("0.7 kg");
    expect(say("5", "%")).toBe("5 percentage points");
    expect(say("1", "%")).toBe("1 percentage point");
    expect(say("5", "%", "zh-CN")).toBe("5 个百分点");
    expect(say("1200")).toBe("1,200");
  });

  it("is never rounded to 0", () => {
    expect(say("0.001", "kg")).toBe("0.001 kg");
    expect(say("0.001", "CNY")).toBe("¥0.001");
    expect(say("0.01", "%")).toBe("0.01 percentage points");
    expect(say("0.001")).toBe("0.001");
  });
});
