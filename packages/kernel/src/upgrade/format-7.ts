// The step from storage format 6 to 7 (02-architecture §8 «The upgrade mechanism», «The current
// state»).
//
// This is the one step of the release that adds Artifacts: every change that release makes to the
// tenant storage goes into this step, not into a step of its own, so that the release moves a
// store by one format. A change added here later goes after what is here, and must, like it, only
// add ("Steps only add": a process of the previous version still writes to the store the step
// made, during a rolling upgrade, and must not be stopped by it).
//
// Format 7 is settled at the first tag that writes it, release candidates included. Until then a
// store already at 7 (a development build's) does not run this step again, so it lacks what was
// added here after it was made, with no error at open: such stores are rebuilt, not upgraded.
// From that tag on, this step does not change, its format's sample is kept, and a later change is
// a step from 7. The format samples' test compares the kernel's tables of every kept sample,
// upgraded, with those of a store created at this format, so a change made to the DDL and not here
// (or the other way) fails there.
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
