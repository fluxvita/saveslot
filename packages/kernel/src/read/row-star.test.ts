import { describe, expect, it } from "vitest";
import { rowStar } from "./changes.ts";

// 04-contract «The three states of a row»: absent (`undefined`), present, revoked.
describe("the `*` of a row's change of state", () => {
  it.each([
    [undefined, undefined, undefined],
    [undefined, true, undefined],
    [undefined, false, { after: false }],
    [true, undefined, { before: true }],
    [true, true, undefined],
    [true, false, { before: true, after: false }],
    [false, undefined, { before: false }],
    [false, true, { before: false, after: true }],
    [false, false, undefined],
  ])("%s to %s: %j", (before, after, want) => {
    const got = rowStar({
      ...(before === undefined ? {} : { before }),
      ...(after === undefined ? {} : { after }),
    });
    expect(got).toEqual(want);
    // A side not there is left out, not `undefined`.
    expect(Object.keys(got ?? {})).toEqual(Object.keys(want ?? {}));
  });
});
