// The storage format's upgrade steps (02-architecture §8 «The upgrade mechanism»), from the oldest upgradable
// format to the kernel's: the mechanism (a step's shape, its path, its guard) is in ../store.

import { type SqlUpgradeStep, sqlStep, type UpgradeStep } from "../store/upgrade.ts";
import { STEP_5_TO_6, step5To6 } from "./format-6.ts";
import { STEP_6_TO_7 } from "./format-7.ts";
import { STEP_7_TO_8 } from "./format-8.ts";
import { STEP_8_TO_9 } from "./format-9.ts";
import type { LogTablesFault } from "./log-tables.ts";

export { physicalDefinitions } from "./format-6.ts";
export type { LogProofClass, LogTablesFault } from "./log-tables.ts";

/** The steps, one from each format from OLDEST_UPGRADABLE_FORMAT to the kernel's. */
export const UPGRADE_STEPS: readonly UpgradeStep[] = [
  STEP_5_TO_6,
  STEP_6_TO_7,
  STEP_7_TO_8,
  STEP_8_TO_9,
];

/**
 * A step a test gives a backend in place of the kernel's, as data (it crosses to the local mode's
 * DB worker, where a function cannot): fixed statements (`SqlUpgradeStep`), or the kernel's step
 * from format 5 with a fault made in its log tables' part (`LogTablesFault`), to see the step's
 * proof fail. Only the backends' `formatUpgrade` option, a test's, takes one.
 */
export type UpgradeStepSpec =
  | SqlUpgradeStep
  | { readonly from: 5; readonly logTablesFault: LogTablesFault };

/** The step a spec says. */
export function upgradeStepOf(s: UpgradeStepSpec): UpgradeStep {
  return "logTablesFault" in s ? step5To6(s.logTablesFault) : sqlStep(s);
}
