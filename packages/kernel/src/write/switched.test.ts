// `convertedOrInconsistent` (./switched.ts): the one conversion the write path's readers of values
// from before a schema switch go through (`recordsInShape`, the switches' constants, `heldInShape`,
// `tableKeys` in ./keys.ts). A value that does not convert answers `inconsistent`, never its old
// shape. A consistent log cannot hold such a value (it fails the build at its switch), so it is fed
// here with a map built by hand.

import type { CompiledUnit, FieldId } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import type { TableMap } from "../apply/convert.ts";
import { WriteError } from "./errors.ts";
import { convertedOrInconsistent } from "./switched.ts";

const KM: CompiledUnit = { code: "km", dimension: "length", to_base: "1000" };
const CM: CompiledUnit = { code: "cm", dimension: "length", to_base: "0.01" };
const f1 = "f1" as FieldId;
const f2 = "f2" as FieldId;

/** f1 from whole kilometres to whole centimetres; f2 dropped. */
const map: TableMap = {
  fields: new Map([
    [
      f1,
      {
        op: "convert",
        from: { unit: KM, scale: 0, rounding: "half_up" },
        to: { unit: CM, scale: 0, rounding: "half_up" },
      },
    ],
    [f2, { op: "drop" }],
  ]),
  added: [],
  tightened: [],
};

describe("convertedOrInconsistent", () => {
  it("a value that converts is given in the new shape", () => {
    expect(
      convertedOrInconsistent([map], f1, { kind: "value", value: { value: "2", unit: "km" } }, "x"),
    ).toEqual({ kind: "value", value: { value: "200000", unit: "cm" } });
  });

  it("a field dropped on the way gives null", () => {
    expect(convertedOrInconsistent([map], f2, { kind: "value", value: "kept" }, "x")).toBeNull();
  });

  it("a value that does not convert answers inconsistent, naming it", () => {
    const e = (() => {
      try {
        convertedOrInconsistent(
          [map],
          f1,
          { kind: "value", value: { value: "999999999999999", unit: "km" } },
          "a key of f1 from event 7 to version 2",
        );
      } catch (x) {
        return x;
      }
      return undefined;
    })();
    expect(e).toBeInstanceOf(WriteError);
    expect({
      code: (e as WriteError).code,
      reason: (e as WriteError).detail.reason,
      message: (e as WriteError).message,
    }).toEqual({
      code: "internal",
      reason: "inconsistent",
      message: "a key of f1 from event 7 to version 2 does not convert (out_of_range)",
    });
  });
});
