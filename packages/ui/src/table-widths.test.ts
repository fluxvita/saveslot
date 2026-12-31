// The widths of a table's columns on a phone (12-artifacts/02-blocks «Layout»).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  brokenLabelWidth,
  type ColumnSize,
  LEAST,
  labelWidth,
  phoneWidths,
} from "./blocks/table-widths.ts";

const fixed = (width: number, whole = width): ColumnSize => ({ width, whole, wraps: false });
const text = (width: number): ColumnSize => ({ width, whole: width, wraps: true });
const total = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

it("a label asks for one line when short, for two when longer, and never for more than 100", () => {
  expect([40, 60, 80, 120, 400].map(labelWidth)).toEqual([40, 60, 60, 78, 100]);
});

it("a label that is broken asks for its wider line, never for more than before it was", () => {
  // The labels of the browser test in DejaVu Sans, which is wide.
  expect(brokenLabelWidth(121, [71.8, 47])).toBe(71.8);
  expect(brokenLabelWidth(105.4, [47, 56.1])).toBe(60);
  expect(brokenLabelWidth(28.5, [28.5])).toBe(28.5);
  // On three lines the wider one would not do.
  expect(brokenLabelWidth(120, [36, 72, 36])).toBe(78);
  fc.assert(
    fc.property(
      fc.double({ min: 1, max: 600, noNaN: true }),
      fc.array(fc.double({ min: 1, max: 600, noNaN: true }), { minLength: 1, maxLength: 4 }),
      (width, lines) => brokenLabelWidth(width, lines) <= labelWidth(width),
    ),
  );
});

describe("phoneWidths", () => {
  it("leaves alone what fits on one line", () => {
    expect(phoneWidths([fixed(80), text(120), fixed(90), text(60)], 350)).toBeUndefined();
  });

  it("fits what only its labels make too wide, and leaves no room over", () => {
    const labels = [fixed(100, 140), fixed(90, 130), fixed(80, 120), fixed(50)];
    expect(phoneWidths(labels, 440)).toBeUndefined();
    expect(phoneWidths(labels, 380)).toEqual([120, 110, 100, 50]);
    expect(phoneWidths(labels, 320)).toEqual([100, 90, 80, 50]);
  });

  it("takes from the text only, where that is enough", () => {
    expect(phoneWidths([fixed(80), text(300), fixed(100)], 360)).toEqual([80, 180, 100]);
    expect(phoneWidths([fixed(70), text(160), fixed(90), text(120)], 360)).toEqual([
      70,
      80 + 80 * (40 / 120),
      90,
      80 + 40 * (40 / 120),
    ]);
  });

  it("keeps the first three on the screen, with a part of the fourth, where not all fit", () => {
    const w = phoneWidths([fixed(80), text(300), fixed(100), fixed(110)], 360) as number[];
    expect(w).toEqual([80, 360 - 48 - 180, 100, 110]);
  });

  it("gives the part of the fourth up before the third", () => {
    expect(phoneWidths([fixed(120), text(200), fixed(140), fixed(90)], 350)).toEqual([
      120, 90, 140, 90,
    ]);
  });

  it("scrolls even the first three where numbers alone are too wide, and cuts none", () => {
    expect(phoneWidths([fixed(150), fixed(150), fixed(150), text(400)], 360)).toEqual([
      150, 150, 150, 160,
    ]);
  });

  it("lets no later column end right at the edge", () => {
    const w = phoneWidths(
      [fixed(80), fixed(80), fixed(80), fixed(110), fixed(90)],
      360,
    ) as number[];
    expect(total(w.slice(0, 4))).toBe(384);
  });

  it("never cuts a number, nor text below the least, and keeps the first three in when they can be", () => {
    const column = fc
      .record({
        width: fc.integer({ min: 20, max: 600 }),
        label: fc.integer({ min: 0, max: 200 }),
        wraps: fc.boolean(),
      })
      .map(({ width, label, wraps }) => ({ width, whole: width + label, wraps }));
    fc.assert(
      fc.property(
        fc.array(column, { minLength: 1, maxLength: 8 }),
        fc.integer({ min: 280, max: 768 }),
        (columns, room) => {
          const w = phoneWidths(columns, room);
          if (w === undefined) return total(columns.map((c) => c.whole)) <= room;
          const least = columns.map((c) => (c.wraps ? Math.min(c.width, LEAST) : c.width));
          const enough = total(least.slice(0, 3)) <= room;
          return (
            w.length === columns.length &&
            w.every((x, i) => x >= (least[i] as number) - 1e-6) &&
            (!enough || total(w.slice(0, 3)) <= room + 1e-6)
          );
        },
      ),
    );
  });
});
