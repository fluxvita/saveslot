// A whole slot's deletion keeps older processes out by its storage format: its entries are written
// only at format 8, the first format released with it open (02-architecture §8 «Whole-slot
// deletion and the storage format»). Pinned here: the anchor check takes a whole slot's entry as
// this release's own (not a newer release's), and the storage format is 8.

import { describe, expect, it } from "vitest";
import { entryProblem, newerEntry } from "../store/anchor-check.ts";
import { slotDeletionEntry } from "../store/anchor-conformance.fixture.ts";
import { STORAGE_FORMAT_VERSION } from "../store/format-v1.ts";
import { SLOT_DELETION_FORMAT } from "./slot-deletion.ts";

describe("the storage format a whole slot's deletion is written at", () => {
  it("open, at format 8: whole-slot entries are accepted by the anchor check", () => {
    const entry = slotDeletionEntry(1);
    expect(entryProblem(entry)).toBeUndefined();
    expect(newerEntry({ deletions: [entry] })).toBeUndefined();
    expect({ format: SLOT_DELETION_FORMAT, storage: STORAGE_FORMAT_VERSION }).toEqual({
      format: 8,
      storage: 8,
    });
  });
});
