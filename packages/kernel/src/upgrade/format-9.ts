// The step from storage format 8 to 9 (02-architecture §8 «The upgrade mechanism», «The current
// state»).
//
// This is the one step of the release that comes after 0.6: every change that release makes to the
// tenant storage goes into this step, in a file of its own as format 8's parts are (./format-8.ts).
//
// The number itself is needed: a release that writes a source of the kind `page_action`
// (09-event-format «A write made on a page») writes it only for a tenant at this format, which a
// 0.6 process refuses to open. The events' `v` would not stop one: opening a store does not replay
// its log.
//
// It takes the column `corroboration_ends` out of `base_sources`: a corroboration's explicit ends
// are worked out from the log wherever they are needed (../judge/state.ts), and the copy was read
// by nothing. The step may drop what 0.6 has because this release is a stop-all upgrade («Steps
// only add»: no process of the previous version runs any more).
//
// It adds the index of `external_keys` by the row that yielded a key: a write to a table with an
// external key looks entries up by it, once an op, and read the whole table without it. Few rows
// ever yield a key, so the index holds only those.
//
// Format 9 is not settled until the first tag that writes it. Until then a store already at 9 (a
// development build's) does not run this step again and lacks what is added here after it was made:
// such stores are rebuilt, not upgraded, and no sample of format 9 is made.

import { EXTERNAL_KEYS_YIELDED_DDL } from "../store/format-v1.ts";
import type { UpgradeStep, UpgradeTx } from "../store/upgrade.ts";

/** The step's change of `base_sources`. */
export async function dropCorroborationEnds8To9(tx: UpgradeTx): Promise<void> {
  await tx.query("ALTER TABLE base_sources DROP COLUMN corroboration_ends");
}

/** The step's change of `external_keys`. */
export async function yieldedIndex8To9(tx: UpgradeTx): Promise<void> {
  await tx.query(EXTERNAL_KEYS_YIELDED_DDL);
}

export const STEP_8_TO_9: UpgradeStep = {
  from: 8,
  run: async (tx) => {
    await dropCorroborationEnds8To9(tx);
    await yieldedIndex8To9(tx);
  },
};
