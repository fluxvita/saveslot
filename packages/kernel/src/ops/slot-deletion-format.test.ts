// A whole slot's deletion keeps older processes out by its storage format only if it opens in the
// release that first writes that format (02-architecture §8 «Whole-slot deletion and the storage
// format»). What opens it is the anchor stores' acceptance of its entries, closed by default in
// this release; the confirmation and the import check it.

import { describe, expect, it } from "vitest";
import { slotDeletionEntriesAccepted } from "../store/anchor-slot-entries.ts";
import { SLOT_DELETION_FORMAT } from "./slot-deletion.ts";

describe("the storage format a whole slot's deletion is written at", () => {
  it("closed by default, at format 8: opening it is where the format is revisited", () => {
    // When the default opens, this fails on purpose. Before changing it, check the condition of
    // 02 §8: if a release has shipped writing format 8 with whole-slot deletion closed, the
    // opening release raises the storage format, and SLOT_DELETION_FORMAT with it.
    expect({ accepted: slotDeletionEntriesAccepted(), format: SLOT_DELETION_FORMAT }).toEqual({
      accepted: false,
      format: 8,
    });
  });
});
