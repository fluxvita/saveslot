// The storage format's upgrade steps (02-architecture §8 «升级机制»), from the oldest upgradable
// format to the kernel's: the mechanism (a step's shape, its path, its guard) is in ../store.

import type { UpgradeStep } from "../store/upgrade.ts";
import { STEP_5_TO_6 } from "./format-6.ts";

export { physicalDefinitions } from "./format-6.ts";

/** The steps, one from each format from OLDEST_UPGRADABLE_FORMAT to the kernel's. */
export const UPGRADE_STEPS: readonly UpgradeStep[] = [STEP_5_TO_6];
