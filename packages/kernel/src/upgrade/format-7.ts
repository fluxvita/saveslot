// The step from storage format 6 to 7 (02-architecture §8 «The upgrade mechanism», «The current
// state»).
//
// This is the one step of the release that adds Artifacts: every change that release makes to the
// tenant storage goes into this step, not into a step of its own, so that the release moves a
// store by one format. A change added here later goes after what is here, and must, like it, only
// add ("Steps only add": a process of the previous version still writes to the store the step
// made, during a rolling upgrade, and must not be stopped by it). Once the release is out the step
// is settled and its format's sample is kept; a later release adds a step from 7.
//
// What it does:
// - `read_log.origin`, the read origin (12-artifacts/03-evaluation «Read records and read
//   origin»): a nullable JSONB column, no backfill. Rows already there have none, and so do rows a
//   process of the previous version inserts after the step: it names its columns, and this one is
//   not among them.

import type { UpgradeStep, UpgradeTx } from "../store/upgrade.ts";

async function run(tx: UpgradeTx): Promise<void> {
  await tx.query("ALTER TABLE read_log ADD COLUMN origin JSONB");
}

export const STEP_6_TO_7: UpgradeStep = { from: 6, run };
