// Whether the anchor stores read and write a whole slot's deletion entry (03-deletion «An entry for
// a whole-slot deletion»). Not in this release: such an entry is a kind this version does not know,
// refused as written by a newer release (02-architecture §8), as every earlier release refuses it;
// the release that opens a whole slot's deletion to the surfaces accepts it. Tests turn it on, from
// the kernel's testing entry only, to check the entry's shape and the operations that write it.

let accepted = false;

/** Tests only: accept a whole slot's entry; returns what it was. */
export function slotDeletionEntriesForTests(on: boolean): boolean {
  const was = accepted;
  accepted = on;
  return was;
}

/** Whether a whole slot's entry is accepted now. */
export const slotDeletionEntriesAccepted = (): boolean => accepted;
