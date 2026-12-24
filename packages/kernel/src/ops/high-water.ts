// The high water mark after a commit, and where a restore numbers on from (02-architecture «Anchor
// storage»; 03-deletion «seq is not reused after a restore»).

import type { Seq } from "@fluxvita/saveslot-contract-core";
import { readTail } from "../log/log.ts";
import type { Anchor, AnchorStore, TenantId } from "../store/anchor.ts";
import type { TenantStore } from "../store/ports.ts";

/** What a change that advances the high water mark tells its caller after it has committed. */
export interface AfterCommit {
  /**
   * Told when the high water mark could not be advanced after the commit (the change stands; the
   * tenant's close advances it), for the host to report as it reports the close's failure to.
   */
  readonly onHighWaterError?: ((error: unknown) => void) | undefined;
}

/**
 * Advances the mark to what `to` gives, after a commit and outside its transaction. A failure is
 * told and left to the tenant's close: the change has committed either way.
 */
async function advance(
  anchor: AnchorStore,
  tenant: TenantId,
  to: () => Promise<Seq | undefined>,
  o: AfterCommit,
): Promise<void> {
  try {
    const seq = await to();
    if (seq !== undefined) await anchor.advanceHighWater(tenant, seq);
  } catch (e) {
    try {
      o.onHighWaterError?.(e);
    } catch {
      // A report that fails is not the change's failure.
    }
  }
}

/**
 * Once a revocation or a range change commits, the mark goes up to its seq: a backup older than the
 * change then fails the high water check on opening, so the opening's correction never reads a log
 * that went back past it as a change that did not commit.
 */
export const advanceTo = (
  anchor: AnchorStore,
  tenant: TenantId,
  seq: Seq | undefined,
  o: AfterCommit,
): Promise<void> => advance(anchor, tenant, () => Promise.resolve(seq), o);

/** Once a deletion's confirmation, withdrawal or tombstone commits, it goes up to the log's end. */
export const advanceToEnd = (
  store: TenantStore,
  anchor: AnchorStore,
  tenant: TenantId,
  o: AfterCommit,
): Promise<void> =>
  advance(anchor, tenant, async () => (await store.read((tx) => readTail(tx)))?.seq, o);

/**
 * The high water a restore numbers on from: the mark, or the largest `seq` the deletion register
 * names where that is larger. The mark may be behind (a crash before it was advanced), and a `seq`
 * the register names was given to an event, or to one whose commit is not known: given again, the
 * register would mean another event by it.
 */
export function restoredHighWater(a: Anchor): Seq {
  let max: number = a.highWater;
  for (const e of a.deletions) {
    max = Math.max(max, e.confirmedSeq);
    for (const s of e.sources) max = Math.max(max, s);
    for (const p of e.positions) max = Math.max(max, p.seq);
  }
  return max as Seq;
}
