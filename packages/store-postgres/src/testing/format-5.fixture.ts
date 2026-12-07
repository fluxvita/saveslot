// A server tenant's store of storage format 5 made of one of format 6 (the kernel's `toFormat5InTx`).

import { toFormat5InTx } from "@fluxvita/saveslot-kernel/testing";
import type { PostgresTenantStore } from "../backend.ts";

/** Takes a store of format 6 back to the shape of format 5, and closes it. */
export async function toFormat5(s: PostgresTenantStore): Promise<void> {
  await s.write((tx) => toFormat5InTx(tx));
  await s.close();
}
