// Display names are written only at storage format 8 or later (09-event-format §5.5; decision
// record `display-labels` §8, §12): the event's version, the event format version that holds it,
// and the storage format the kernel writes at, held together.

import { EVENT_FORMAT_VERSIONS } from "@fluxvita/saveslot-contract-core";
import { describe, expect, it } from "vitest";
import { STORAGE_FORMAT_VERSION } from "../store/format-v1.ts";
import { compiledEventV, LABELS_FROM_STORAGE_FORMAT, labelsWritable } from "./compiled-version.ts";

const table = (label?: object) => ({
  kind: "base",
  ...(label !== undefined ? { label } : {}),
  fields: [],
});

describe("a display name and the storage format", () => {
  it("this kernel writes at a storage format that may write them", () => {
    expect(LABELS_FROM_STORAGE_FORMAT).toBe(8);
    expect(labelsWritable(STORAGE_FORMAT_VERSION)).toBe(true);
  });

  it("schema.compiled at v = 5 is in event format version 4, the one the same release reads", () => {
    const four = EVENT_FORMAT_VERSIONS[3];
    expect(four?.["schema.compiled"]).toEqual([5]);
    // No earlier version holds it: a 0.5.x kernel (event format 3, storage format 7) cannot.
    for (const v of EVENT_FORMAT_VERSIONS.slice(0, 3))
      expect(v["schema.compiled"] ?? []).not.toContain(5);
  });

  it("a kernel at a storage format before 8 does not write a label (the event refused)", () => {
    expect(labelsWritable(7)).toBe(false);
    expect(() => compiledEventV({ tables: [table({ en: "Runs" })] }, [], 7)).toThrow(
      /storage format 7/,
    );
    expect(() =>
      compiledEventV(
        { tables: [table()] },
        [{ target: { table: "t1" }, change: "change_labels" }],
        7,
      ),
    ).toThrow(/storage format 7/);
    // Without one, any format: the bytes it always had.
    expect(compiledEventV({ tables: [table()] }, [], 7)).toBe(1);
    expect(compiledEventV({ tables: [table({ en: "Runs" })] }, [], 8)).toBe(5);
  });
});
