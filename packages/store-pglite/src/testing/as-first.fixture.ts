import type { FirstWriteReceipt, WriteReceipt } from "@fluxvita/saveslot-kernel";

/**
 * A receipt typed as a first one, for tests that read its keys by name. One that sends a request
 * again compares the replay whole, or by keys the replay has.
 */
export const asFirst = (r: WriteReceipt) => r as FirstWriteReceipt;
