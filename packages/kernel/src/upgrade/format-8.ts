// The step from storage format 7 to 8 (02-architecture §8 «The upgrade mechanism», «The current
// state»).
//
// This is the one step of the release that comes after 0.5: every change that release makes to the
// tenant storage goes into this step, not into a step of its own, so that the release moves a
// store by one format. Each line of work keeps its part in a file of its own,
// `format-8-<part>.ts`, exporting `<part>7To8(tx)`: it only adds, and reads only what format 7
// has ("Steps only add": a process of the previous version is refused by the format check at the
// start of each of its transactions once the format is raised, in server mode, and at open, in
// local mode, so no part needs more for a rolling upgrade).
//
// The parts run in a fixed order, and an order once written is not changed; a part added later
// goes after what is here: activity first (it reads format 7 only); then the deletion of a whole
// slot (#168) and the scan marks of the clean-up of items left behind (#1115); then #613, #868 and
// #999, in the order they are merged.
//
// Format 8 is not settled until the first tag that writes it (0.6.0's first release candidate).
// Until then a store already at 8 (a development build's) does not run this step again, and lacks
// what was added here after it was made, with no error at open: such stores are rebuilt, not
// upgraded. No sample of format 8 is made, and no test takes its tables as settled, until that tag.
// The samples of format 7 the step is tested from are made from released 0.5.0 builds; before that
// tag, the DDL this step uses and `tableActivityOf` are frozen into copies of their own, as the step
// from format 5 keeps its own (./log-tables.ts).

import type { UpgradeStep, UpgradeTx } from "../store/upgrade.ts";
import { activity7To8 } from "./format-8-activity.ts";

async function run(tx: UpgradeTx): Promise<void> {
  await activity7To8(tx);
}

export const STEP_7_TO_8: UpgradeStep = { from: 7, run };
